// tests/phone-validation.test.js
// Indian mobile numbers must be exactly ten digits and start with 6-9.
// An optional +91 or leading 0 is accepted as input and removed.

const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizeIndianPhone } = require('../utils/phone');

test('phone: a plain 10-digit mobile number is accepted unchanged', () => {
    for (const value of ['9876543210', '6123456789', '7000000000', '8999999999']) {
        const result = normalizeIndianPhone(value);
        assert.equal(result.valid, true, `${value} should be valid`);
        assert.equal(result.phone, value);
    }
});

test('phone: +91, a leading 0, spaces and dashes are normalised away', () => {
    const cases = {
        '+91 98765 43210': '9876543210',
        '+919876543210': '9876543210',
        '09876543210': '9876543210',
        '98765-43210': '9876543210',
        '(98765) 43210': '9876543210'
    };
    for (const [input, expected] of Object.entries(cases)) {
        const result = normalizeIndianPhone(input);
        assert.equal(result.valid, true, `${input} should be valid`);
        assert.equal(result.phone, expected, `${input} normalised`);
    }
});

test('phone: more or fewer than ten digits is rejected', () => {
    for (const value of ['987654321', '98765432101', '8618532209123', '+91 98765 432101', '123456789012345']) {
        const result = normalizeIndianPhone(value);
        assert.equal(result.valid, false, `${value} should be rejected`);
        assert.match(result.message, /10-digit/);
    }
});

test('phone: numbers that do not start with 6-9 are rejected', () => {
    for (const value of ['5876543210', '1234567890', '0123456789']) {
        const result = normalizeIndianPhone(value);
        assert.equal(result.valid, false, `${value} should be rejected`);
        assert.match(result.message, /start with 6, 7, 8 or 9/);
    }
});

test('phone: letters and other characters are rejected', () => {
    const result = normalizeIndianPhone('98765abc210');
    assert.equal(result.valid, false);
    assert.match(result.message, /only digits/);
});

test('phone: an empty value asks for a number', () => {
    const result = normalizeIndianPhone('');
    assert.equal(result.valid, false);
    assert.match(result.message, /10-digit mobile number/);
});
