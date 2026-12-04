// Local demand-forecast fallback.
//
// The FastAPI service is the primary implementation. This module mirrors the
// same explainable baseline so the agency dashboard still works when the AI
// service is offline, just like the ETA fallback. It is advisory only.

const LOOKBACK_DAYS = 42;
const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SHIFT_ORDER = ['morning', 'afternoon', 'evening', 'night'];

const round1 = (value) => Math.round(value * 10) / 10;

const normalise = (value) => String(value || '').toLowerCase().split(/\s+/).filter(Boolean).join(' ');

const parseDate = (value) => {
    if (value instanceof Date) {
        return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
    }
    const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day));
};

const formatDate = (value) => value.toISOString().slice(0, 10);

const addDays = (value, days) =>
    new Date(value.getTime() + days * 24 * 60 * 60 * 1000);

const weekdayOf = (value) => (value.getUTCDay() + 6) % 7; // Monday = 0

const shiftFromTime = (timeValue) => {
    const hour = Number(String(timeValue || '00:00').split(':')[0]) || 0;
    if (hour >= 6 && hour < 12) return 'morning';
    if (hour >= 12 && hour < 17) return 'afternoon';
    if (hour >= 17 && hour < 22) return 'evening';
    return 'night';
};

const datesForWeekday = (start, end, weekday) => {
    const dates = [];
    for (let day = start; day < end; day = addDays(day, 1)) {
        if (weekdayOf(day) === weekday) dates.push(day);
    }
    return dates;
};

const allDates = (start, end) => {
    const dates = [];
    for (let day = start; day < end; day = addDays(day, 1)) dates.push(day);
    return dates;
};

