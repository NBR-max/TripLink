"""On-device document OCR and field extraction for TripLink.

The goal is narrow and explainable: read a driver document, pull out the
document number and the expiry date, and warn when something needs a human
check. It never approves or rejects a driver.

Engines:
  1. macOS Vision (built into macOS, no external dependency).
  2. Tesseract, if the binary and ``pytesseract`` happen to be installed.

The output is advisory. Every field is shown to a human as "detected" and can
be corrected before an agency relies on it.
"""

from __future__ import annotations

import base64
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

MAX_OCR_BYTES = 12 * 1024 * 1024
MAX_TEXT_CHARS = 20_000
EXPIRING_SOON_DAYS = 30

ALLOWED_MIME_TYPES = {
    "application/pdf": ".pdf",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
}

DOCUMENT_TYPES = {
    "driving_license",
    "vehicle_registration",
    "insurance",
    "identity_proof",
}

_MONTHS = {
    "JAN": 1, "FEB": 2, "MAR": 3, "APR": 4, "MAY": 5, "JUN": 6,
    "JUL": 7, "AUG": 8, "SEP": 9, "OCT": 10, "NOV": 11, "DEC": 12,
}

_EXPIRY_KEYWORDS = (
    "expiry", "expires", "expire", "valid till", "valid upto", "valid up to",
    "validity", "valid:", "valid ", "renewal", "renew", "to date", "upto",
)
_NON_EXPIRY_PHRASES = (
    "date of birth", "dob", "issued", "issue date", "from date",
)

_CACHE_DIR = Path(tempfile.gettempdir()) / "triplink-ocr"
_COMPILE_LOCK = threading.Lock()


class OcrUnavailable(RuntimeError):
    """Raised when no OCR engine is installed on this machine."""


# ─── ENGINE PLUMBING ────────────────────────────────────────

def _vision_binary() -> Path:
    """Compile the Swift helper once and reuse the binary."""
    source = Path(__file__).with_name("vision_ocr.swift")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()[:12]
    binary = _CACHE_DIR / f"vision_ocr_{digest}"

    if binary.exists():
        return binary

    with _COMPILE_LOCK:
        if binary.exists():
            return binary
        _CACHE_DIR.mkdir(parents=True, exist_ok=True)
        temporary = binary.with_name(f"{binary.name}.{os.getpid()}.tmp")
        result = subprocess.run(
            ["swiftc", "-O", str(source), "-o", str(temporary)],
            capture_output=True,
            text=True,
            timeout=180,
        )
        if result.returncode != 0:
            temporary.unlink(missing_ok=True)
            raise OcrUnavailable(
                "macOS Vision helper could not be compiled: "
                + (result.stderr.strip() or "unknown error")
            )
        temporary.replace(binary)
        binary.chmod(0o755)
    return binary


def _extract_with_vision(path: Path) -> dict[str, Any]:
    if sys.platform != "darwin" or not shutil.which("swiftc"):
        raise OcrUnavailable("macOS Vision is only available on macOS with swiftc")

    binary = _vision_binary()
    result = subprocess.run(
        [str(binary), str(path)],
        capture_output=True,
        text=True,
        timeout=90,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or "Vision OCR failed")

    import json

    payload = json.loads(result.stdout or "{}")
    lines = [
        {
            "text": str(line.get("text", "")).strip(),
            "confidence": float(line.get("confidence") or 0),
        }
        for line in payload.get("lines", [])
        if str(line.get("text", "")).strip()
    ]
    return {
        "engine": "macos_vision",
        "lines": lines,
        "pages": int(payload.get("pages") or 1),
    }


