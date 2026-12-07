// services/auth.service.js
// The BUSINESS LOGIC layer — handles password hashing, user creation, token generation.
// This file talks to the database. Controllers call these functions.

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const db = require('../config/db');
const { normalizeIndianPhone } = require('../utils/phone');

const googleClient = new OAuth2Client();

// A single Web client is enough for most deployments. A comma-separated list
// lets development and production use separate clients while one backend
// verifies both audiences.
const googleClientIds = () => (process.env.GOOGLE_CLIENT_ID || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);

// ─── REGISTER A NEW DRIVER ─────────────────────────────────
// Creates a user record (for login) AND a driver profile (for TripLink features).
// Uses a database TRANSACTION so both inserts succeed or both fail.

const registerDriver = async (userData) => {
    const { email, password, full_name, phone, date_of_birth } = userData;

    const phoneCheck = normalizeIndianPhone(phone);
    if (!phoneCheck.valid) {
        throw { status: 400, message: phoneCheck.message };
    }

    // Step 1: Check if email already exists
    const [existingUsers] = await db.query(
        'SELECT id FROM users WHERE email = ?',
        [email]
    );

    if (existingUsers.length > 0) {
        throw { status: 400, message: 'Email already registered' };
    }

    // Step 2: Hash the password
    // genSalt(10) → 10 rounds of hashing (good balance of security vs speed)
    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password, salt);

    // Step 3: Use a TRANSACTION — both inserts must succeed or both fail
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        // Insert into users table (for authentication)
        const [userResult] = await connection.query(
            'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
            [email, password_hash, 'driver']
        );
        const userId = userResult.insertId;

        // Insert into drivers table (for profile — linked by user_id)
        // Drivers become eligible only after an agency reviews their uploaded documents.
        await connection.query(
            `INSERT INTO drivers (user_id, full_name, phone, date_of_birth, license_number, is_verified)
             VALUES (?, ?, ?, ?, ?, FALSE)`,
            [userId, full_name, phoneCheck.phone, date_of_birth || null, null]
        );

        await connection.commit();
        return { userId, email, role: 'driver' };

    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── REGISTER A NEW AGENCY ─────────────────────────────────
// Same pattern as driver registration but inserts into agencies table.

