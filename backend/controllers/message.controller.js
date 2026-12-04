// controllers/message.controller.js
const messageService = require('../services/message.service');

const listThreads = async (req, res) => {
    try {
        const data = await messageService.listThreads(req.user);
        res.json({ success: true, data });
    } catch (error) {
        console.error('listThreads error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const unreadCount = async (req, res) => {
    try {
        const unread = await messageService.getUnreadCount(req.user.id);
        res.json({ success: true, data: { unread } });
    } catch (error) {
        console.error('messageUnreadCount error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const getConversation = async (req, res) => {
    try {
        const data = await messageService.getConversation(
            req.user,
            req.params.rideId,
            req.query.counterpart_user_id
        );
        res.json({ success: true, data });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('getConversation error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const sendMessage = async (req, res) => {
    try {
        const data = await messageService.sendMessage(
            req.user,
            req.params.rideId,
            req.body.content,
            req.body.counterpart_user_id
        );
        res.status(201).json({ success: true, data });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('sendMessage error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

module.exports = { listThreads, unreadCount, getConversation, sendMessage };
