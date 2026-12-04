// utils/audit.js
// Append-only ride history. Every important state change writes one row.
// `connection` is optional so this works inside and outside a transaction.

const db = require('../config/db');

const logRideEvent = async (rideId, actorUserId, eventType, metadata = null, connection = null) => {
    const runner = connection || db;
    await runner.query(
        `INSERT INTO ride_events (ride_id, actor_user_id, event_type, metadata)
         VALUES (?, ?, ?, ?)`,
        [rideId, actorUserId || null, eventType, metadata ? JSON.stringify(metadata) : null]
    );
};

module.exports = { logRideEvent };