const registerAgency = async (userData) => {
    const { email, password, company_name, contact_person, phone, address,
            business_registration_number } = userData;

    const phoneCheck = normalizeIndianPhone(phone);
    if (!phoneCheck.valid) {
        throw { status: 400, message: phoneCheck.message };
    }

    // Check if email already exists
    const [existingUsers] = await db.query(
        'SELECT id FROM users WHERE email = ?',
        [email]
    );

    if (existingUsers.length > 0) {
        throw { status: 400, message: 'Email already registered' };
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password, salt);

    // Transaction — insert user + agency
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const [userResult] = await connection.query(
            'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
            [email, password_hash, 'agency']
        );
        const userId = userResult.insertId;

        await connection.query(
            `INSERT INTO agencies (user_id, company_name, contact_person, phone,
             address, business_registration_number)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [userId, company_name, contact_person, phoneCheck.phone,
             address || null, business_registration_number || null]
        );

        await connection.commit();
        return { userId, email, role: 'agency' };

    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── LOGIN ──────────────────────────────────────────────────
// Verifies email + password, then returns a JWT token.
// One login endpoint for BOTH roles — the token contains the role.

const login = async (email, password) => {
    // Step 1: Find user by email
    const [users] = await db.query(
        'SELECT * FROM users WHERE email = ? AND is_active = TRUE',
        [email]
    );

    if (users.length === 0) {
        // Same message for "email not found" and "wrong password" — security!
        throw { status: 401, message: 'Invalid email or password' };
    }

    const user = users[0];

    // Step 2: Compare provided password with stored hash
    if (user.auth_provider === 'google' || !user.password_hash) {
        throw { status: 401, message: 'Use Continue with Google for this account' };
    }

    const isPasswordValid = await bcrypt.compare(password, user.password_hash);

    if (!isPasswordValid) {
        throw { status: 401, message: 'Invalid email or password' };
    }

    // Step 3: Fetch the role-specific profile
    let profile = null;
    if (user.role === 'driver') {
        const [drivers] = await db.query(
            'SELECT id, full_name, is_verified FROM drivers WHERE user_id = ?',
            [user.id]
        );
        profile = drivers[0];
    } else if (user.role === 'agency') {
        const [agencies] = await db.query(
            'SELECT id, company_name FROM agencies WHERE user_id = ?',
            [user.id]
        );
        profile = agencies[0];
    }

    // Step 4: Generate JWT token
    // The token payload contains: user id, role, and profile id
    // profileId is the driver's id or agency's id (NOT the user id)
    const token = jwt.sign(
        {
            id: user.id,
            role: user.role,
            profileId: profile.id
        },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN }
    );

    return {
        token,
        user: {
            id: user.id,
            email: user.email,
            role: user.role,
            profile
        }
    };
};

const buildLoginResult = async (user) => {
    let profile;
    if (user.role === 'driver') {
        const [drivers] = await db.query('SELECT id, full_name, is_verified FROM drivers WHERE user_id = ?', [user.id]);
        profile = drivers[0];
    } else {
        const [agencies] = await db.query('SELECT id, company_name FROM agencies WHERE user_id = ?', [user.id]);
        profile = agencies[0];
    }
    const token = jwt.sign({ id: user.id, role: user.role, profileId: profile.id }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN });
    return { token, user: { id: user.id, email: user.email, role: user.role, profile } };
};

// Google Identity Services sends a signed OpenID Connect ID token.
// Verify its signature and audience server-side before trusting its identity claims.
const loginWithGoogle = async (credential, registrationData) => {
    const audiences = googleClientIds();
    if (!audiences.length) {
        throw { status: 503, message: 'Google sign-in is not configured on this server' };
    }
    let googleUser;
    try {
        const ticket = await googleClient.verifyIdToken({
            idToken: credential,
            audience: audiences
        });
        googleUser = ticket.getPayload();
    } catch {
        throw { status: 401, message: 'Google sign-in token is not valid for TripLink' };
    }
    if (!googleUser?.sub || !googleUser.email || !googleUser.email_verified) {
        throw { status: 401, message: 'Google account must have a verified email address' };
    }

    const [existing] = await db.query(
        'SELECT * FROM users WHERE google_subject = ? OR email = ?', [googleUser.sub, googleUser.email]
    );
    if (existing.length) {
        const user = existing[0];
        // Remember the Google subject the first time an existing email account
        // signs in with Google, so later logins do not rely on the email match.
        // Never overwrite a subject that is already linked.
        if (!user.google_subject) {
            await db.query('UPDATE users SET google_subject = ? WHERE id = ?', [googleUser.sub, user.id]);
        }
        return buildLoginResult(user);
    }

    const { role, company_name, contact_person, phone, full_name } = registrationData || {};
    // The Google token was already verified above, so echoing its display name
    // and email back to the browser is safe. The client uses them to prefill
    // the registration form after a first-time Google sign-up.
    const needsRegistration = (message) => ({
        status: 400,
        code: 'REGISTRATION_REQUIRED',
        message,
        google: { email: googleUser.email, name: googleUser.name || '' }
    });
    if (!['agency', 'driver'].includes(role)) {
        throw needsRegistration('Choose whether you are a travel agency or cab driver');
    }
    if (role === 'agency' && (!company_name || !contact_person || !phone)) {
        throw needsRegistration('Agency name, contact person, and phone are required for first Google sign-in');
    }
    if (role === 'driver' && (!full_name || !phone)) {
        throw needsRegistration('Full name and phone are required for first Google sign-in');
    }

    const phoneCheck = normalizeIndianPhone(phone);
    if (!phoneCheck.valid) {
        throw needsRegistration(phoneCheck.message);
    }

    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [userResult] = await connection.query(
            `INSERT INTO users (email, password_hash, role, auth_provider, google_subject)
             VALUES (?, NULL, ?, 'google', ?)`, [googleUser.email, role, googleUser.sub]
        );
        const user = { id: userResult.insertId, email: googleUser.email, role };
        if (role === 'agency') {
            const [profile] = await connection.query(
                `INSERT INTO agencies (user_id, company_name, contact_person, phone) VALUES (?, ?, ?, ?)`,
                [user.id, company_name, contact_person, phoneCheck.phone]
            );
            user.profileId = profile.insertId;
        } else {
            const [profile] = await connection.query(
                `INSERT INTO drivers (user_id, full_name, phone, license_number, is_verified) VALUES (?, ?, ?, NULL, FALSE)`,
                [user.id, full_name, phoneCheck.phone]
            );
            user.profileId = profile.insertId;
        }
        await connection.commit();
        const token = jwt.sign({ id: user.id, role, profileId: user.profileId }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN });
        return { token, user: { id: user.id, email: user.email, role, profile: { id: user.profileId, [role === 'agency' ? 'company_name' : 'full_name']: role === 'agency' ? company_name : full_name, ...(role === 'driver' ? { is_verified: false } : {}) } } };
    } catch (error) {
        await connection.rollback();
        if (error.code === 'ER_DUP_ENTRY') throw { status: 400, message: 'This email is already registered. Sign in with its original method.' };
        throw error;
    } finally {
        connection.release();
    }
};

module.exports = {
    registerDriver,
    registerAgency,
    login,
    loginWithGoogle
};
