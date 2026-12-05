// utils/email.js
// One place that decides whether an email address is acceptable.
//
// The checks are deliberately strict:
//   1. Shape — one @, a dot-separated domain, a 2–24 letter TLD, no leading
//      or trailing dots, no "..", no label that starts or ends with "-".
//   2. Spelling — a domain one keystroke away from a popular provider
//      ("gmailcom.com", "gmai.com", "gmail.con") is almost always a typo, so
//      it is rejected with the correct spelling suggested.
//   3. Deliverability — the domain must resolve to a mail exchanger (MX) or at
//      least an address record. Reserved test domains and the project's own
//      "@triplink.demo" accounts skip this step so the demo keeps working.
//
// Deployments with an unusual DNS setup still work: a resolver failure that is
// not "domain does not exist" is treated as unknown and does not block signup.

const dns = require('dns');

const MAX_EMAIL_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;

// RFC 5322-ish, but simpler: printable local part, at least one dot in the
// domain, alphabetic TLD.
const EMAIL_PATTERN = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;

// Popular mailbox providers. Only used to spot misspellings, never to block a
// genuinely different domain.
const POPULAR_DOMAINS = [
    'gmail.com',
    'googlemail.com',
    'yahoo.com',
    'yahoo.co.in',
    'yahoo.in',
    'ymail.com',
    'hotmail.com',
    'outlook.com',
    'live.com',
    'msn.com',
    'icloud.com',
    'protonmail.com',
    'proton.me',
    'rediffmail.com',
    'zoho.com',
    'aol.com',
    'gmx.com',
    'yandex.com'
];

// Domains that are reserved for documentation, tests, or the demo seed. They
// are never real mailboxes, so the DNS check is skipped for them.
const NO_DNS_CHECK_SUFFIXES = ['.demo', '.test', '.invalid', '.localhost', '.example'];

const clean = (value) => String(value == null ? '' : value).trim();

const normalizeEmail = (value) => clean(value).toLowerCase();

const levenshtein = (a, b) => {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i += 1) {
        const current = [i];
        for (let j = 1; j <= b.length; j += 1) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
        }
        previous = current;
    }
    return previous[b.length];
};

// True when swapping two adjacent characters turns one string into the other
// ("gmial" -> "gmail"). Levenshtein alone scores this as two edits.
const isAdjacentSwap = (a, b) => {
    if (a.length !== b.length || a === b) return false;
    let first = -1;
    let second = -1;
    for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) {
            if (first === -1) first = i;
            else if (second === -1) second = i;
            else return false;
        }
    }
    return second === first + 1 && a[first] === b[second] && a[second] === b[first];
};

const compact = (domain) => domain.replace(/[^a-z0-9]/g, '');

const isTestDomain = (domain) =>
    NO_DNS_CHECK_SUFFIXES.some((suffix) => domain === suffix.slice(1) || domain.endsWith(suffix));

// Returns the popular domain that `domain` is probably a typo of, or null.
const findDomainSuggestion = (domain) => {
    const candidate = normalizeEmail(domain).replace(/\.+$/, '');
    if (!candidate.includes('.')) return null;
    if (POPULAR_DOMAINS.includes(candidate)) return null;

    const candidateCompact = compact(candidate);
    let best = null;

    for (const known of POPULAR_DOMAINS) {
        const knownCompact = compact(known);
        // Very short names produce too many false positives; skip them.
        if (knownCompact.length < 6) continue;
        // A typo almost always keeps the first letter of the brand.
        if (candidate[0] !== known[0]) continue;
        // Compare only domains of a similar length.
        if (Math.abs(candidateCompact.length - knownCompact.length) > 4) continue;

        const looksLikeExtraTld =
            candidateCompact === `${knownCompact}com` ||
            candidateCompact === `${knownCompact}net` ||
            candidateCompact === `${knownCompact}org` ||
            candidateCompact === `${knownCompact}in` ||
            candidateCompact === `${knownCompact}co` ||
            // "gmail.com.com" and "gmail.com.in"
            candidate === `${known}.com` ||
            candidate === `${known}.in`;

        const nearMiss =
            levenshtein(candidate, known) <= 1 ||
            levenshtein(candidateCompact, knownCompact) <= 1 ||
            isAdjacentSwap(candidate, known) ||
            isAdjacentSwap(candidateCompact, knownCompact);

        if (!looksLikeExtraTld && !nearMiss) continue;

        const score = looksLikeExtraTld ? 0 : levenshtein(candidateCompact, knownCompact);
        if (!best || score < best.score) best = { domain: known, score };
    }

    return best ? best.domain : null;
};

