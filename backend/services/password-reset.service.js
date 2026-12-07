// services/password-reset.service.js
// Forgot-password flow: a short-lived one-time code proves the person can
// receive messages at the email or phone number on the account. The code is
// stored only as a bcrypt hash, expires after 10 minutes, and can be tried at
// most five times. A successful verification returns a short-lived JWT that
// may be exchanged once for a new password.
//
// Delivery:
//   - email: SMTP through nodemailer (SMTP_HOST, SMTP_PORT, SMTP_USER,
//     SMTP_PASS, SMTP_FROM).
//   - phone: Twilio REST (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN,
//     TWILIO_FROM_NUMBER).
//   - When neither channel is configured, the code is returned in the API
//     response and shown in the UI as a clearly labelled demo code. Set
//     PASSWORD_RESET_DEMO=false in production to disable that fallback.

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const db = require('../config/db');
const { findDomainSuggestion } = require('../utils/email');
const { normalizeIndianPhone } = require('../utils/phone');

const CODE_TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_SECONDS = 60;

const smtpConfigured = () => Boolean(process.env.SMTP_HOST && (process.env.SMTP_FROM || process.env.SMTP_USER));
const smsConfigured = () =>
    Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER);

let transporter;
const getTransporter = () => {
    if (!smtpConfigured()) return null;
    if (!transporter) {
        transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: Number(process.env.SMTP_PORT || 587),
            secure: process.env.SMTP_SECURE === 'true',
            auth: process.env.SMTP_USER
                ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
                : undefined
        });
    }
    return transporter;
};

const sendEmailCode = async (to, code) => {
    const mailer = getTransporter();
    await mailer.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to,
        subject: 'Your TripLink password reset code',
        text: `Your TripLink verification code is ${code}. It expires in ${CODE_TTL_MINUTES} minutes. If you did not ask to reset your password, ignore this message.`,
        html: `
            <p>Your TripLink verification code is:</p>
            <p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p>
            <p>It expires in ${CODE_TTL_MINUTES} minutes. If you did not ask to reset your password, ignore this message.</p>
        `
    });
};

