// config/constants.js
// One place for every business rule number.
// If an examiner asks "where is the 120-minute conflict window defined?",
// the answer is this file (or the environment variable that overrides it).

const VEHICLE_RANK = Object.freeze({
    hatchback: 1,
    sedan: 2,
    suv: 3,
    van: 4,
    mini_bus: 5
});

const VEHICLE_TYPES = Object.freeze(Object.keys(VEHICLE_RANK));

// Shift windows agreed in the design:
//   morning   06:00 - 11:59
//   afternoon 12:00 - 16:59
//   evening   17:00 - 21:59
//   night     22:00 - 05:59
const SHIFT_WINDOWS = Object.freeze({
    morning: [6, 12],
    afternoon: [12, 17],
    evening: [17, 22],
    night: [22, 6]
});

const REQUIRED_DOCUMENTS = Object.freeze(['driving_license', 'vehicle_registration']);

const DOCUMENT_TYPES = Object.freeze([
    'driving_license',
    'vehicle_registration',
    'insurance',
    'identity_proof'
]);

const ALLOWED_DOCUMENT_MIME_TYPES = Object.freeze([
    'application/pdf',
    'image/jpeg',
    'image/png'
]);

const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024; // 8 MB

// A driver may not hold another active assignment whose pickup is within
// this many minutes of the new ride. It covers primary AND backup roles.
const CONFLICT_WINDOW_MINUTES = Number(process.env.CONFLICT_WINDOW_MINUTES || 120);

// Reconfirmation rules:
//   deadline = min(now + 30 min, pickup - 15 min)
//   but never earlier than now + 5 min (the floor).
const RECONFIRM_MAX_MINUTES = Number(process.env.RECONFIRM_MAX_MINUTES || 30);
const RECONFIRM_PICKUP_BUFFER_MINUTES = Number(
    process.env.RECONFIRM_PICKUP_BUFFER_MINUTES || 15
);
const RECONFIRM_FLOOR_MINUTES = Number(process.env.RECONFIRM_FLOOR_MINUTES || 5);

// A normal open ride with no accepted driver joins the last-minute board when
// its pickup is this close. True last-minute rides (a primary cancelled and no
// backup was left) are always shown regardless of this window.
const URGENT_PICKUP_WINDOW_MINUTES = Number(
    process.env.URGENT_PICKUP_WINDOW_MINUTES || 30
);

module.exports = {
    VEHICLE_RANK,
    VEHICLE_TYPES,
    SHIFT_WINDOWS,
    REQUIRED_DOCUMENTS,
    DOCUMENT_TYPES,
    ALLOWED_DOCUMENT_MIME_TYPES,
    MAX_DOCUMENT_BYTES,
    CONFLICT_WINDOW_MINUTES,
    RECONFIRM_MAX_MINUTES,
    RECONFIRM_PICKUP_BUFFER_MINUTES,
    RECONFIRM_FLOOR_MINUTES,
    URGENT_PICKUP_WINDOW_MINUTES
};