// Synchronous half: returns { valid, email, message, suggestion }.
const validateEmailFormat = (value) => {
    const email = normalizeEmail(value);
    if (!email) {
        return { valid: false, email, message: 'Enter your email address' };
    }
    if (email.length > MAX_EMAIL_LENGTH) {
        return { valid: false, email, message: 'That email address is too long' };
    }
    if ((email.match(/@/g) || []).length !== 1) {
        return { valid: false, email, message: 'An email address must contain exactly one @ symbol' };
    }

    const [localPart, domain] = email.split('@');
    if (localPart.length > MAX_LOCAL_LENGTH) {
        return { valid: false, email, message: 'The part before @ is too long' };
    }
    if (!EMAIL_PATTERN.test(email)) {
        return {
            valid: false,
            email,
            message: 'Enter a valid email address, for example agency@example.com'
        };
    }

    const suggestion = findDomainSuggestion(domain);
    if (suggestion) {
        return {
            valid: false,
            email,
            suggestion: `${localPart}@${suggestion}`,
            message: `“${domain}” looks misspelled. Did you mean ${localPart}@${suggestion}?`
        };
    }

    return { valid: true, email };
};

const dnsCache = new Map();
const DNS_CACHE_TTL_MS = 60 * 60 * 1000;
const DNS_TIMEOUT_MS = 3000;

const withTimeout = (promise) =>
    Promise.race([
        promise,
        new Promise((resolve) => {
            const timer = setTimeout(() => resolve({ ok: true, unknown: true }), DNS_TIMEOUT_MS);
            if (typeof timer.unref === 'function') timer.unref();
        })
    ]);

// fail-open: an unreachable resolver must not stop a real user signing up.
const lookupDomain = async (domain) => {
    const cached = dnsCache.get(domain);
    if (cached && cached.expiresAt > Date.now()) return cached.result;

    const resolve = async () => {
        try {
            const records = await dns.promises.resolveMx(domain);
            // A null MX record (exchange "." or "") means "this domain does not
            // accept mail", as used by example.com.
            const usable = records.filter((record) => record.exchange && record.exchange !== '.');
            if (usable.length) return { ok: true };
        } catch (error) {
            if (!['ENOTFOUND', 'ENODATA', 'ESERVFAIL', 'ENOTIMP'].includes(error.code)) {
                return { ok: true, unknown: true };
            }
        }

        try {
            const addresses = await dns.promises.resolve4(domain);
            if (addresses.length) return { ok: true };
        } catch (error) {
            if (['ENOTFOUND', 'ENODATA'].includes(error.code)) return { ok: false };
            return { ok: true, unknown: true };
        }

        return { ok: false };
    };

    const result = await withTimeout(resolve());
    dnsCache.set(domain, { result, expiresAt: Date.now() + DNS_CACHE_TTL_MS });
    return result;
};

// Full check used before creating an account.
const validateEmailAddress = async (value) => {
    const format = validateEmailFormat(value);
    if (!format.valid) return format;

    const domain = format.email.split('@')[1];
    if (isTestDomain(domain)) return format;

    const lookup = await lookupDomain(domain);
    if (lookup.ok) return format;

    return {
        valid: false,
        email: format.email,
        message: `The domain “${domain}” does not exist or cannot receive email. Check the address and try again.`
    };
};

module.exports = {
    validateEmailFormat,
    validateEmailAddress,
    findDomainSuggestion,
    normalizeEmail
};
