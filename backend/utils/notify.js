// utils/notify.js
// Small helper so every service writes notifications the same way.
// `connection` is optional (use it inside a transaction).

const db = require('../config/db');
const realtime = require('../realtime/hub');

const notifyUser = async (
    userId,
    { rideId = null, type = 'general', title, message },
    connection = null
) => {
    const runner = connection || db;
    const [result] = await runner.query(
        `INSERT INTO notifications (user_id, ride_id, type, title, message)
         VALUES (?, ?, ?, ?, ?)`,
        [userId, rideId, type, title, message]
    );

    // Realtime hint. The bell refetches from REST, so a rolled-back
    // transaction cannot leave a phantom notification on screen.
    realtime.emitNotification(userId, {
        refresh: true,
        notification: {
            id: result.insertId,
            ride_id: rideId,
            type,
            title,
            message,
            is_read: 0
        }
    });
};

const notifyUsers = async (
    userIds,
    { rideId = null, type = 'general', title, message },
    connection = null
) => {
    if (!userIds.length) return;
    const runner = connection || db;
    const values = userIds.map((userId) => [userId, rideId, type, title, message]);
    await runner.query(
        `INSERT INTO notifications (user_id, ride_id, type, title, message) VALUES ?`,
        [values]
    );

    for (const userId of new Set(userIds)) {
        realtime.emitNotification(userId, {
            refresh: true,
            notification: { ride_id: rideId, type, title, message, is_read: 0 }
        });
    }
};

// Look up the user id behind an agency profile.
const getAgencyUserId = async (agencyId, connection = null) => {
    const runner = connection || db;
    const [rows] = await runner.query('SELECT user_id FROM agencies WHERE id = ?', [agencyId]);
    return rows.length ? rows[0].user_id : null;
};

// Look up the user id behind a driver profile.
const getDriverUserId = async (driverId, connection = null) => {
    const runner = connection || db;
    const [rows] = await runner.query('SELECT user_id FROM drivers WHERE id = ?', [driverId]);
    return rows.length ? rows[0].user_id : null;
};

module.exports = { notifyUser, notifyUsers, getAgencyUserId, getDriverUserId };
