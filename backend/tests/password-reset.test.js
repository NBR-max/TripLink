// tests/password-reset.test.js
// Pure/short-circuit checks for the forgotten-password flow. The database and
// delivery paths are exercised against the live API; these assertions protect
// the validation and masking rules.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    maskEmail,
    maskPhone,
    requestReset,
    verifyResetCode,
    resetPassword
} = require('../services/password-reset.service');

test('password reset masks the destination shown in the UI', () => {
    assert.equal(maskEmail('agency1@triplink.demo'), 'a******@triplink.demo');
    assert.equal(maskPhone('+91 98765 43210'), '********3210');
    assert.equal(maskPhone('123'), '****');
});

test('password reset rejects an empty account identifier', async () => {
    await assert.rejects(() => requestReset(''), (error) => error.status === 404);
});

test('password reset requires a six-digit code', async () => {
    await assert.rejects(() => verifyResetCode('agency1@triplink.demo', 'abc'), (error) => error.status === 400);
    await assert.rejects(() => verifyResetCode('agency1@triplink.demo', '12345'), (error) => error.status === 400);
});

test('password reset enforces the minimum password length before touching the database', async () => {
    await assert.rejects(() => resetPassword('any-token', '12345'), (error) => error.status === 400);
});

test('password reset rejects a forged or expired reset token', async () => {
    await assert.rejects(
        () => resetPassword('not-a-valid-token', 'a-secure-password'),
        (error) => error.status === 400
    );
});
