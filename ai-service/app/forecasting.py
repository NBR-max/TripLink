"""Explainable demand forecasting for one agency's ride requirements.

The model is deliberately simple and auditable:

* only the requesting agency's rides are used;
* the lookback window is six weeks (42 days);
* the headline forecast is the average number of comparable rides on the
  same weekday, **counting weeks with no ride as zero**;
* the response explains the sample, the weekday profile, the busiest routes
  and the fleet gap so an agency can act on it.

It is advisory only. It never allocates a driver, changes a deadline, or
blocks a ride.
"""

from __future__ import annotations

import math
from collections import Counter
from datetime import date, datetime, timedelta
from statistics import pstdev
from typing import Any, Iterable

LOOKBACK_DAYS = 42
WEEKDAY_LABELS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
SHIFT_ORDER = ("morning", "afternoon", "evening", "night")


def _normalise(value: str | None) -> str:
    return " ".join((value or "").lower().split())


def _parse_date(value: str | date | datetime) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return datetime.strptime(str(value)[:10], "%Y-%m-%d").date()


def _shift_from_time(time_value: str | None) -> str:
    try:
        hour = int(str(time_value or "00:00").split(":")[0])
    except (TypeError, ValueError):
        hour = 0
    if 6 <= hour < 12:
        return "morning"
    if 12 <= hour < 17:
        return "afternoon"
    if 17 <= hour < 22:
        return "evening"
    return "night"


def _dates_for_weekday(start: date, end: date, weekday: int) -> list[date]:
    """Every occurrence of ``weekday`` in ``[start, end)``."""
    dates: list[date] = []
    current = start
    while current < end:
        if current.weekday() == weekday:
            dates.append(current)
        current += timedelta(days=1)
    return dates


def _all_dates(start: date, end: date) -> list[date]:
    return [start + timedelta(days=offset) for offset in range((end - start).days)]


def _counts_by_date(rides: Iterable[dict[str, Any]]) -> Counter:
    counts: Counter = Counter()
    for ride in rides:
        counts[_parse_date(ride["pickup_date"])] += 1
    return counts


def _route_key(ride: dict[str, Any]) -> tuple[str, str]:
    return (
        _normalise(ride.get("pickup_location")),
        _normalise(ride.get("destination")),
    )


def _same_route_and_vehicle(ride: dict[str, Any], target: dict[str, Any]) -> bool:
    return (
        _route_key(ride) == _route_key(target)
        and ride.get("vehicle_type_required") == target.get("vehicle_type_required")
    )


def _select_comparable(
    history: list[tuple[dict[str, Any], date]],
    target: dict[str, Any],
    target_date: date,
    target_shift: str,
) -> tuple[list[tuple[dict[str, Any], date]], str, bool]:
    """Choose the most specific comparable set, strongest first."""
    same_weekday = [
        (ride, ride_date)
        for ride, ride_date in history
        if ride_date.weekday() == target_date.weekday()
    ]
    exact = [
        (ride, ride_date)
        for ride, ride_date in same_weekday
        if _same_route_and_vehicle(ride, target)
        and _shift_from_time(ride.get("pickup_time")) == target_shift
    ]
    route_match = [
        (ride, ride_date)
        for ride, ride_date in same_weekday
        if _same_route_and_vehicle(ride, target)
    ]

    if exact:
        return exact, "same weekday, route, vehicle type, and shift", True
    if route_match:
        return route_match, "same weekday, route, and vehicle type", True
    if same_weekday:
        return same_weekday, "same weekday across this agency", True
    return history, "all historical rides for this agency", False


def _confidence(active_days: int, coefficient_of_variation: float) -> tuple[str, str]:
    if active_days == 0:
        return "insufficient", f"No comparable ride in the last {LOOKBACK_DAYS} days"
    if active_days >= 6 and coefficient_of_variation <= 0.6:
        return "high", f"{active_days} comparable days with stable demand"
    if active_days >= 3 and coefficient_of_variation <= 1.2:
        return "medium", f"{active_days} comparable days, some variation"
    return (
        "low",
        f"{active_days} comparable day(s), sparse data or high variation",
    )


def _weekday_profile(
    history: list[tuple[dict[str, Any], date]],
    lookback_start: date,
    target_date: date,
) -> list[dict[str, Any]]:
    counts = _counts_by_date(ride for ride, _ in history)
    profile = []
    for weekday in range(7):
        dates = _dates_for_weekday(lookback_start, target_date, weekday)
        ride_count = sum(counts.get(day, 0) for day in dates)
        expected = round(ride_count / len(dates), 1) if dates else 0.0
        profile.append(
            {
                "weekday": weekday,
                "label": WEEKDAY_LABELS[weekday],
                "expected": expected,
                "ride_count": ride_count,
                "occurrences": len(dates),
            }
        )
    return profile


def _shift_profile(history: list[tuple[dict[str, Any], date]]) -> list[dict[str, Any]]:
    counts = Counter(_shift_from_time(ride.get("pickup_time")) for ride, _ in history)
    total = len(history)
    return [
        {
            "shift": shift,
            "ride_count": counts.get(shift, 0),
            "share": round(counts.get(shift, 0) / total, 2) if total else 0.0,
        }
        for shift in SHIFT_ORDER
    ]


