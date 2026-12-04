// middleware/auth.middleware.js
// The SECURITY GUARD — checks JWT tokens and user roles.
// Sits between the route and the controller.
// If the token is invalid, the request is blocked here.

const jwt = require('jsonwebtoken');
const db = require('../config/db');

// The token carries the driver/agency profile id so most requests need no
// extra lookup. That id goes stale when the demo database is re-seeded: the
// browser keeps the old token while the profile rows get new ids. Writing with
// a stale id then fails the foreign key (for example when an agency approves a
// driver). Resolve the id from the user id on each request so an old session
// keeps working after a re-seed.
const resolveProfileId = async (userId, role) => {
    const table = role === 'agency' ? 'agencies' : 'drivers';
    const [rows] = await db.query(
        `SELECT id FROM ${table} WHERE user_id = ? LIMIT 1`,
        [userId]
    );
    return rows.length ? rows[0].id : null;
};

// ─── VERIFY JWT TOKEN ───────────────────────────────────────
// Checks the Authorization header for a valid Bearer token.
// If valid → attaches user info to req.user and calls next().
// If invalid → sends 401 Unauthorized response.

const authenticate = async (req, res, next) => {
    // Step 1: Get the token from the Authorization header
    // Expected format: "Bearer eyJhbGciOiJI..."
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
            success: false,
            message: 'Access denied. No token provided.'
        });
    }

    // Step 2: Extract the token (remove "Bearer " prefix)
    const token = authHeader.split(' ')[1];

    // Step 3: Verify the token using our secret key
    // If the token was tampered with or expired, this throws an error
    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: 'Invalid or expired token'
        });
    }

    // Step 4: Resolve the current profile id. Prefer the database so a token
    // issued before a re-seed cannot write against a deleted profile id.
    try {
        const profileId = await resolveProfileId(decoded.id, decoded.role);

        if (!profileId) {
            return res.status(401).json({
                success: false,
                message: 'Your session is no longer valid. Please sign in again.'
            });
        }

        req.user = {
            id: decoded.id,           // User ID from users table
            role: decoded.role,       // 'driver' or 'agency'
            profileId                 // Driver ID or Agency ID, current
        };

        // Step 5: Pass control to the next middleware or route handler
        next();
    } catch (error) {
        console.error('Auth profile lookup failed:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Could not verify your profile. Please try again.'
        });
    }
};

// ─── ROLE-BASED ACCESS CONTROL ──────────────────────────────
// Creates a middleware that only allows specific roles through.
//
// Usage:
//   authorize('agency')           → only agencies can access
//   authorize('driver', 'agency') → both roles can access
//
// Must be used AFTER authenticate (because it reads req.user)

const authorize = (...allowedRoles) => {
    return (req, res, next) => {
        if (!req.user || !allowedRoles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: 'Access denied. Insufficient permissions.'
            });
        }
        next();
    };
};

module.exports = {
    authenticate,
    authorize
};