const sendSmsCode = async (to, code) => {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
            To: to,
            From: process.env.TWILIO_FROM_NUMBER,
            Body: `Your TripLink verification code is ${code}. It expires in ${CODE_TTL_MINUTES} minutes.`
        })
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Twilio rejected the message (${response.status}): ${detail.slice(0, 200)}`);
    }
};

// Returns { demo: boolean }. A forced demo wins; an explicit false disables the
// fallback so a misconfigured production deployment fails closed.
const deliverCode = async (channel, destination, code) => {
    const forcedDemo = process.env.PASSWORD_RESET_DEMO === 'true';
    const demoDisabled = process.env.PASSWORD_RESET_DEMO === 'false';

    if (!forcedDemo) {
        if (channel === 'email' && smtpConfigured()) {
            await sendEmailCode(destination, code);
            return { demo: false };
        }
        if (channel === 'phone' && smsConfigured()) {
            await sendSmsCode(destination, code);
            return { demo: false };
        }
        if (demoDisabled) {
            throw { status: 503, message: 'Password reset delivery is not configured on this server' };
        }
    }
    return { demo: true };
};

const isEmail = (value) => value.includes('@');

const digitsOf = (value) => String(value || '').replace(/\D/g, '');

// Twilio expects E.164. Indian accounts are commonly stored as a bare 10-digit
// number, so add +91 when the country code is missing.
const toE164 = (phone) => {
    const digits = digitsOf(phone);
    if (digits.length === 10) return `+91${digits}`;
    if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
    if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
    return `+${digits}`;
};

const maskEmail = (email) => {
    const [name, domain] = String(email).split('@');
    if (!domain) return email;
    const visible = name.slice(0, 1);
    return `${visible}${'*'.repeat(Math.max(2, name.length - 1))}@${domain}`;
};

const maskPhone = (phone) => {
    const digits = digitsOf(phone);
    if (digits.length <= 4) return '****';
    return `${'*'.repeat(Math.max(3, digits.length - 4))}${digits.slice(-4)}`;
};

// Finds the account by email or by the phone on its agency/driver profile.
const findAccount = async (rawIdentifier) => {
    const identifier = String(rawIdentifier || '').trim();
    if (!identifier) return null;

    if (isEmail(identifier)) {
        const [rows] = await db.query(
            `SELECT u.id, u.email, u.role, u.auth_provider, u.password_hash,
                    COALESCE(a.phone, d.phone) AS phone
             FROM users u
             LEFT JOIN agencies a ON a.user_id = u.id
             LEFT JOIN drivers d ON d.user_id = u.id
             WHERE u.email = ? AND u.is_active = TRUE
             LIMIT 1`,
            [identifier.toLowerCase()]
        );
        if (!rows.length) return null;
        return { user: rows[0], channel: 'email', destination: rows[0].email };
    }

    const phoneCheck = normalizeIndianPhone(identifier);
    if (!phoneCheck.valid) {
        throw { status: 400, message: phoneCheck.message };
    }
    const [rows] = await db.query(
        `SELECT u.id, u.email, u.role, u.auth_provider, u.password_hash,
                COALESCE(a.phone, d.phone) AS phone
         FROM users u
         LEFT JOIN agencies a ON a.user_id = u.id
         LEFT JOIN drivers d ON d.user_id = u.id
         WHERE u.is_active = TRUE
           AND COALESCE(a.phone, d.phone) IS NOT NULL
           AND RIGHT(REGEXP_REPLACE(COALESCE(a.phone, d.phone), '[^0-9]', ''), 10) = ?`,
        [phoneCheck.phone]
    );
    if (!rows.length) return null;
    if (rows.length > 1) {
        throw {
            status: 409,
            message: 'This phone number is linked to more than one account. Use your email address instead.'
        };
    }
    return { user: rows[0], channel: 'phone', destination: toE164(rows[0].phone) };
};

const requestReset = async (identifier) => {
    const account = await findAccount(identifier);
    if (!account) {
        // A misspelled provider domain is a likely reason the account was not
        // found, so name the correct spelling instead of a generic "not found".
        const trimmed = String(identifier || '').trim();
        const domain = trimmed.includes('@') ? trimmed.split('@').pop().toLowerCase() : '';
        const suggestion = domain ? findDomainSuggestion(domain) : null;
        throw {
            status: 404,
            message: suggestion
                ? `No account was found with that email. Did you mean ${trimmed.split('@')[0]}@${suggestion}?`
                : 'No account was found with that email or phone number'
        };
    }
    if (account.user.auth_provider === 'google' || !account.user.password_hash) {
        throw { status: 400, message: 'This account uses Google sign-in. Choose Continue with Google instead.' };
    }

    const [recent] = await db.query(
        `SELECT id, (created_at > DATE_SUB(NOW(), INTERVAL ? SECOND)) AS too_soon
         FROM password_reset_codes
         WHERE user_id = ? AND consumed_at IS NULL
         ORDER BY id DESC LIMIT 1`,
        [RESEND_COOLDOWN_SECONDS, account.user.id]
    );
    if (recent.length && Number(recent[0].too_soon)) {
        throw { status: 429, message: 'Please wait a minute before requesting another code' };
    }

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const codeHash = await bcrypt.hash(code, 10);

    await db.query(
        `UPDATE password_reset_codes SET consumed_at = NOW()
         WHERE user_id = ? AND consumed_at IS NULL`,
        [account.user.id]
    );
    const [insert] = await db.query(
        `INSERT INTO password_reset_codes (user_id, channel, destination, code_hash, expires_at)
         VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
        [account.user.id, account.channel, account.destination, codeHash, CODE_TTL_MINUTES]
    );

    let delivery;
    try {
        delivery = await deliverCode(account.channel, account.destination, code);
    } catch (error) {
        await db.query('UPDATE password_reset_codes SET consumed_at = NOW() WHERE id = ?', [insert.insertId]);
        console.error('Password reset delivery failed:', error.message);
        throw { status: 502, message: 'The verification code could not be sent. Try again shortly.' };
    }

    const masked = account.channel === 'email'
        ? maskEmail(account.destination)
        : maskPhone(account.destination);

    return {
        channel: account.channel,
        destination: masked,
        expires_in_minutes: CODE_TTL_MINUTES,
        demo: delivery.demo,
        ...(delivery.demo ? { demo_code: code } : {})
    };
};

