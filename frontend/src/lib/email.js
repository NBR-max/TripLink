// lib/email.js
// Client-side twin of backend/utils/email.js. It gives instant feedback while
// typing (the same shape rules and the same "did you mean gmail.com?" check)
// so a typo is caught before the request is sent. The backend always re-checks.

const MAX_EMAIL_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;

const EMAIL_PATTERN = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;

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
  'yandex.com',
];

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

export const suggestDomain = (domain) => {
  const candidate = String(domain || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!candidate.includes('.')) return null;
  if (POPULAR_DOMAINS.includes(candidate)) return null;

  const candidateCompact = compact(candidate);
  let best = null;

  for (const known of POPULAR_DOMAINS) {
    const knownCompact = compact(known);
    if (knownCompact.length < 6) continue;
    if (candidate[0] !== known[0]) continue;
    if (Math.abs(candidateCompact.length - knownCompact.length) > 4) continue;

    const looksLikeExtraTld =
      candidateCompact === `${knownCompact}com` ||
      candidateCompact === `${knownCompact}net` ||
      candidateCompact === `${knownCompact}org` ||
      candidateCompact === `${knownCompact}in` ||
      candidateCompact === `${knownCompact}co` ||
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

// Returns { valid, email, message, suggestion }.
export const validateEmail = (value) => {
  const email = String(value || '').trim().toLowerCase();
  if (!email) return { valid: false, empty: true, email, message: 'Enter your email address' };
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
    return { valid: false, email, message: 'Enter a valid email address, for example agency@example.com' };
  }

  const suggestion = suggestDomain(domain);
  if (suggestion) {
    return {
      valid: false,
      email,
      suggestion: `${localPart}@${suggestion}`,
      message: `“${domain}” looks misspelled. Did you mean ${localPart}@${suggestion}?`,
    };
  }

  return { valid: true, email };
};

export const looksLikeEmail = (value) => String(value || '').includes('@');
