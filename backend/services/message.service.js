// services/message.service.js
// Ride-scoped in-app messaging.
//
// A conversation is always (ride, agency user, driver user).
// Only participants of that ride may read or write it:
//   - the agency that owns the ride
//   - a driver with an assignment on that ride
//
// There is no WebSocket in this project. The frontend polls every 10 seconds.

const db = require('../config/db');
const { notifyUser } = require('../utils/notify');
const realtime = require('../realtime/hub');

// ─── PARTICIPANT CHECK ──────────────────────────────────────
const assertRideParticipant = async (user, rideId) => {
    const [rides] = await db.query(
        `SELECT r.id, r.agency_id, r.pickup_location, r.destination,
                r.pickup_date, r.pickup_time, r.status, a.user_id AS agency_user_id,
                a.company_name AS agency_name
         FROM rides r
         JOIN agencies a ON a.id = r.agency_id
         WHERE r.id = ?`,
        [rideId]
    );

    if (rides.length === 0) {
        throw { status: 404, message: 'Ride not found' };
    }

    const ride = rides[0];

    if (user.role === 'agency') {
        if (Number(user.profileId) !== Number(ride.agency_id)) {
            throw { status: 403, message: 'This ride belongs to another agency' };
        }
    } else {
        const [assignment] = await db.query(
            `SELECT 1 FROM ride_assignments
             WHERE ride_id = ? AND driver_id = ? LIMIT 1`,
            [rideId, user.profileId]
        );
        if (assignment.length === 0) {
            throw { status: 403, message: 'Only assigned drivers can message on this ride' };
        }
    }

    return ride;
};

// Work out who the other person is.
const resolveCounterpart = async (user, ride, counterpartUserId) => {
    if (user.role === 'agency') {
        if (!counterpartUserId) {
            throw { status: 400, message: 'counterpart_user_id is required for an agency' };
        }

        const [drivers] = await db.query(
            `SELECT DISTINCT d.user_id, d.full_name AS name, d.id AS driver_id
             FROM ride_assignments ra
             JOIN drivers d ON d.id = ra.driver_id
             WHERE ra.ride_id = ? AND d.user_id = ?`,
            [ride.id, counterpartUserId]
        );

        if (drivers.length === 0) {
            throw { status: 403, message: 'That driver is not assigned to this ride' };
        }

        return drivers[0];
    }

    // Driver: the counterpart is always the agency that owns the ride.
    if (
        counterpartUserId &&
        Number(counterpartUserId) !== Number(ride.agency_user_id)
    ) {
        throw { status: 403, message: 'You can only message the agency for this ride' };
    }

    return {
        user_id: ride.agency_user_id,
        name: ride.agency_name,
        driver_id: null
    };
};

// ─── THREADS ────────────────────────────────────────────────
const listThreads = async (user) => {
    if (user.role === 'agency') {
        const [rows] = await db.query(
            `SELECT
                r.id AS ride_id,
                r.pickup_location,
                r.destination,
                r.pickup_date,
                r.pickup_time,
                r.status AS ride_status,
                d.user_id AS counterpart_user_id,
                d.full_name AS counterpart_name,
                (SELECT m.content FROM messages m
                  WHERE m.ride_id = r.id
                    AND ((m.sender_id = ? AND m.receiver_id = d.user_id)
                      OR (m.sender_id = d.user_id AND m.receiver_id = ?))
                  ORDER BY m.sent_at DESC, m.id DESC LIMIT 1) AS last_message,
                (SELECT MAX(m.sent_at) FROM messages m
                  WHERE m.ride_id = r.id
                    AND ((m.sender_id = ? AND m.receiver_id = d.user_id)
                      OR (m.sender_id = d.user_id AND m.receiver_id = ?))) AS last_message_at,
                (SELECT COUNT(*) FROM messages m
                  WHERE m.ride_id = r.id
                    AND m.sender_id = d.user_id
                    AND m.receiver_id = ?
                    AND m.is_read = FALSE) AS unread_count
             FROM ride_assignments ra
             JOIN rides r ON r.id = ra.ride_id
             JOIN drivers d ON d.id = ra.driver_id
             WHERE r.agency_id = ?
             GROUP BY r.id, d.id
             ORDER BY last_message_at DESC, r.created_at DESC`,
            [
                user.id,
                user.id,
                user.id,
                user.id,
                user.id,
                user.profileId
            ]
        );
        return rows;
    }

    const [rows] = await db.query(
        `SELECT
            r.id AS ride_id,
            r.pickup_location,
            r.destination,
            r.pickup_date,
            r.pickup_time,
            r.status AS ride_status,
            a.user_id AS counterpart_user_id,
            a.company_name AS counterpart_name,
            (SELECT m.content FROM messages m
              WHERE m.ride_id = r.id
                AND ((m.sender_id = ? AND m.receiver_id = a.user_id)
                  OR (m.sender_id = a.user_id AND m.receiver_id = ?))
              ORDER BY m.sent_at DESC, m.id DESC LIMIT 1) AS last_message,
            (SELECT MAX(m.sent_at) FROM messages m
              WHERE m.ride_id = r.id
                AND ((m.sender_id = ? AND m.receiver_id = a.user_id)
                  OR (m.sender_id = a.user_id AND m.receiver_id = ?))) AS last_message_at,
            (SELECT COUNT(*) FROM messages m
              WHERE m.ride_id = r.id
                AND m.sender_id = a.user_id
                AND m.receiver_id = ?
                AND m.is_read = FALSE) AS unread_count
         FROM ride_assignments ra
         JOIN rides r ON r.id = ra.ride_id
         JOIN agencies a ON a.id = r.agency_id
         WHERE ra.driver_id = ?
         GROUP BY r.id, a.id
         ORDER BY last_message_at DESC, r.created_at DESC`,
        [
            user.id,
            user.id,
            user.id,
            user.id,
            user.id,
            user.profileId
        ]
    );
    return rows;
};

