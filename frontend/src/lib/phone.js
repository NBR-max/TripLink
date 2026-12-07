// lib/phone.js
// Client-side twin of backend/utils/phone.js. It keeps the field numeric and
// removes a "+91" or leading "0" while typing, then shows the same rules the
// backend enforces.

// Keeps digits only and accepts an optional +91 / leading 0 prefix. The value
// is not truncated while typing: an 11th digit stays visible so the person can
// see the "10-digit" message instead of the extra digit disappearing silently.
export const normalizePhoneInput = (value) => {
  let digits = String(value || '').replace(/\D/g, '').slice(0, 15);
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
};

// Returns { valid, phone, message }.
export const validatePhone = (value) => {
  const digits = normalizePhoneInput(value);
  if (!digits) {
    return { valid: false, phone: '', message: 'Enter your 10-digit mobile number' };
  }
  if (digits.length !== 10) {
    return { valid: false, phone: digits, message: 'Enter a 10-digit mobile number, for example 9876543210' };
  }
  if (!/^[6-9]/.test(digits)) {
    return { valid: false, phone: digits, message: 'An Indian mobile number must start with 6, 7, 8 or 9' };
  }
  return { valid: true, phone: digits };
};