const verifyResetCode = async (identifier, rawCode) => {
    const code = String(rawCode || '').trim();
    if (!/^[0-9]{6}$/.test(code)) {
        throw { status: 400, message: 'Enter the 6-digit verification code' };
    }

    const account = await findAccount(identifier);
    if (!account) {
        throw { status: 404, message: 'No account was found with that email or phone number' };
    }

    const [rows] = await db.query(
        `SELECT id, code_hash, attempts, (expires_at > NOW()) AS is_valid
         FROM password_reset_codes
         WHERE user_id = ? AND channel = ? AND consumed_at IS NULL
         ORDER BY id DESC LIMIT 1`,
        [account.user.id, account.channel]
    );
    const row = rows[0];
    if (!row || !Number(row.is_valid)) {
        throw { status: 400, message: 'This code has expired. Request a new one.' };
    }
    if (Number(row.attempts) >= MAX_ATTEMPTS) {
        throw { status: 429, message: 'Too many incorrect attempts. Request a new code.' };
    }

    const matches = await bcrypt.compare(code, row.code_hash);
    if (!matches) {
        await db.query('UPDATE password_reset_codes SET attempts = attempts + 1 WHERE id = ?', [row.id]);
        throw { status: 400, message: 'That verification code is not correct' };
    }

    await db.query('UPDATE password_reset_codes SET verified_at = NOW() WHERE id = ?', [row.id]);
    const resetToken = jwt.sign(
        { id: account.user.id, resetId: row.id, purpose: 'password_reset' },
        process.env.JWT_SECRET,
        { expiresIn: `${CODE_TTL_MINUTES}m` }
    );

    return { reset_token: resetToken, expires_in_minutes: CODE_TTL_MINUTES };
};

const resetPassword = async (resetToken, password) => {
    if (typeof password !== 'string' || password.length < 6) {
        throw { status: 400, message: 'Password must be at least 6 characters' };
    }

    let payload;
    try {
        payload = jwt.verify(resetToken, process.env.JWT_SECRET);
    } catch {
        throw { status: 400, message: 'This reset link has expired. Start the reset again.' };
    }
    if (payload.purpose !== 'password_reset' || !payload.resetId) {
        throw { status: 400, message: 'This reset link is not valid. Start the reset again.' };
    }

    const [rows] = await db.query(
        `SELECT id, user_id
         FROM password_reset_codes
         WHERE id = ? AND user_id = ? AND consumed_at IS NULL
           AND verified_at IS NOT NULL
         LIMIT 1`,
        [payload.resetId, payload.id]
    );
    if (!rows.length) {
        throw { status: 400, message: 'This reset link has already been used. Start the reset again.' };
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        await connection.query(
            'UPDATE users SET password_hash = ? WHERE id = ?',
            [passwordHash, payload.id]
        );
        await connection.query(
            'UPDATE password_reset_codes SET consumed_at = NOW() WHERE user_id = ? AND consumed_at IS NULL',
            [payload.id]
        );
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }

    return { message: 'Password updated. You can now sign in.' };
};

module.exports = {
    requestReset,
    verifyResetCode,
    resetPassword,
    maskEmail,
    maskPhone
};
