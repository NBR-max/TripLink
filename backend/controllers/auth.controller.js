// controllers/auth.controller.js
// The CONTROLLER layer — handles HTTP request/response.
// Reads data from req.body, calls the service, sends back a formatted response.
// Does NOT contain business logic or database queries.

const authService = require('../services/auth.service');
const passwordResetService = require('../services/password-reset.service');
const { validateEmailAddress, normalizeEmail } = require('../utils/email');
const db = require('../config/db');

// ─── REGISTER DRIVER ────────────────────────────────────────
const registerDriver = async (req, res) => {
    try {
        const { password, full_name, phone } = req.body;
        const email = normalizeEmail(req.body.email);

        // Validate required fields
        if (!email || !password || !full_name || !phone) {
            return res.status(400).json({
                success: false,
                message: 'Missing required fields: email, password, full_name, phone'
            });
        }

        // Password strength check
        if (password.length < 6) {
            return res.status(400).json({
                success: false,
                message: 'Password must be at least 6 characters'
            });
        }

        // Reject misspelled or non-existent email domains before creating a user.
        const emailCheck = await validateEmailAddress(email);
        if (!emailCheck.valid) {
            return res.status(400).json({
                success: false,
                message: emailCheck.message,
                ...(emailCheck.suggestion ? { suggestion: emailCheck.suggestion } : {})
            });
        }

        // Call the service
        const result = await authService.registerDriver({ ...req.body, email: emailCheck.email });

        // 201 = "Created" — a new resource was successfully created
        res.status(201).json({
            success: true,
            message: 'Driver registered successfully',
            data: result
        });

    } catch (error) {
        // Known errors (thrown by service with a status code)
        if (error.status) {
            return res.status(error.status).json({
                success: false,
                message: error.message
            });
        }
        // Unexpected errors
        console.error('Register driver error:', error);
        res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

// ─── REGISTER AGENCY ────────────────────────────────────────
const registerAgency = async (req, res) => {
    try {
        const { password, company_name, contact_person, phone } = req.body;
        const email = normalizeEmail(req.body.email);

        if (!email || !password || !company_name || !contact_person || !phone) {
            return res.status(400).json({
                success: false,
                message: 'Missing required fields: email, password, company_name, contact_person, phone'
            });
        }

        if (password.length < 6) {
            return res.status(400).json({
                success: false,
                message: 'Password must be at least 6 characters'
            });
        }

        const emailCheck = await validateEmailAddress(email);
        if (!emailCheck.valid) {
            return res.status(400).json({
                success: false,
                message: emailCheck.message,
                ...(emailCheck.suggestion ? { suggestion: emailCheck.suggestion } : {})
            });
        }

        const result = await authService.registerAgency({ ...req.body, email: emailCheck.email });

        res.status(201).json({
            success: true,
            message: 'Agency registered successfully',
            data: result
        });

    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({
                success: false,
                message: error.message
            });
        }
        console.error('Register agency error:', error);
        res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

// ─── LOGIN (both drivers and agencies) ──────────────────────
const login = async (req, res) => {
    try {
        const email = normalizeEmail(req.body.email);
        const { password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: 'Email and password are required'
            });
        }

        const result = await authService.login(email, password);

        res.status(200).json({
            success: true,
            message: 'Login successful',
            data: result
        });

    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({
                success: false,
                message: error.message
            });
        }
        console.error('Login error:', error);
        res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

const googleLogin = async (req, res) => {
    try {
        if (!req.body.credential) return res.status(400).json({ success: false, message: 'Google credential is required' });
        const result = await authService.loginWithGoogle(req.body.credential, req.body.registration);
        res.json({ success: true, message: 'Google sign-in successful', data: result });
    } catch (error) {
        res.status(error.status || 500).json({
            success: false,
            message: error.message || 'Google sign-in failed',
            ...(error.code ? { code: error.code } : {}),
            ...(error.google ? { google: error.google } : {})
        });
    }
};

// ─── GET CURRENT USER PROFILE ───────────────────────────────
// Protected route — requires a valid JWT token.
// req.user is set by the auth middleware.
const getMe = async (req, res) => {
    try {
        const userId = req.user.id;
        const role = req.user.role;

        let profile;
        if (role === 'driver') {
            const [rows] = await db.query(
                `SELECT d.*, u.email
                 FROM drivers d
                 JOIN users u ON d.user_id = u.id
                 WHERE d.user_id = ?`,
                [userId]
            );
            profile = rows[0];
        } else {
            const [rows] = await db.query(
                `SELECT a.*, u.email
                 FROM agencies a
                 JOIN users u ON a.user_id = u.id
                 WHERE a.user_id = ?`,
                [userId]
            );
            profile = rows[0];
        }

        if (!profile) {
            return res.status(404).json({
                success: false,
                message: 'Profile not found'
            });
        }

        res.json({
            success: true,
            data: { role, profile }
        });

    } catch (error) {
        console.error('Get profile error:', error);
        res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

// ─── FORGOT PASSWORD ────────────────────────────────────────
// Step 1: generate a one-time code for the account's email or phone.
const forgotPassword = async (req, res) => {
    try {
        const rawIdentifier = String(req.body.identifier || '').trim();
        const identifier = rawIdentifier.includes('@') ? normalizeEmail(rawIdentifier) : rawIdentifier;
        if (!identifier) {
            return res.status(400).json({
                success: false,
                message: 'Enter the email address or phone number on your account'
            });
        }
        const result = await passwordResetService.requestReset(identifier);
        res.json({
            success: true,
            message: result.demo
                ? 'Demo verification code generated'
                : 'Verification code sent',
            data: result
        });
    } catch (error) {
        res.status(error.status || 500).json({
            success: false,
            message: error.message || 'Could not start the password reset'
        });
    }
};

// Step 2: exchange the code for a short-lived, single-use reset token.
const verifyPasswordReset = async (req, res) => {
    try {
        const { identifier, code } = req.body;
        if (!identifier || !code) {
            return res.status(400).json({
                success: false,
                message: 'Email/phone and verification code are required'
            });
        }
        const result = await passwordResetService.verifyResetCode(identifier, code);
        res.json({
            success: true,
            message: 'Code verified. Choose a new password.',
            data: result
        });
    } catch (error) {
        res.status(error.status || 500).json({
            success: false,
            message: error.message || 'Could not verify the code'
        });
    }
};

// Step 3: set the new password using the verified reset token.
const resetPassword = async (req, res) => {
    try {
        const { reset_token, password } = req.body;
        if (!reset_token || !password) {
            return res.status(400).json({
                success: false,
                message: 'Reset token and new password are required'
            });
        }
        const result = await passwordResetService.resetPassword(reset_token, password);
        res.json({
            success: true,
            message: result.message,
            data: result
        });
    } catch (error) {
        res.status(error.status || 500).json({
            success: false,
            message: error.message || 'Could not update the password'
        });
    }
};

module.exports = {
    registerDriver,
    registerAgency,
    login,
    googleLogin,
    getMe,
    forgotPassword,
    verifyPasswordReset,
    resetPassword
};
