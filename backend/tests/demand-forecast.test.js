// Tests for the local demand-forecast fallback. Pure functions only: no
// database and no network. The FastAPI service mirrors the same baseline.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    forecastDemand,
    shiftFromTime,
    weekdayOf,
    parseDate,
    formatDate,
    LOOKBACK_DAYS
} = require('../services/demand-forecast.service');

const target = {
    pickup_date: '2026-11-23', // Monday
    pickup_time: '09:00:00',
    pickup_location: 'Koramangala',
    destination: 'Whitefield',
    vehicle_type_required: 'sedan'
};

const history = () => [
    { ...target, pickup_date: '2026-11-09' },
    { ...target, pickup_date: '2026-11-16' },
    { ...target, pickup_date: '2026-11-16' },
    { ...target, pickup_date: '2026-11-17' } // Tuesday
];

test('date helpers keep the calendar day stable', () => {
    const date = parseDate('2026-11-23');
    assert.equal(formatDate(date), '2026-11-23');
    assert.equal(weekdayOf(date), 0); // Monday
    assert.equal(weekdayOf(parseDate('2026-11-29')), 6); // Sunday
    assert.equal(LOOKBACK_DAYS, 42);
});

test('shift windows match the rest of the app', () => {
    assert.equal(shiftFromTime('05:59:00'), 'night');
    assert.equal(shiftFromTime('06:00:00'), 'morning');
    assert.equal(shiftFromTime('11:59:00'), 'morning');
    assert.equal(shiftFromTime('12:00:00'), 'afternoon');
    assert.equal(shiftFromTime('17:00:00'), 'evening');
    assert.equal(shiftFromTime('22:00:00'), 'night');
});

test('forecast zero-fills comparable weekdays', () => {
    const result = forecastDemand(target, history());

    assert.equal(result.occurrences_used, 6);
    assert.equal(result.forecasted_ride_count, 0.5);
    assert.equal(result.historical_sample_days, 2);
    assert.equal(result.historical_ride_count, 3);
    assert.equal(result.basis, 'same weekday, route, vehicle type, and shift');
    assert.equal(result.advisory_only, true);
});

test('weekday profile covers all seven days', () => {
    const result = forecastDemand(target, history());

    assert.equal(result.weekday_profile.length, 7);
    assert.equal(result.weekday_profile[0].label, 'Mon');
    assert.equal(result.weekday_profile[0].ride_count, 3);
    assert.equal(result.weekday_profile[0].expected, 0.5);
    assert.equal(result.weekday_profile[1].ride_count, 1);
});

test('shift and route breakdowns are explainable', () => {
    const result = forecastDemand(target, history());

    const morning = result.shift_profile.find((item) => item.shift === 'morning');
    assert.equal(morning.ride_count, 4);
    assert.equal(morning.share, 1);
    assert.equal(result.top_routes[0].pickup, 'Koramangala');
    assert.equal(result.top_routes[0].ride_count, 4);
    assert.equal(result.comparable_days[0].date, '2026-11-16');
    assert.equal(result.comparable_days[0].ride_count, 2);
});

test('already scheduled rides reduce the remaining forecast', () => {
    const result = forecastDemand(target, history(), {
        scheduled_rides: [
            { ...target, pickup_time: '09:30:00' },
            { ...target, pickup_time: '14:00:00' }
        ]
    });

    assert.deepEqual(result.already_scheduled, {
        total: 2,
        same_route: 2,
        same_slot: 1
    });
    assert.equal(result.remaining_expected, 0);
});

test('recommendation flags a fleet shortfall', () => {
    const steady = ['2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16']
        .flatMap((pickup_date) => [1, 2, 3].map(() => ({ ...target, pickup_date })));

    const result = forecastDemand(target, steady, {
        fleet: {
            approved_drivers: 4,
            available_drivers: 2,
            available_eligible_drivers: 1
        }
    });

    assert.equal(result.forecasted_ride_count, 3);
    assert.equal(result.confidence, 'high');
    assert.equal(result.recommendation.recommended_drivers, 4);
    assert.equal(result.recommendation.shortfall, 3);
    assert.match(result.recommendation.message, /plan for 3 more/);
});

test('empty history is reported honestly', () => {
    const result = forecastDemand(target, []);

    assert.equal(result.forecasted_ride_count, 0);
    assert.deepEqual(result.forecast_range, [0, 0]);
    assert.equal(result.confidence, 'insufficient');
    assert.equal(result.historical_sample_days, 0);
    assert.equal(result.weekday_profile[0].ride_count, 0);
    assert.match(result.recommendation.message, /No comparable demand yet/);
});

test('rides older than the lookback window are ignored', () => {
    const result = forecastDemand(target, [
        { ...target, pickup_date: '2026-08-03' }
    ]);

    assert.equal(result.historical_ride_count, 0);
    assert.equal(result.forecasted_ride_count, 0);
});

test('a different route falls back to same-weekday demand', () => {
    const result = forecastDemand(
        { ...target, pickup_location: 'Jayanagar', destination: 'BTM Layout' },
        history()
    );

    assert.equal(result.basis, 'same weekday across this agency');
    assert.equal(result.forecasted_ride_count, 0.5);
});

test('no same-weekday history falls back to active-day demand', () => {
    const result = forecastDemand(
        { ...target, pickup_date: '2026-11-24' }, // Tuesday, but no Tuesday history
        [{ ...target, pickup_date: '2026-11-09' }] // Monday only
    );

    assert.equal(result.basis, 'all historical rides for this agency');
    assert.equal(result.occurrences_used, 42);
    assert.equal(result.historical_sample_days, 1);
    assert.equal(result.forecasted_ride_count, 1);
    assert.equal(result.confidence, 'low');
});