// ─── CONVERSATION ───────────────────────────────────────────
const getConversation = async (user, rideId, counterpartUserId) => {
    const ride = await assertRideParticipant(user, rideId);
    const counterpart = await resolveCounterpart(user, ride, counterpartUserId);

    const [messages] = await db.query(
        `SELECT m.id, m.ride_id, m.sender_id, m.receiver_id, m.content,
                m.is_read, m.sent_at
         FROM messages m
         WHERE m.ride_id = ?
           AND (
                (m.sender_id = ? AND m.receiver_id = ?)
             OR (m.sender_id = ? AND m.receiver_id = ?)
           )
         ORDER BY m.sent_at ASC, m.id ASC`,
        [rideId, user.id, counterpart.user_id, counterpart.user_id, user.id]
    );

    // Opening a conversation marks incoming messages as read.
    await db.query(
        `UPDATE messages SET is_read = TRUE
         WHERE ride_id = ? AND receiver_id = ? AND sender_id = ? AND is_read = FALSE`,
        [rideId, user.id, counterpart.user_id]
    );

    return {
        ride: {
            id: ride.id,
            pickup_location: ride.pickup_location,
            destination: ride.destination,
            pickup_date: ride.pickup_date,
            pickup_time: ride.pickup_time,
            status: ride.status
        },
        counterpart: {
            user_id: counterpart.user_id,
            name: counterpart.name
        },
        messages
    };
};

// ─── SEND ───────────────────────────────────────────────────
const sendMessage = async (user, rideId, content, counterpartUserId) => {
    const text = String(content || '').trim();
    if (!text) {
        throw { status: 400, message: 'Message cannot be empty' };
    }
    if (text.length > 2000) {
        throw { status: 400, message: 'Message must be 2000 characters or fewer' };
    }

    const ride = await assertRideParticipant(user, rideId);
    const counterpart = await resolveCounterpart(user, ride, counterpartUserId);

    const [result] = await db.query(
        `INSERT INTO messages (ride_id, sender_id, receiver_id, content)
         VALUES (?, ?, ?, ?)`,
        [rideId, user.id, counterpart.user_id, text]
    );

    await notifyUser(counterpart.user_id, {
        rideId,
        type: 'message',
        title: 'New message',
        message: text.length > 120 ? `${text.slice(0, 117)}…` : text
    });

    const [rows] = await db.query(
        `SELECT id, ride_id, sender_id, receiver_id, content, is_read, sent_at
         FROM messages WHERE id = ?`,
        [result.insertId]
    );

    // Live delivery. The REST response still carries the saved row, so a
    // missed socket event only costs one polling interval.
    const event = {
        rideId: Number(rideId),
        message: rows[0],
        counterpartUserId: Number(counterpart.user_id)
    };
    realtime.sendToUser(counterpart.user_id, 'message', event);
    realtime.sendToUser(user.id, 'message', { ...event, fromSelf: true });

    return {
        message: rows[0],
        counterpart: {
            user_id: counterpart.user_id,
            name: counterpart.name
        }
    };
};

const getUnreadCount = async (userId) => {
    const [rows] = await db.query(
        `SELECT COUNT(*) AS unread FROM messages WHERE receiver_id = ? AND is_read = FALSE`,
        [userId]
    );
    return Number(rows[0].unread || 0);
};

module.exports = {
    listThreads,
    getConversation,
    sendMessage,
    getUnreadCount
};
