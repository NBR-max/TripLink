// utils/rules.js
// Pure business rules. No database, no Express.
// Pure functions are easy to unit-test and easy to explain in a viva.

const {
    VEHICLE_RANK,
    RECONFIRM_MAX_MINUTES,
    RECONFIRM_PICKUP_BUFFER_MINUTES,
    RECONFIRM_FLOOR_MINUTES
} = require('../config/constants');

// ─── SHIFT ──────────────────────────────────────────────────
// Accepts "09:30", "09:30:00" or a Date-like string.
const getShiftFromTime = (timeStr) => {
    if (!timeStr) return 'any';
    const hour = Number(String(timeStr).split(':')[0]);
    if (Number.isNaN(hour)) return 'any';
    if (hour >= 6 && hour < 12) return 'morning';
    if (hour >= 12 && hour < 17) return 'afternoon';
    if (hour >= 17 && hour < 22) return 'evening';
    return 'night';
};

// ─── VEHICLE ────────────────────────────────────────────────
// A larger vehicle may serve a smaller requirement:
//   SUV (3) can serve sedan (2), van (4) can serve SUV (3), etc.
// A smaller vehicle can never serve a larger requirement.
const vehicleCanServe = (driverVehicleType, requiredVehicleType) => {
    const driverRank = VEHICLE_RANK[driverVehicleType];
    const requiredRank = VEHICLE_RANK[requiredVehicleType];
    if (!driverRank || !requiredRank) return false;
    return driverRank >= requiredRank;
};

// SQL equivalent of the rank map. Used so matching stays in one query.
// FIELD() returns 1..5 in the order given, so >= is the same rule.
const vehicleRankSql = (column) =>
    `FIELD(${column}, 'hatchback', 'sedan', 'suv', 'van', 'mini_bus')`;

// ─── TIME HELPERS ───────────────────────────────────────────
const addMinutes = (date, minutes) => new Date(date.getTime() + minutes * 60 * 1000);

const toSqlDateTime = (date) => {
    const pad = (n) => String(n).padStart(2, '0');
    return (
        `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
        `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    );
};

// Combine a DATE ('2026-11-28') and TIME ('09:00:00') into a JS Date.
const combineDateAndTime = (dateValue, timeValue) => {
    if (!dateValue || !timeValue) return null;
    const datePart = String(dateValue).slice(0, 10);
    const timePart = String(timeValue).slice(0, 8);
    return new Date(`${datePart}T${timePart}`);
};

// ─── RECONFIRMATION DEADLINE ────────────────────────────────
// deadline = min(now + 30 min, pickup - 15 min)
// with a floor of now + 5 min so the driver always gets a fair chance.
const computeReconfirmationDeadline = (
    pickupDate,
    pickupTime,
    now = new Date()
) => {
    const pickupAt = combineDateAndTime(pickupDate, pickupTime);
    const thirtyMinutes = addMinutes(now, RECONFIRM_MAX_MINUTES);
    const beforePickup = pickupAt
        ? addMinutes(pickupAt, -RECONFIRM_PICKUP_BUFFER_MINUTES)
        : thirtyMinutes;

    const earliestCandidate =
        beforePickup.getTime() < thirtyMinutes.getTime()
            ? beforePickup
            : thirtyMinutes;

    const floor = addMinutes(now, RECONFIRM_FLOOR_MINUTES);
    return earliestCandidate.getTime() < floor.getTime() ? floor : earliestCandidate;
};

// ─── LAST-MINUTE EXPIRY ─────────────────────────────────────
// A last-minute ride is claimable only until its pickup moment.
const isPastPickup = (pickupDate, pickupTime, now = new Date()) => {
    const pickupAt = combineDateAndTime(pickupDate, pickupTime);
    if (!pickupAt) return false;
    return pickupAt.getTime() <= now.getTime();
};

// A normal open ride becomes an "urgent" rescue candidate when its pickup is
// still in the future but no more than `minutes` away.
const isWithinPickupWindow = (
    pickupDate,
    pickupTime,
    minutes,
    now = new Date()
) => {
    const pickupAt = combineDateAndTime(pickupDate, pickupTime);
    if (!pickupAt) return false;
    const remaining = pickupAt.getTime() - now.getTime();
    return remaining > 0 && remaining <= Number(minutes) * 60 * 1000;
};

module.exports = {
    getShiftFromTime,
    vehicleCanServe,
    vehicleRankSql,
    addMinutes,
    toSqlDateTime,
    combineDateAndTime,
    computeReconfirmationDeadline,
    isPastPickup,
    isWithinPickupWindow
};
