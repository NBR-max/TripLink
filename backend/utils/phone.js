// utils/phone.js
// One place that decides what counts as a usable mobile number.
// TripLink serves Indian agencies and drivers, so a number is exactly ten
// digits and starts with 6, 7, 8 or 9. A "+91" country code, a leading "0",
// spaces, dashes, dots and brackets are accepted while typing and removed
// before the number is stored.

const ALLOWED_INPUT = /^[+\d\s().-]+$/;

const normalizeIndianPhone = (value) => {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) {
        return { valid: false, phone: '', message: 'Enter your 10-digit mobile number' };
    }
    if (!ALLOWED_INPUT.test(raw)) {
        return {
            valid: false,
            phone: '',
            message: 'A phone number can contain only digits, spaces, +, -, dots or brackets'
        };
    }

    let digits = raw.replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) {
        digits = digits.slice(2);
    } else if (digits.length === 11 && digits.startsWith('0')) {
        digits = digits.slice(1);
    }

    if (digits.length !== 10) {
        return {
            valid: false,
            phone: digits,
            message: 'Enter a 10-digit mobile number, for example 9876543210'
        };
    }
    if (!/^[6-9]/.test(digits)) {
        return {
            valid: false,
            phone: digits,
            message: 'An Indian mobile number must start with 6, 7, 8 or 9'
        };
    }

    return { valid: true, phone: digits };
};

module.exports = { normalizeIndianPhone };
