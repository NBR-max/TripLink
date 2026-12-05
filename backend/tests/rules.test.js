// tests/rules.test.js
// Unit tests for the pure business rules.
// Run with: npm test
//
// These functions have no database and no Express, so they can be tested
// in isolation. In the viva you can open this file and show exactly which
// rule each assertion protects.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    getShiftFromTime,
    vehicleCanServe,
    vehicleRankSql,
    addMinutes,
    toSqlDateTime,
    combineDateAndTime,
    computeReconfirmationDeadline,
    isPastPickup,
    isWithinPickupWindow
} = require('../utils/rules');

// ─── SHIFT WINDOWS ──────────────────────────────────────────
test('shift windows: 06-12 morning, 12-17 afternoon, 17-22 evening, 22-06 night', () => {
    assert.equal(getShiftFromTime('05:59'), 'night');
    assert.equal(getShiftFromTime('06:00'), 'morning');
    assert.equal(getShiftFromTime('11:59'), 'morning');
    assert.equal(getShiftFromTime('12:00'), 'afternoon');
    assert.equal(getShiftFromTime('16:59'), 'afternoon');
    assert.equal(getShiftFromTime('17:00'), 'evening');
    assert.equal(getShiftFromTime('21:59'), 'evening');
    assert.equal(getShiftFromTime('22:00'), 'night');
    assert.equal(getShiftFromTime('00:00'), 'night');
    assert.equal(getShiftFromTime('09:30:00'), 'morning');
});

test('shift windows: missing or invalid time returns "any"', () => {
    assert.equal(getShiftFromTime(null), 'any');
    assert.equal(getShiftFromTime(''), 'any');
    assert.equal(getShiftFromTime('not-a-time'), 'any');
});

// ─── VEHICLE RANK ───────────────────────────────────────────
test('a larger vehicle can serve a smaller requirement', () => {
    assert.equal(vehicleCanServe('suv', 'sedan'), true);
    assert.equal(vehicleCanServe('van', 'sedan'), true);
    assert.equal(vehicleCanServe('mini_bus', 'hatchback'), true);
    assert.equal(vehicleCanServe('sedan', 'hatchback'), true);
});

test('a vehicle can always serve its own type', () => {
    ['hatchback', 'sedan', 'suv', 'van', 'mini_bus'].forEach((type) => {
        assert.equal(vehicleCanServe(type, type), true);
    });
});

test('a smaller vehicle cannot serve a larger requirement', () => {
    assert.equal(vehicleCanServe('sedan', 'suv'), false);
    assert.equal(vehicleCanServe('hatchback', 'van'), false);
    assert.equal(vehicleCanServe('suv', 'mini_bus'), false);
});

test('unknown vehicle types are rejected instead of guessed', () => {
    assert.equal(vehicleCanServe('bicycle', 'sedan'), false);
    assert.equal(vehicleCanServe('sedan', 'spaceship'), false);
});

test('vehicleRankSql lists types in increasing rank order', () => {
    assert.equal(
        vehicleRankSql('v.vehicle_type'),
        "FIELD(v.vehicle_type, 'hatchback', 'sedan', 'suv', 'van', 'mini_bus')"
    );
});

// ─── TIME HELPERS ───────────────────────────────────────────
test('addMinutes adds exactly N minutes', () => {
    const base = new Date('2026-11-28T10:00:00');
    assert.equal(toSqlDateTime(addMinutes(base, 30)), '2026-11-28 10:30:00');
    assert.equal(addMinutes(base, -15).getMinutes(), 45);
});

test('combineDateAndTime accepts SQL DATE and TIME values', () => {
    const combined = combineDateAndTime('2026-11-28', '09:15:00');
    assert.equal(combined.getFullYear(), 2026);
    assert.equal(combined.getMonth(), 10); // zero-based November
    assert.equal(combined.getDate(), 28);
    assert.equal(combined.getHours(), 9);
    assert.equal(combined.getMinutes(), 15);
});

test('combineDateAndTime returns null when either part is missing', () => {
    assert.equal(combineDateAndTime(null, '09:00:00'), null);
    assert.equal(combineDateAndTime('2026-11-28', null), null);
});

