// tests/email-validation.test.js
// Email shape, typo detection, and the demo-domain bypass. The network lookup
// is only exercised through "@triplink.demo", which is explicitly skipped, so
// these tests stay offline.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    validateEmailFormat,
    validateEmailAddress,
    findDomainSuggestion,
    normalizeEmail
} = require('../utils/email');

test('email: a normal address is accepted and lower-cased', () => {
    const result = validateEmailFormat('  Agency.One@Gmail.COM  ');
    assert.equal(result.valid, true);
    assert.equal(result.email, 'agency.one@gmail.com');
    assert.equal(normalizeEmail(' A@B.COM '), 'a@b.com');
});

test('email: shape mistakes are rejected', () => {
    for (const value of [
        '',
        'sha1@gmail',
        'sha1@gmail.c',
        'sha1@.com',
        'sha1@@gmail.com',
        'sha1@gmail..com',
        'sha1@-gmail.com',
        'sha1@gmail-.com',
        '.sha1@gmail.com',
        'sha1..k@gmail.com',
        'sha1@gmail.com.'
    ]) {
        assert.equal(validateEmailFormat(value).valid, false, `${value} should be rejected`);
    }
});

test('email: misspelled provider domains are rejected with the right suggestion', () => {
    const cases = {
        'sha1@gmailcom.com': 'sha1@gmail.com',
        'sha1@gmai.com': 'sha1@gmail.com',
        'sha1@gmial.com': 'sha1@gmail.com',
        'sha1@gmail.con': 'sha1@gmail.com',
        'sha1@gmail.co': 'sha1@gmail.com',
        'sha1@gmail.com.com': 'sha1@gmail.com',
        'sha1@yahoo.con': 'sha1@yahoo.com',
        'sha1@zohoo.com': 'sha1@zoho.com'
    };
    for (const [input, expected] of Object.entries(cases)) {
        const result = validateEmailFormat(input);
        assert.equal(result.valid, false, `${input} should be rejected`);
        assert.equal(result.suggestion, expected, `${input} suggestion`);
        assert.match(result.message, /looks misspelled/);
    }
});

test('email: real provider and company domains are not mistaken for typos', () => {
    for (const value of [
        'sha1@gmail.com',
        'someone@yahoo.co.in',
        'someone@proton.me',
        'someone@company.in',
        'someone@pe.com',
        'someone@asn.com',
        'someone@email.com',
        'someone@my-company.co.in',
        'someone@triplink.demo'
    ]) {
        assert.equal(validateEmailFormat(value).valid, true, `${value} should be accepted`);
    }
});

test('email: findDomainSuggestion only answers for lookalike domains', () => {
    assert.equal(findDomainSuggestion('gmailcom.com'), 'gmail.com');
    assert.equal(findDomainSuggestion('gmail.com'), null);
    assert.equal(findDomainSuggestion('triplink.demo'), null);
});

test('email: the demo domain skips the DNS lookup and stays usable offline', async () => {
    const result = await validateEmailAddress('agency1@triplink.demo');
    assert.equal(result.valid, true);
});
