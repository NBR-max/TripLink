# TripLink: An Intelligent AI Platform for Travel Agencies — AI Service

The service currently provides an explainable, rule-based route compatibility score.
It is decision support only: it must not filter or delay TripLink's simultaneous ride notifications.

It also provides agency-isolated transportation demand forecasts. Until sufficient
history exists for supervised ML, forecasts use an explainable seasonal baseline:

- a six-week lookback window (42 days),
- the average number of comparable rides on the **same weekday**, counting weeks
  with no ride as zero,
- the strongest available comparable set (route + vehicle + shift, then route +
  vehicle, then weekday, then all history),
- a likely range from the standard deviation, and a confidence label,
- a weekday profile, shift profile, busiest routes, and the comparable dates,
- already-scheduled rides and a fleet recommendation, supplied by the Node
  backend as `context`.

The result is advisory only. `backend/services/demand-forecast.service.js` mirrors
the same rules so the agency panel still works when this service is offline.

It also provides **on-device document OCR**. A driver uploads a licence, RC, or
insurance file; the service extracts the document number and expiry date and
returns them with a confidence score and warnings. It never approves or rejects
anyone. Recognition uses Apple's Vision framework on macOS, with Tesseract as a
fallback on other machines; if neither is available, the upload still succeeds
and the UI offers a manual path.

## Run locally

```bash
cd ai-service
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload --port 8000 --env-file .env
```

Run the tests with:

```bash
python3 -m unittest discover -s tests
```

The interactive API docs are available at `http://localhost:8000/docs` while the service is running.

## Demand forecast through Express

Use an agency JWT to call `POST /api/ai/demand/forecast`:

```json
{
  "pickup_date": "2026-11-23",
  "pickup_time": "09:00:00",
  "pickup_location": "Electronic City",
  "destination": "Whitefield",
  "vehicle_type_required": "sedan"
}
```

Only that agency's previous rides are supplied to the AI service.

## Document OCR through Express

The backend calls `POST /documents/ocr` internally after an upload. You can call
it directly with a base64 body:

```json
{
  "file_name": "licence.pdf",
  "mime_type": "application/pdf",
  "document_type": "driving_license",
  "file_data": "<base64>"
}
```

The response includes:

```json
{
  "status": "processed",
  "engine": "macos_vision",
  "confidence": 100.0,
  "fields": {
    "document_number": "KA0120180001234",
    "expiry_date": "2034-12-31",
    "expiry_status": "valid",
    "days_until_expiry": 2950
  },
  "warnings": [],
  "advisory_only": true
}
```

`status` is one of `processed`, `unavailable`, or `failed`. The endpoint is
internal and uses the same `X-Internal-Api-Key` header as the other AI routes.