def _top_routes(history: list[tuple[dict[str, Any], date]]) -> list[dict[str, Any]]:
    routes: dict[tuple[str, str], dict[str, Any]] = {}
    for ride, ride_date in history:
        key = _route_key(ride)
        entry = routes.setdefault(
            key,
            {
                "pickup": ride.get("pickup_location"),
                "destination": ride.get("destination"),
                "ride_count": 0,
                "dates": set(),
            },
        )
        entry["ride_count"] += 1
        entry["dates"].add(ride_date)

    ordered = sorted(
        routes.values(),
        key=lambda entry: (-entry["ride_count"], _normalise(entry["pickup"])),
    )
    return [
        {
            "pickup": entry["pickup"],
            "destination": entry["destination"],
            "ride_count": entry["ride_count"],
            "active_days": len(entry["dates"]),
        }
        for entry in ordered[:5]
    ]


def _comparable_days(
    selected: list[tuple[dict[str, Any], date]],
) -> list[dict[str, Any]]:
    counts = _counts_by_date(ride for ride, _ in selected)
    return [
        {
            "date": day.isoformat(),
            "label": day.strftime("%a %d %b"),
            "ride_count": counts[day],
        }
        for day in sorted(counts, reverse=True)
    ][:8]


def _recommendation(
    high: float,
    forecast: float,
    already_scheduled: dict[str, int],
    context: dict[str, Any],
) -> dict[str, Any]:
    recommended = max(1, math.ceil(high)) if high > 0 else 1
    fleet = context.get("fleet") or {}
    approved = fleet.get("approved_drivers")
    available = fleet.get("available_drivers")
    eligible = fleet.get("available_eligible_drivers")
    baseline = eligible if eligible is not None else available
    shortfall = max(0, recommended - baseline) if baseline is not None else None

    if forecast <= 0:
        message = "No comparable demand yet. Publish and complete a few rides to build a baseline."
    elif shortfall is None:
        message = (
            f"Worst case is {high} ride(s); keep about {recommended} driver(s) available."
        )
    elif shortfall > 0:
        message = (
            f"Worst case is {high} ride(s); keep about {recommended} driver(s) available. "
            f"Only {baseline} eligible driver(s) are free, so plan for {shortfall} more."
        )
    else:
        message = (
            f"Worst case is {high} ride(s); {baseline} eligible driver(s) are already free."
        )

    return {
        "recommended_drivers": recommended,
        "approved_drivers": approved,
        "available_drivers": available,
        "available_eligible_drivers": eligible,
        "shortfall": shortfall,
        "already_scheduled": already_scheduled["same_slot"],
        "message": message,
    }


def forecast_demand(
    target: dict[str, Any],
    historical_rides: list[dict[str, Any]],
    context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Forecast one route/shift for one agency without pooling agencies."""
    context = context or {}
    target_date = _parse_date(target["pickup_date"])
    target_shift = _shift_from_time(target.get("pickup_time"))
    lookback_start = target_date - timedelta(days=LOOKBACK_DAYS)

    history: list[tuple[dict[str, Any], date]] = []
    for ride in historical_rides:
        ride_date = _parse_date(ride["pickup_date"])
        if lookback_start <= ride_date < target_date:
            history.append((ride, ride_date))

    selected, basis, uses_weekday = _select_comparable(
        history, target, target_date, target_shift
    )
    if not selected:
        basis = f"no history in the last {LOOKBACK_DAYS} days"

    # Zero-fill the window: a week with no ride is evidence, not a gap. When
    # there is no same-weekday history at all, fall back to the average on
    # active days instead of diluting it across every calendar day.
    if uses_weekday:
        occurrences = _dates_for_weekday(
            lookback_start, target_date, target_date.weekday()
        )
    else:
        occurrences = _all_dates(lookback_start, target_date)

    selected_counts = _counts_by_date(ride for ride, _ in selected)
    counts = [selected_counts.get(day, 0) for day in occurrences]
    active_days = sum(1 for count in counts if count > 0)
    denominator = len(counts) if uses_weekday else active_days
    forecast = round(sum(counts) / denominator, 1) if denominator else 0.0

    variability = round(pstdev(counts), 1) if len(counts) > 1 else 0.0
    if forecast > 0 and len(counts) > 1:
        coefficient_of_variation = pstdev(counts) / forecast
    else:
        coefficient_of_variation = 0.0

    spread = max(0.3, variability) if sum(counts) else 0.0
    low = max(0.0, round(forecast - spread, 1))
    high = round(forecast + spread, 1)
    confidence, confidence_reason = _confidence(active_days, coefficient_of_variation)

    scheduled = context.get("scheduled_rides") or []
    same_route = [ride for ride in scheduled if _route_key(ride) == _route_key(target)]
    same_slot = [
        ride
        for ride in same_route
        if _shift_from_time(ride.get("pickup_time")) == target_shift
    ]
    already_scheduled = {
        "total": len(scheduled),
        "same_route": len(same_route),
        "same_slot": len(same_slot),
    }
    remaining_expected = round(max(0.0, forecast - len(same_slot)), 1)

    return {
        "forecasted_ride_count": forecast,
        "forecast_range": [low, high],
        "variability": variability,
        "confidence": confidence,
        "confidence_reason": confidence_reason,
        "historical_sample_days": active_days,
        "historical_ride_count": len(selected),
        "lookback_days": LOOKBACK_DAYS,
        "occurrences_used": len(counts),
        "basis": basis,
        "target_shift": target_shift,
        "target_weekday": target_date.weekday(),
        "weekday_profile": _weekday_profile(history, lookback_start, target_date),
        "shift_profile": _shift_profile(history),
        "top_routes": _top_routes(history),
        "comparable_days": _comparable_days(selected),
        "already_scheduled": already_scheduled,
        "remaining_expected": remaining_expected,
        "recommendation": _recommendation(high, forecast, already_scheduled, context),
        "model_type": "explainable_seasonal_baseline",
        "advisory_only": True,
    }