def _extract_with_tesseract(path: Path) -> dict[str, Any]:
    if not shutil.which("tesseract"):
        raise OcrUnavailable("Tesseract is not installed")

    try:
        import pytesseract
        from PIL import Image
    except ImportError as error:
        raise OcrUnavailable(
            "Tesseract is installed but pytesseract/Pillow are missing"
        ) from error

    if path.suffix.lower() == ".pdf":
        raise OcrUnavailable("The Tesseract fallback cannot read PDFs")

    with Image.open(path) as image:
        data = pytesseract.image_to_data(
            image, output_type=pytesseract.Output.DICT
        )

    lines: list[dict[str, Any]] = []
    current: list[str] = []
    confidences: list[float] = []
    for index, word in enumerate(data.get("text", [])):
        word = str(word).strip()
        confidence = float(data["conf"][index]) if data["conf"][index] not in ("", "-1") else 0
        if not word:
            if current:
                lines.append({
                    "text": " ".join(current),
                    "confidence": (sum(confidences) / len(confidences) / 100) if confidences else 0,
                })
                current, confidences = [], []
            continue
        current.append(word)
        if confidence > 0:
            confidences.append(confidence)
    if current:
        lines.append({
            "text": " ".join(current),
            "confidence": (sum(confidences) / len(confidences) / 100) if confidences else 0,
        })

    return {"engine": "tesseract", "lines": lines, "pages": 1}


def _extract(path: Path) -> dict[str, Any]:
    errors: list[str] = []
    if sys.platform == "darwin" and shutil.which("swiftc"):
        try:
            return _extract_with_vision(path)
        except Exception as error:  # fall through to Tesseract
            errors.append(str(error))
    try:
        return _extract_with_tesseract(path)
    except Exception as error:
        errors.append(str(error))
    raise OcrUnavailable("; ".join(errors) or "No OCR engine is available")


# ─── FIELD PARSING ──────────────────────────────────────────

def _expand_year(value: str) -> int:
    year = int(value)
    if len(value) == 2:
        return 2000 + year if year < 50 else 1900 + year
    return year


