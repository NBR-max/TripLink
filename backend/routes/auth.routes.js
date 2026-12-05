// routes/auth.routes.js
// The ROUTER — maps URL paths to controller functions.
// This file only knows about URLs and which controller handles them.
// It does NOT contain any business logic.

const express = require('express');
const router = express.Router();
const authController = require('../controllers/auth.controller');
const { authenticate } = require('../middleware/auth.middleware');

// ─── PUBLIC ROUTES (no token needed) ────────────────────────
// Anyone can register or login — they don't have a token yet!

router.post('/register/driver', authController.registerDriver);
router.post('/register/agency', authController.registerAgency);
router.post('/login', authController.login);
router.post('/google', authController.googleLogin);
router.post('/password/forgot', authController.forgotPassword);
router.post('/password/verify', authController.verifyPasswordReset);
router.post('/password/reset', authController.resetPassword);

// ─── PROTECTED ROUTES (token required) ──────────────────────
// The 'authenticate' middleware runs first — if it fails, getMe never executes.

router.get('/me', authenticate, authController.getMe);

module.exports = router;
