// controllers/notification.controller.js
const notificationService = require('../services/notification.service');

const list = async (req, res) => {
    try {
        const data = await notificationService.listNotifications(req.user.id, {
            unreadOnly: req.query.unread === 'true',
            limit: req.query.limit
        });
        res.json({ success: true, data });
    } catch (error) {
        console.error('listNotifications error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const unreadCount = async (req, res) => {
    try {
        const unread = await notificationService.getUnreadCount(req.user.id);
        res.json({ success: true, data: { unread } });
    } catch (error) {
        console.error('notificationUnreadCount error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const markRead = async (req, res) => {
    try {
        const data = await notificationService.markRead(req.user.id, req.params.id);
        res.json({ success: true, data });
    } catch (error) {
        res.status(error.status || 500).json({
            success: false,
            message: error.message || 'Internal server error'
        });
    }
};

const markAllRead = async (req, res) => {
    try {
        const data = await notificationService.markAllRead(req.user.id);
        res.json({ success: true, data });
    } catch (error) {
        console.error('markAllRead error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

module.exports = { list, unreadCount, markRead, markAllRead };
