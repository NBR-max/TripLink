"""HTTP interface for TripLink's AI-assisted decision-support service."""

from __future__ import annotations

import os
import secrets
from typing import Any

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from .eta import estimate_trip_time
from .forecasting import forecast_demand
from .ocr import decode_base64, process_document
from .scoring import score_compatibility

app = FastAPI(title="TripLink AI Service", version="0.1.0")


class CompatibilityRequest(BaseModel):
    ride_id: int = Field(gt=0)
    driver_id: int = Field(gt=0)
    ride: dict[str, Any]
    driver: dict[str, Any]
    vehicle: dict[str, Any] | None = None
    preferences: list[dict[str, Any]] = Field(default_factory=list)


class DemandForecastRequest(BaseModel):
    target: dict[str, Any]
    historical_rides: list[dict[str, Any]] = Field(default_factory=list)
    context: dict[str, Any] = Field(default_factory=dict)


class EtaRequest(BaseModel):
    distance_km: float = Field(gt=0)
    shift: str | None = None
    historical_minutes: list[float] = Field(default_factory=list)


class DocumentOcrRequest(BaseModel):
    file_name: str = Field(min_length=1, max_length=255)
    mime_type: str = Field(min_length=1, max_length=100)
    document_type: str = Field(min_length=1, max_length=50)
    file_data: str = Field(min_length=1)


def _verify_internal_key(x_internal_api_key: str | None) -> None:
    expected_key = os.getenv("AI_SERVICE_API_KEY")
    if expected_key and not secrets.compare_digest(x_internal_api_key or "", expected_key):
        raise HTTPException(status_code=401, detail="Invalid internal API key")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "triplink-ai"}


@app.post("/compatibility/score")
def compatibility_score(
    request: CompatibilityRequest,
    x_internal_api_key: str | None = Header(default=None),
) -> dict[str, Any]:
    _verify_internal_key(x_internal_api_key)
    result = score_compatibility(
        request.ride, request.driver, request.vehicle, request.preferences
    )
    return {"ride_id": request.ride_id, "driver_id": request.driver_id, **result}


@app.post("/documents/ocr")
def document_ocr(
    request: DocumentOcrRequest,
    x_internal_api_key: str | None = Header(default=None),
) -> dict[str, Any]:
    _verify_internal_key(x_internal_api_key)
    try:
        file_bytes = decode_base64(request.file_data)
        return process_document(
            file_bytes,
            request.mime_type,
            request.document_type,
            request.file_name,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/demand/forecast")
def demand_forecast(
    request: DemandForecastRequest,
    x_internal_api_key: str | None = Header(default=None),
) -> dict[str, Any]:
    _verify_internal_key(x_internal_api_key)
    required = {"pickup_date", "pickup_time", "pickup_location", "destination", "vehicle_type_required"}
    missing = sorted(required - request.target.keys())
    if missing:
        raise HTTPException(status_code=422, detail=f"Missing target fields: {', '.join(missing)}")
    try:
        return forecast_demand(
            request.target, request.historical_rides, request.context
        )
    except (ValueError, TypeError) as error:
        raise HTTPException(status_code=422, detail=f"Invalid forecast target: {error}") from error


@app.post("/eta/estimate")
def eta_estimate(
    request: EtaRequest,
    x_internal_api_key: str | None = Header(default=None),
) -> dict[str, Any]:
    _verify_internal_key(x_internal_api_key)
    return estimate_trip_time(
        request.distance_km, request.shift, request.historical_minutes
    )
