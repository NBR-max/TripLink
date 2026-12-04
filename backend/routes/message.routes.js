// routes/message.routes.js
const express = require('express');
const router = express.Router();
const controller = require('../controllers/message.controller');
const { authenticate } = require('../middleware/auth.middleware');

router.use(authenticate);

router.get('/threads', controller.listThreads);
router.get('/unread-count', controller.unreadCount);
router.get('/ride/:rideId', controller.getConversation);
router.post('/ride/:rideId', controller.sendMessage);

module.exports = router;
