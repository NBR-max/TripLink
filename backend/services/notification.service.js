// services/notification.service.js
// In-app notification bell. Notifications are a convenience layer only:
// ride eligibility is always computed live, never from these rows.

const db = require('../config/db');

const listNotifications = async (userId, { unreadOnly = false, limit = 50 } = {}) => {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const params = [userId];
    let sql = `
        SELECT n.id, n.ride_id, n.type, n.title, n.message, n.is_read, n.created_at,
               r.pickup_location, r.destination, r.pickup_date, r.pickup_time, r.status AS ride_status
        FROM notifications n
        LEFT JOIN rides r ON r.id = n.ride_id
        WHERE n.user_id = ?`;

    if (unreadOnly) sql += ` AND n.is_read = FALSE`;
    sql += ` ORDER BY n.created_at DESC, n.id DESC LIMIT ${safeLimit}`;

    const [rows] = await db.query(sql, params);
    return rows;
};

const getUnreadCount = async (userId) => {
    const [rows] = await db.query(
        `SELECT COUNT(*) AS unread FROM notifications WHERE user_id = ? AND is_read = FALSE`,
        [userId]
    );
    return Number(rows[0].unread || 0);
};

const markRead = async (userId, notificationId) => {
    const [result] = await db.query(
        `UPDATE notifications SET is_read = TRUE WHERE id = ? AND user_id = ?`,
        [notificationId, userId]
    );
    if (result.affectedRows === 0) {
        throw { status: 404, message: 'Notification not found' };
    }
    return { notificationId: Number(notificationId), isRead: true };
};

const markAllRead = async (userId) => {
    const [result] = await db.query(
        `UPDATE notifications SET is_read = TRUE WHERE user_id = ? AND is_read = FALSE`,
        [userId]
    );
    return { updated: result.affectedRows };
};

module.exports = { listNotifications, getUnreadCount, markRead, markAllRead };
