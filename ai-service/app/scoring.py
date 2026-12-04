"""Explainable, deterministic compatibility scoring for TripLink.

This module deliberately does not choose a driver or alter ride notifications.
It only returns an advisory score with the factors that produced it.
"""

from __future__ import annotations

import math
import re
from typing import Any

# Same increasing order as backend/config/constants.js.
VEHICLE_RANK = {
    "hatchback": 1,
    "sedan": 2,
    "suv": 3,
    "van": 4,
    "mini_bus": 5,
}


def vehicle_can_serve(driver_type: str | None, required_type: str | None) -> bool:
    """A larger vehicle may serve a smaller requirement."""
    driver_rank = VEHICLE_RANK.get(str(driver_type or "").lower())
    required_rank = VEHICLE_RANK.get(str(required_type or "").lower())
    if not driver_rank or not required_rank:
        return False
    return driver_rank >= required_rank


def _normalise(value: str | None) -> str:
    return re.sub(r"\s+", " ", (value or "").strip().lower())


def _location_matches(preference: str | None, ride_location: str | None) -> bool:
    """Text match, kept for callers that do not have coordinates."""
    preferred = _normalise(preference)
    location = _normalise(ride_location)
    if not preferred:
        return True
    if not location:
        return False
    return preferred in location or location in preferred


def _to_point(lat: Any, lng: Any) -> tuple[float, float] | None:
    if lat is None or lng is None or lat == "" or lng == "":
        return None
    try:
        return (float(lat), float(lng))
    except (TypeError, ValueError):
        return None


def _haversine_km(
    from_point: tuple[float, float] | None,
    to_point: tuple[float, float] | None,
) -> float | None:
    """Same great-circle distance as the Node backend."""
    if not from_point or not to_point:
        return None
    lat1, lng1 = from_point
    lat2, lng2 = to_point
    earth_radius_km = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lng / 2) ** 2
    )
    return round(earth_radius_km * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)), 2)


def _match_radius_km(preference: dict[str, Any]) -> float:
    try:
        radius = float(preference.get("match_radius_km"))
    except (TypeError, ValueError):
        return 10.0
    return min(50.0, max(1.0, radius))


def _location_evaluation(
    preference: dict[str, Any], ride: dict[str, Any], kind: str
) -> tuple[bool, str, float | None]:
    """Return (matched, method, distance_km) for pickup or destination.

    A location matches when its text matches OR when its coordinates are within
    the preference's match radius. This mirrors the Node evaluator exactly.
    """
    text_key = f"preferred_{kind}_location"
    lat_key = f"preferred_{kind}_lat"
    lng_key = f"preferred_{kind}_lng"
    ride_text_key = "destination" if kind == "destination" else "pickup_location"
    ride_lat_key = f"{kind}_lat"
    ride_lng_key = f"{kind}_lng"

    preferred = _normalise(preference.get(text_key))
    preference_point = _to_point(preference.get(lat_key), preference.get(lng_key))
    ride_point = _to_point(ride.get(ride_lat_key), ride.get(ride_lng_key))
    distance = _haversine_km(preference_point, ride_point)

    if not preferred and not preference_point:
        return True, "any", distance
    if preferred and _location_matches(preferred, ride.get(ride_text_key)):
        return True, "text", distance
    if distance is not None and distance <= _match_radius_km(preference):
        return True, "area", distance
    return False, "none", distance


def _best_preference_score(
    preferences: list[dict[str, Any]],
    ride: dict[str, Any],
    shift: str,
) -> tuple[int, list[str]]:
    """Return the score and reasons from the one best fitting saved preference."""
    if not preferences:
        return 0, ["No route preference is registered yet"]

    best_score = -1
    best_reasons: list[str] = []
    distance = float(ride.get("trip_distance_km") or 0)

    for preference in preferences:
        score = 0
        reasons: list[str] = []

        pickup_matched, pickup_method, pickup_distance = _location_evaluation(
            preference, ride, "pickup"
        )
        if pickup_matched:
            score += 25
            if pickup_method == "area" and pickup_distance is not None:
                reasons.append(
                    f"Pickup is {pickup_distance} km from the preferred pickup area"
                )
            else:
                reasons.append("Pickup preference matches")
        else:
            reasons.append("Pickup preference does not match")

        destination_matched, destination_method, destination_distance = (
            _location_evaluation(preference, ride, "destination")
        )
        if destination_matched:
            score += 25
            if destination_method == "area" and destination_distance is not None:
                reasons.append(
                    f"Destination is {destination_distance} km from the preferred destination area"
                )
            else:
                reasons.append("Destination preference matches")
        else:
            reasons.append("Destination preference does not match")

        preferred_shift = preference.get("preferred_shift") or "any"
        if preferred_shift in ("any", shift):
            score += 20
            reasons.append("Preferred shift matches")
        else:
            reasons.append("Preferred shift does not match")

        maximum_distance = preference.get("max_distance_km")
        if maximum_distance is None or distance <= float(maximum_distance):
            score += 15
            reasons.append("Trip distance is within the preferred limit")
        else:
            reasons.append("Trip distance exceeds the preferred limit")

        if score > best_score:
            best_score = score
            best_reasons = reasons

    return best_score, best_reasons


def score_compatibility(
    ride: dict[str, Any], driver: dict[str, Any], vehicle: dict[str, Any] | None, preferences: list[dict[str, Any]],
) -> dict[str, Any]:
    """Produce a 0-100 advisory compatibility score and a full explanation."""
    blocking_reasons: list[str] = []
    # Per-agency approval replaced the old global is_verified flag.
    if not driver.get("agency_approved", driver.get("is_verified")):
        blocking_reasons.append("This agency has not approved the driver")
    if not driver.get("is_available"):
        blocking_reasons.append("Driver is currently unavailable")
    if not vehicle:
        blocking_reasons.append("No active vehicle is registered")
    elif not vehicle_can_serve(
        vehicle.get("vehicle_type"), ride.get("vehicle_type_required")
    ):
        blocking_reasons.append("Active vehicle type does not meet the ride requirement")
    elif int(vehicle.get("seating_capacity") or 0) < int(ride.get("employee_count") or 0):
        blocking_reasons.append("Active vehicle does not have enough seats")

    if blocking_reasons:
        return {
            "compatibility_score": 0,
            "recommendation": "not_eligible",
            "reasons": blocking_reasons,
            "advisory_only": True,
        }

    preference_score, reasons = _best_preference_score(
        preferences, ride, ride.get("shift") or "any"
    )
    score = preference_score + 15
    reasons.append("Vehicle type and seating capacity meet the ride requirement")

    if score >= 85:
        recommendation = "excellent_match"
    elif score >= 65:
        recommendation = "good_match"
    elif score >= 40:
        recommendation = "possible_match"
    else:
        recommendation = "low_preference_match"

    return {
        "compatibility_score": score,
        "recommendation": recommendation,
        "reasons": reasons,
        "advisory_only": True,
    }
