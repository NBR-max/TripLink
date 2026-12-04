import base64
import unittest
from datetime import date
from unittest.mock import patch

from app.ocr import (
    OcrUnavailable,
    decode_base64,
    expiry_status,
    extract_document_number,
    extract_expiry_date,
    parse_fields,
    process_document,
)

TODAY = date(2026, 12, 3)

LICENCE_TEXT = """GOVERNMENT OF KARNATAKA
DRIVING LICENCE
Licence No: KA0120180001234
Date of Birth: 15/08/1990
Valid Till: 14/03/2027
Transport Valid Till: 13/03/2030"""


class ExpiryParsingTests(unittest.TestCase):
    def test_licence_uses_earliest_validity_line(self):
        self.assertEqual(
            extract_expiry_date(LICENCE_TEXT, today=TODAY),
            date(2027, 3, 14),
        )

    def test_year_range_uses_the_end_year(self):
        text = "DRIVING LICENCE\nValid: 2024 - 2034"
        self.assertEqual(
            extract_expiry_date(text, today=TODAY),
            date(2034, 12, 31),
        )

    def test_insurance_valid_upto(self):
        text = "INSURANCE CERTIFICATE\nPolicy No: AB12345678\nValid Upto: 31/03/2027"
        self.assertEqual(
            extract_expiry_date(text, today=TODAY),
            date(2027, 3, 31),
        )

    def test_month_name_date(self):
        text = "Expiry Date: 14 Mar 2027"
        self.assertEqual(
            extract_expiry_date(text, today=TODAY),
            date(2027, 3, 14),
        )

    def test_month_year_only(self):
        text = "Valid Till: 03/2028"
        self.assertEqual(
            extract_expiry_date(text, today=TODAY),
            date(2028, 3, 1),
        )

    def test_date_of_birth_is_not_an_expiry(self):
        text = "Date of Birth: 15/08/1990\nName: Demo Driver"
        self.assertIsNone(extract_expiry_date(text, today=TODAY))

    def test_valid_from_alone_is_not_an_expiry(self):
        text = "Valid From: 01/04/2024\nValid Till: 31/03/2027"
        self.assertEqual(
            extract_expiry_date(text, today=TODAY),
            date(2027, 3, 31),
        )

    def test_no_dates_returns_none(self):
        self.assertIsNone(
            extract_expiry_date("TripLink Demo Document", today=TODAY)
        )


class DocumentNumberTests(unittest.TestCase):
    def test_driving_licence(self):
        self.assertEqual(
            extract_document_number(LICENCE_TEXT, "driving_license"),
            "KA0120180001234",
        )

    def test_vehicle_registration(self):
        text = "VEHICLE REGISTRATION CERTIFICATE\nRegistration No: KA01AB1234"
        self.assertEqual(
            extract_document_number(text, "vehicle_registration"),
            "KA01AB1234",
        )

    def test_pan(self):
        text = "INCOME TAX DEPARTMENT\nPAN: ABCDE1234F"
        self.assertEqual(
            extract_document_number(text, "identity_proof"),
            "ABCDE1234F",
        )

    def test_aadhaar_is_masked(self):
        text = "Aadhaar Number: 1234 5678 9012"
        self.assertEqual(
            extract_document_number(text, "identity_proof"),
            "XXXX XXXX 9012",
        )

    def test_insurance_policy(self):
        text = "INSURANCE\nPolicy No: AB12345678"
        self.assertEqual(
            extract_document_number(text, "insurance"),
            "AB12345678",
        )


class ExpiryStatusTests(unittest.TestCase):
    def test_expired(self):
        result = expiry_status(date(2026, 11, 1), today=TODAY)
        self.assertEqual(result["status"], "expired")
        self.assertLess(result["days_until_expiry"], 0)

    def test_expiring_soon(self):
        result = expiry_status(date(2026, 12, 20), today=TODAY)
        self.assertEqual(result["status"], "expiring_soon")

    def test_valid(self):
        result = expiry_status(date(2028, 1, 1), today=TODAY)
        self.assertEqual(result["status"], "valid")

    def test_unknown(self):
        self.assertEqual(
            expiry_status(None, today=TODAY)["status"],
            "unknown",
        )


class ParseFieldsTests(unittest.TestCase):
    def test_warns_when_expiry_is_missing(self):
        fields = parse_fields(
            "VEHICLE REGISTRATION\nRegistration No: KA01AB1234",
            "vehicle_registration",
            today=TODAY,
        )
        self.assertEqual(fields["document_number"], "KA01AB1234")
        self.assertIsNone(fields["expiry_date"])
        self.assertTrue(any("expiry" in warning.lower() for warning in fields["warnings"]))

    def test_flags_expiring_document(self):
        fields = parse_fields(
            "Licence No: KA0120180001234\nValid Till: 20/12/2026",
            "driving_license",
            today=TODAY,
        )
        self.assertEqual(fields["expiry_status"], "expiring_soon")


class ProcessDocumentTests(unittest.TestCase):
    @patch("app.ocr._extract")
    def test_processed_result_is_advisory(self, extract):
        extract.return_value = {
            "engine": "test",
            "pages": 1,
            "lines": [
                {"text": "Licence No: KA0120180001234", "confidence": 0.98},
                {"text": "Valid Till: 14/03/2027", "confidence": 0.97},
            ],
        }
        result = process_document(
            b"fake",
            "image/jpeg",
            "driving_license",
            "licence.jpg",
            today=TODAY,
        )
        self.assertEqual(result["status"], "processed")
        self.assertEqual(result["fields"]["document_number"], "KA0120180001234")
        self.assertEqual(result["fields"]["expiry_date"], "2027-03-14")
        self.assertTrue(result["advisory_only"])

    @patch("app.ocr._extract")
    def test_unavailable_engine_does_not_raise(self, extract):
        extract.side_effect = OcrUnavailable("no engine")
        result = process_document(
            b"fake",
            "image/png",
            "insurance",
            "insurance.png",
            today=TODAY,
        )
        self.assertEqual(result["status"], "unavailable")
        self.assertTrue(result["advisory_only"])
        self.assertTrue(result["warnings"])

    def test_rejects_unsupported_document_type(self):
        with self.assertRaises(ValueError):
            process_document(b"fake", "image/png", "passport")

    def test_rejects_unsupported_mime_type(self):
        with self.assertRaises(ValueError):
            process_document(b"fake", "text/plain", "insurance")


class Base64Tests(unittest.TestCase):
    def test_decodes_valid_base64(self):
        self.assertEqual(decode_base64(base64.b64encode(b"hello").decode()), b"hello")

    def test_rejects_invalid_base64(self):
        with self.assertRaises(ValueError):
            decode_base64("not base64 !!!")


if __name__ == "__main__":
    unittest.main()