test('toSqlDateTime formats a Date as MySQL DATETIME', () => {
    const date = new Date(2026, 0, 5, 7, 4, 9);
    assert.equal(toSqlDateTime(date), '2026-01-05 07:04:09');
});

// ─── RECONFIRMATION DEADLINE ────────────────────────────────
// Rule: deadline = min(now + 30 min, pickup - 15 min), floor now + 5 min.
test('reconfirmation: far pickup uses the 30-minute window', () => {
    const now = new Date('2026-11-28T10:00:00');
    const deadline = computeReconfirmationDeadline('2026-11-28', '14:00:00', now);
    assert.equal(toSqlDateTime(deadline), '2026-11-28 10:30:00');
});

test('reconfirmation: pickup 40 minutes away uses pickup - 15 minutes', () => {
    const now = new Date('2026-11-28T10:00:00');
    // pickup - 15 = 10:25, which is earlier than now + 30 = 10:30.
    const deadline = computeReconfirmationDeadline('2026-11-28', '10:40:00', now);
    assert.equal(toSqlDateTime(deadline), '2026-11-28 10:25:00');
});

test('reconfirmation: pickup 20 minutes away lands exactly on the 5-minute floor', () => {
    const now = new Date('2026-11-28T10:00:00');
    // pickup - 15 = 10:05 and now + 5 = 10:05, so the floor applies.
    const deadline = computeReconfirmationDeadline('2026-11-28', '10:20:00', now);
    assert.equal(toSqlDateTime(deadline), '2026-11-28 10:05:00');
});

test('reconfirmation: pickup 10 minutes away never drops below 5 minutes', () => {
    const now = new Date('2026-11-28T10:00:00');
    // pickup - 15 = 09:55, in the past, so the floor pushes it to 10:05.
    const deadline = computeReconfirmationDeadline('2026-11-28', '10:10:00', now);
    assert.equal(toSqlDateTime(deadline), '2026-11-28 10:05:00');
});

test('reconfirmation: deadline is never earlier than now + 5 minutes', () => {
    const now = new Date('2026-11-28T10:00:00');
    const floor = addMinutes(now, 5).getTime();

    [
        ['2026-11-28', '09:00:00'],
        ['2026-11-28', '10:01:00'],
        ['2026-11-28', '10:20:00'],
        ['2026-11-28', '11:00:00'],
        ['2026-11-29', '08:00:00']
    ].forEach(([date, time]) => {
        const deadline = computeReconfirmationDeadline(date, time, now);
        assert.ok(
            deadline.getTime() >= floor,
            `deadline ${deadline.toISOString()} must be >= floor`
        );
    });
});

test('reconfirmation: deadline is never later than now + 30 minutes', () => {
    const now = new Date('2026-11-28T10:00:00');
    const ceiling = addMinutes(now, 30).getTime();
    const deadline = computeReconfirmationDeadline('2026-12-05', '18:00:00', now);
    assert.ok(deadline.getTime() <= ceiling);
});

// ─── LAST-MINUTE EXPIRY ─────────────────────────────────────
test('a last-minute ride expires exactly at pickup time', () => {
    const now = new Date('2026-11-28T10:00:00');
    assert.equal(isPastPickup('2026-11-28', '10:01:00', now), false);
    assert.equal(isPastPickup('2026-11-28', '10:00:00', now), true);
    assert.equal(isPastPickup('2026-11-28', '09:59:00', now), true);
});

test('isPastPickup returns false when the pickup is unknown', () => {
    assert.equal(isPastPickup(null, null, new Date()), false);
});

// ─── URGENT PICKUP WINDOW ───────────────────────────────────
test('urgent window: an unassigned ride is urgent only inside the window', () => {
    const now = new Date('2026-11-28T10:00:00');
    assert.equal(isWithinPickupWindow('2026-11-28', '10:30:00', 30, now), true);
    assert.equal(isWithinPickupWindow('2026-11-28', '10:31:00', 30, now), false);
    assert.equal(isWithinPickupWindow('2026-11-28', '10:00:00', 30, now), false);
    assert.equal(isWithinPickupWindow('2026-11-28', '09:59:00', 30, now), false);
});