def _safe_date(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _dates_in_line(line: str) -> list[date]:
    """Return every date found in one line, in reading order."""
    upper = line.upper()
    found: list[tuple[int, date]] = []

    # DD/MM/YYYY, DD-MM-YY, DD.MM.YYYY
    for match in re.finditer(r"\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b", upper):
        day, month, year = match.groups()
        parsed = _safe_date(_expand_year(year), int(month), int(day))
        if parsed:
            found.append((match.start(), parsed))

    # YYYY-MM-DD
    for match in re.finditer(r"\b(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b", upper):
        year, month, day = match.groups()
        parsed = _safe_date(int(year), int(month), int(day))
        if parsed:
            found.append((match.start(), parsed))

    # 14 MAR 2027 / 14 MARCH 2027
    for match in re.finditer(r"\b(\d{1,2})\s+([A-Z]{3,9})\.?\s+(\d{4})\b", upper):
        day, month_name, year = match.groups()
        month = _MONTHS.get(month_name[:3])
        if month:
            parsed = _safe_date(int(year), month, int(day))
            if parsed:
                found.append((match.start(), parsed))

    # MAR 14, 2027
    for match in re.finditer(r"\b([A-Z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b", upper):
        month_name, day, year = match.groups()
        month = _MONTHS.get(month_name[:3])
        if month:
            parsed = _safe_date(int(year), month, int(day))
            if parsed:
                found.append((match.start(), parsed))

    # MM/YYYY (insurance is often printed this way)
    for match in re.finditer(r"\b(\d{1,2})[\/\-.](\d{4})\b", upper):
        month, year = match.groups()
        parsed = _safe_date(int(year), int(month), 1)
        if parsed:
            found.append((match.start(), parsed))

    # 2024 - 2034 (validity range: the second year is the expiry)
    for match in re.finditer(r"\b(\d{4})\s*[-\u2013]\s*(\d{4})\b", upper):
        first, second = match.groups()
        parsed = _safe_date(int(second), 12, 31)
        if parsed:
            found.append((match.start(), parsed))

    # De-duplicate the same date found by overlapping patterns.
    unique: dict[date, int] = {}
    for position, parsed in found:
        unique.setdefault(parsed, position)
    return [value for value, _ in sorted(unique.items(), key=lambda item: item[1])]


def _looks_like_expiry_line(line: str) -> bool:
    lowered = line.lower()
    if any(phrase in lowered for phrase in _NON_EXPIRY_PHRASES):
        return False
    # "Valid From: 01/04/2024" is a start date, not an expiry. Keep it only
    # when the same line also gives an end ("... to 31/03/2027").
    if "valid from" in lowered and not any(
        marker in lowered
        for marker in (" to ", " till", " upto", " up to", "expiry", "expires")
    ):
        return False
    return any(keyword in lowered for keyword in _EXPIRY_KEYWORDS)


def extract_expiry_date(text: str, today: date | None = None) -> date | None:
    """Pick the earliest expiry printed across all expiry-labelled lines.

    A driving licence can print a normal validity and a transport validity.
    The earlier one is the safer date to warn about, so we take the minimum
    across lines. Inside one line, the latest date wins, which handles
    "Valid: 2024 - 2034" and "From 2024 to 2034" correctly.
    """
    today = today or date.today()
    candidates: list[date] = []

    for raw_line in text.splitlines():
        line = re.sub(r"\s+", " ", raw_line).strip()
        if not line or not _looks_like_expiry_line(line):
            continue
        dates = _dates_in_line(line)
        if not dates:
            continue
        # Ignore obviously historical dates (e.g. a date of issue).
        plausible = [value for value in dates if value.year >= 1990]
        if plausible:
            candidates.append(max(plausible))

    if not candidates:
        return None

    # Keep dates that could still be a validity end. If everything is in the
    # past, still return the earliest one so the UI can say "expired".
    return min(candidates)


def _clean_number(value: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", value.upper())


def extract_document_number(text: str, document_type: str) -> str | None:
    upper = text.upper()

    if document_type == "driving_license":
        patterns = (
            r"\b[A-Z]{2}[-\s]?\d{2}[-\s]?\d{4}[-\s]?\d{7}\b",
            r"\b[A-Z]{2}\d{13}\b",
        )
        for pattern in patterns:
            match = re.search(pattern, upper)
            if match:
                return _clean_number(match.group(0))

    if document_type == "vehicle_registration":
        patterns = (
            r"\b[A-Z]{2}[-\s]?\d{2}[-\s]?[A-Z]{1,2}[-\s]?\d{4}\b",
            r"\b[A-Z]{2}[-\s]?\d{1,2}[-\s]?[A-Z]{1,2}[-\s]?\d{3,4}\b",
        )
        for pattern in patterns:
            match = re.search(pattern, upper)
            if match:
                return _clean_number(match.group(0))

    if document_type == "identity_proof":
        pan = re.search(r"\b[A-Z]{5}\d{4}[A-Z]\b", upper)
        if pan:
            return pan.group(0)
        aadhaar = re.search(r"\b\d{4}\s?\d{4}\s?\d{4}\b", upper)
        if aadhaar:
            digits = _clean_number(aadhaar.group(0))
            return f"XXXX XXXX {digits[-4:]}"

    if document_type == "insurance":
        for line in upper.splitlines():
            if "policy" in line.lower() or "certificate" in line.lower():
                for token in re.findall(r"\b[A-Z0-9][A-Z0-9\-\/]{5,24}\b", line):
                    cleaned = _clean_number(token)
                    if any(character.isdigit() for character in cleaned) and len(cleaned) >= 6:
                        return cleaned

    # Generic fallback: a labelled number on any line.
    for line in upper.splitlines():
        if re.search(r"\b(NO|NUMBER|NO\.)\b", line):
            for token in re.findall(r"\b[A-Z0-9][A-Z0-9\-\/]{5,24}\b", line):
                cleaned = _clean_number(token)
                if any(character.isdigit() for character in cleaned) and len(cleaned) >= 6:
                    return cleaned

    return None


def expiry_status(expiry: date | None, today: date | None = None) -> dict[str, Any]:
    today = today or date.today()
    if expiry is None:
        return {"status": "unknown", "days_until_expiry": None}
    days = (expiry - today).days
    if days < 0:
        status = "expired"
    elif days <= EXPIRING_SOON_DAYS:
        status = "expiring_soon"
    else:
        status = "valid"
    return {"status": status, "days_until_expiry": days}


def parse_fields(text: str, document_type: str, today: date | None = None) -> dict[str, Any]:
    expiry = extract_expiry_date(text, today=today)
    expiry_info = expiry_status(expiry, today=today)
    number = extract_document_number(text, document_type)

    warnings: list[str] = []
    if not number:
        warnings.append("No document number was detected. Please check the file.")
    if expiry is None:
        warnings.append("No expiry date was detected. Please check the file.")
    elif expiry_info["status"] == "expired":
        warnings.append(f"Document expired on {expiry.isoformat()}.")
    elif expiry_info["status"] == "expiring_soon":
        warnings.append(
            f"Document expires in {expiry_info['days_until_expiry']} day(s)."
        )

    return {
        "document_number": number,
        "expiry_date": expiry.isoformat() if expiry else None,
        "expiry_status": expiry_info["status"],
        "days_until_expiry": expiry_info["days_until_expiry"],
        "warnings": warnings,
    }


# ─── PUBLIC ENTRY POINT ─────────────────────────────────────

def process_document(
    file_bytes: bytes,
    mime_type: str,
    document_type: str,
    file_name: str = "document",
    today: date | None = None,
) -> dict[str, Any]:
    """Run OCR and return an advisory, JSON-friendly result."""
    if document_type not in DOCUMENT_TYPES:
        raise ValueError(f"Unsupported document_type: {document_type}")
    if mime_type not in ALLOWED_MIME_TYPES:
        raise ValueError(f"Unsupported mime_type: {mime_type}")
    if not file_bytes:
        raise ValueError("The document is empty")
    if len(file_bytes) > MAX_OCR_BYTES:
        raise ValueError("The document is larger than 12 MB")

    suffix = ALLOWED_MIME_TYPES[mime_type]
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as handle:
        handle.write(file_bytes)
        temporary_path = Path(handle.name)

    try:
        try:
            extracted = _extract(temporary_path)
        except OcrUnavailable as error:
            return {
                "status": "unavailable",
                "engine": None,
                "confidence": None,
                "text": "",
                "fields": {
                    "document_number": None,
                    "expiry_date": None,
                    "expiry_status": "unknown",
                    "days_until_expiry": None,
                    "warnings": ["OCR is not available on this machine."],
                },
                "warnings": [str(error)],
                "advisory_only": True,
            }

        lines = extracted["lines"]
        text = "\n".join(line["text"] for line in lines)[:MAX_TEXT_CHARS]
        confidences = [line["confidence"] for line in lines if line["confidence"] > 0]
        confidence = round(
            (sum(confidences) / len(confidences)) * 100, 1
        ) if confidences else 0.0

        fields = parse_fields(text, document_type, today=today)
        warnings = list(fields.pop("warnings", []))

        if not text.strip():
            warnings.append(
                "No readable text was found. Try a clearer photo or a PDF."
            )
        if confidence and confidence < 60:
            warnings.append(
                f"Low OCR confidence ({confidence}%). Please verify every field."
            )

        return {
            "status": "processed",
            "engine": extracted["engine"],
            "confidence": confidence,
            "text": text,
            "fields": fields,
            "warnings": warnings,
            "pages": extracted.get("pages", 1),
            "advisory_only": True,
        }
    except Exception as error:  # OCR must never block an upload.
        return {
            "status": "failed",
            "engine": None,
            "confidence": None,
            "text": "",
            "fields": {
                "document_number": None,
                "expiry_date": None,
                "expiry_status": "unknown",
                "days_until_expiry": None,
                "warnings": [],
            },
            "warnings": [f"OCR could not read this file: {error}"],
            "advisory_only": True,
        }
    finally:
        temporary_path.unlink(missing_ok=True)


def decode_base64(data: str) -> bytes:
    """Decode a base64 body, rejecting data-URL prefixes by accident."""
    if not data:
        raise ValueError("file_data is required")
    try:
        return base64.b64decode(data, validate=True)
    except Exception as error:
        raise ValueError("file_data must be valid base64") from error