const countsByDate = (rides) => {
    const counts = new Map();
    for (const ride of rides) {
        const key = formatDate(parseDate(ride.pickup_date));
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
};

const routeKey = (ride) =>
    `${normalise(ride.pickup_location)}|${normalise(ride.destination)}`;

const sameRouteAndVehicle = (ride, target) =>
    routeKey(ride) === routeKey(target) &&
    ride.vehicle_type_required === target.vehicle_type_required;

const populationStdev = (values) => {
    if (values.length === 0) return 0;
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
    return Math.sqrt(variance);
};

const selectComparable = (history, target, targetDate, targetShift) => {
    const sameWeekday = history.filter((entry) => weekdayOf(entry.date) === weekdayOf(targetDate));
    const exact = sameWeekday.filter(
        (entry) =>
            sameRouteAndVehicle(entry.ride, target) &&
            shiftFromTime(entry.ride.pickup_time) === targetShift
    );
    const routeMatch = sameWeekday.filter((entry) =>
        sameRouteAndVehicle(entry.ride, target)
    );

    if (exact.length) {
        return { selected: exact, basis: 'same weekday, route, vehicle type, and shift', usesWeekday: true };
    }
    if (routeMatch.length) {
        return { selected: routeMatch, basis: 'same weekday, route, and vehicle type', usesWeekday: true };
    }
    if (sameWeekday.length) {
        return { selected: sameWeekday, basis: 'same weekday across this agency', usesWeekday: true };
    }
    return { selected: history, basis: 'all historical rides for this agency', usesWeekday: false };
};

const confidenceFor = (activeDays, coefficientOfVariation) => {
    if (activeDays === 0) {
        return { confidence: 'insufficient', reason: `No comparable ride in the last ${LOOKBACK_DAYS} days` };
    }
    if (activeDays >= 6 && coefficientOfVariation <= 0.6) {
        return { confidence: 'high', reason: `${activeDays} comparable days with stable demand` };
    }
    if (activeDays >= 3 && coefficientOfVariation <= 1.2) {
        return { confidence: 'medium', reason: `${activeDays} comparable days, some variation` };
    }
    return {
        confidence: 'low',
        reason: `${activeDays} comparable day(s), sparse data or high variation`
    };
};

const weekdayProfile = (history, lookbackStart, targetDate) => {
    const counts = countsByDate(history.map((entry) => entry.ride));
    return Array.from({ length: 7 }, (_, weekday) => {
        const dates = datesForWeekday(lookbackStart, targetDate, weekday);
        const rideCount = dates.reduce(
            (sum, day) => sum + (counts.get(formatDate(day)) || 0),
            0
        );
        return {
            weekday,
            label: WEEKDAY_LABELS[weekday],
            expected: dates.length ? round1(rideCount / dates.length) : 0,
            ride_count: rideCount,
            occurrences: dates.length
        };
    });
};

const shiftProfile = (history) => {
    const counts = { morning: 0, afternoon: 0, evening: 0, night: 0 };
    for (const entry of history) counts[shiftFromTime(entry.ride.pickup_time)] += 1;
    const total = history.length;
    return SHIFT_ORDER.map((shift) => ({
        shift,
        ride_count: counts[shift],
        share: total ? Math.round((counts[shift] / total) * 100) / 100 : 0
    }));
};

const topRoutes = (history) => {
    const routes = new Map();
    for (const entry of history) {
        const key = routeKey(entry.ride);
        const item = routes.get(key) || {
            pickup: entry.ride.pickup_location,
            destination: entry.ride.destination,
            ride_count: 0,
            dates: new Set()
        };
        item.ride_count += 1;
        item.dates.add(formatDate(entry.date));
        routes.set(key, item);
    }
    return [...routes.values()]
        .sort((a, b) => b.ride_count - a.ride_count || normalise(a.pickup).localeCompare(normalise(b.pickup)))
        .slice(0, 5)
        .map((item) => ({
            pickup: item.pickup,
            destination: item.destination,
            ride_count: item.ride_count,
            active_days: item.dates.size
        }));
};

const comparableDays = (selected) => {
    const counts = countsByDate(selected.map((entry) => entry.ride));
    return [...counts.keys()]
        .sort()
        .reverse()
        .slice(0, 8)
        .map((key) => {
            const date = parseDate(key);
            return {
                date: key,
                label: `${WEEKDAY_LABELS[weekdayOf(date)]} ${String(date.getUTCDate()).padStart(2, '0')} ${MONTH_LABELS[date.getUTCMonth()]}`,
                ride_count: counts.get(key)
            };
        });
};

const buildRecommendation = (high, forecast, alreadyScheduled, context) => {
    const recommended = high > 0 ? Math.max(1, Math.ceil(high)) : 1;
    const fleet = context.fleet || {};
    const approved = fleet.approved_drivers ?? null;
    const available = fleet.available_drivers ?? null;
    const eligible = fleet.available_eligible_drivers ?? null;
    const baseline = eligible ?? available;
    const shortfall = baseline === null ? null : Math.max(0, recommended - baseline);

    let message;
    if (forecast <= 0) {
        message = 'No comparable demand yet. Publish and complete a few rides to build a baseline.';
    } else if (shortfall === null) {
        message = `Worst case is ${high} ride(s); keep about ${recommended} driver(s) available.`;
    } else if (shortfall > 0) {
        message = `Worst case is ${high} ride(s); keep about ${recommended} driver(s) available. ` +
            `Only ${baseline} eligible driver(s) are free, so plan for ${shortfall} more.`;
    } else {
        message = `Worst case is ${high} ride(s); ${baseline} eligible driver(s) are already free.`;
    }

    return {
        recommended_drivers: recommended,
        approved_drivers: approved,
        available_drivers: available,
        available_eligible_drivers: eligible,
        shortfall,
        already_scheduled: alreadyScheduled.same_slot,
        message
    };
};

const forecastDemand = (target, historicalRides = [], context = {}) => {
    const targetDate = parseDate(target.pickup_date);
    const targetShift = shiftFromTime(target.pickup_time);
    const lookbackStart = addDays(targetDate, -LOOKBACK_DAYS);

    const history = [];
    for (const ride of historicalRides) {
        const rideDate = parseDate(ride.pickup_date);
        if (rideDate >= lookbackStart && rideDate < targetDate) {
            history.push({ ride, date: rideDate });
        }
    }

    const { selected, basis: selectedBasis, usesWeekday } = selectComparable(
        history,
        target,
        targetDate,
        targetShift
    );
    const basis = selected.length
        ? selectedBasis
        : `no history in the last ${LOOKBACK_DAYS} days`;

    const occurrences = usesWeekday
        ? datesForWeekday(lookbackStart, targetDate, weekdayOf(targetDate))
        : allDates(lookbackStart, targetDate);

    const selectedCounts = countsByDate(selected.map((entry) => entry.ride));
    const counts = occurrences.map((day) => selectedCounts.get(formatDate(day)) || 0);
    const activeDays = counts.filter((value) => value > 0).length;
    const denominator = usesWeekday ? counts.length : activeDays;
    const forecast = denominator
        ? round1(counts.reduce((sum, value) => sum + value, 0) / denominator)
        : 0;

    const variability = counts.length > 1 ? round1(populationStdev(counts)) : 0;
    const coefficientOfVariation = forecast > 0 && counts.length > 1
        ? populationStdev(counts) / forecast
        : 0;

    const spread = counts.some((value) => value > 0) ? Math.max(0.3, variability) : 0;
    const low = Math.max(0, round1(forecast - spread));
    const high = round1(forecast + spread);
    const { confidence, reason: confidenceReason } = confidenceFor(
        activeDays,
        coefficientOfVariation
    );

    const scheduled = context.scheduled_rides || [];
    const sameRoute = scheduled.filter((ride) => routeKey(ride) === routeKey(target));
    const sameSlot = sameRoute.filter(
        (ride) => shiftFromTime(ride.pickup_time) === targetShift
    );
    const alreadyScheduled = {
        total: scheduled.length,
        same_route: sameRoute.length,
        same_slot: sameSlot.length
    };
    const remainingExpected = round1(Math.max(0, forecast - sameSlot.length));

    return {
        forecasted_ride_count: forecast,
        forecast_range: [low, high],
        variability,
        confidence,
        confidence_reason: confidenceReason,
        historical_sample_days: activeDays,
        historical_ride_count: selected.length,
        lookback_days: LOOKBACK_DAYS,
        occurrences_used: counts.length,
        basis,
        target_shift: targetShift,
        target_weekday: weekdayOf(targetDate),
        weekday_profile: weekdayProfile(history, lookbackStart, targetDate),
        shift_profile: shiftProfile(history),
        top_routes: topRoutes(history),
        comparable_days: comparableDays(selected),
        already_scheduled: alreadyScheduled,
        remaining_expected: remainingExpected,
        recommendation: buildRecommendation(high, forecast, alreadyScheduled, context),
        model_type: 'explainable_seasonal_baseline',
        advisory_only: true
    };
};

module.exports = {
    forecastDemand,
    shiftFromTime,
    weekdayOf,
    datesForWeekday,
    parseDate,
    formatDate,
    LOOKBACK_DAYS
};
