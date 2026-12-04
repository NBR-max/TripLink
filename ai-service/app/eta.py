"""Explainable travel-time estimate for a published ride.

This is a transparent speed baseline, not a trained model. It is shown as
advisory information to a human and never changes allocation or deadlines.
"""

from __future__ import annotations

from statistics import pstdev
from typing import Any

# Typical average city speeds in km/h, including stops.
SPEED_BY_SHIFT = {
    "morning": 22.0,
    "afternoon": 24.0,
    "evening": 19.0,
    "night": 32.0,
    "any": 24.0,
}


def estimate_trip_time(
    distance_km: float,
    shift: str | None = None,
    historical_minutes: list[float] | None = None,
) -> dict[str, Any]:
    """Return an estimated duration plus an honest range."""
    distance = float(distance_km)
    if distance <= 0:
        raise ValueError("distance_km must be greater than zero")

    normalised_shift = (shift or "any").lower()
    speed = SPEED_BY_SHIFT.get(normalised_shift, SPEED_BY_SHIFT["any"])

    history = [
        float(minutes)
        for minutes in (historical_minutes or [])
        if minutes is not None and float(minutes) > 0
    ]

    if len(history) >= 3:
        average = sum(history) / len(history)
        estimate = round(average, 1)
        spread = max(3.0, pstdev(history) if len(history) > 1 else 0.0)
        basis = "average duration of comparable completed trips"
    else:
        # 15% city buffer on top of the free-flow speed baseline.
        estimate = round((distance / speed) * 60 * 1.15, 1)
        spread = max(4.0, estimate * 0.2)
        basis = f"distance divided by a typical {speed:g} km/h {normalised_shift} speed, plus a city buffer"

    low = max(1.0, round(estimate - spread, 1))
    high = round(estimate + spread, 1)

    return {
        "estimated_minutes": estimate,
        "range_minutes": [low, high],
        "average_speed_kmph": speed,
        "distance_km": round(distance, 2),
        "shift": normalised_shift,
        "sample_size": len(history),
        "basis": basis,
        "model_type": "transparent_speed_baseline",
        "advisory_only": True,
    }
