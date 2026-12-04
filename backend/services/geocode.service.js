// services/geocode.service.js
// Address -> coordinates for the live trip map.
//
// Why a fallback table?
//   The demo must work even when the machine has no internet or Nominatim
//   is rate-limiting. The fallback covers the Bengaluru locations used by
//   the seed data. Coordinates are cached in MySQL, so a ride is geocoded
//   at most once.

const db = require('../config/db');

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'TripLink-College-Project/1.0 (demo only)';
const REQUEST_TIMEOUT_MS = 3500;

// Approximate centres, good enough for a demo map.
//
// Order matters: demoLookup() returns the first substring that matches, so the
// more specific landmark must come before its parent area. For example
// "Bidadi, Wonderla" resolves to Wonderla, while a preference for "Bidadi Town"
// resolves to the town centre a few kilometres away. That is exactly the
// area-matching case the demo needs to show.
const DEMO_LOCATIONS = [
    ['bidadi town', 12.7950, 77.3800],
    ['wonderla', 12.8340, 77.4010],
    ['bidadi', 12.8000, 77.3860],
    ['ramohalli', 12.8830, 77.4380],
    ['kumbalagodu', 12.8990, 77.4610],
    ['kumbalagudu', 12.8990, 77.4610],
    ['kengeri', 12.9170, 77.4840],
    ['rajarajeshwari nagar', 12.9250, 77.5180],
    ['rr nagar', 12.9250, 77.5180],
    ['uttarahalli', 12.9050, 77.5450],
    ['vijayanagar', 12.9720, 77.5350],
    ['nagarbhavi', 12.9600, 77.5100],
    ['basavanagudi', 12.9420, 77.5740],
    ['jayanagar', 12.9250, 77.5938],
    ['jp nagar', 12.9070, 77.5850],
    ['bannerghatta', 12.8900, 77.5970],
    ['arekere', 12.8840, 77.6100],
    ['hulimavu', 12.8800, 77.6000],
    ['begur', 12.8730, 77.6250],
    ['bommanahalli', 12.9000, 77.6200],
    ['silk board', 12.9170, 77.6220],
    ['hsr layout', 12.9116, 77.6473],
    ['btm layout', 12.9166, 77.6101],
    ['koramangala', 12.9352, 77.6245],
    ['whitefield', 12.9698, 77.7500],
    ['mg road', 12.9756, 77.6068],
    ['hebbal', 13.0358, 77.5970],
    ['indiranagar', 12.9719, 77.6412],
    ['electronic city', 12.8452, 77.6602],
    ['hsr layout', 12.9116, 77.6473],
    ['marathahalli', 12.9591, 77.6974],
    ['jayanagar', 12.9250, 77.5938],
    ['btm layout', 12.9166, 77.6101],
    ['yeshwanthpur', 13.0285, 77.5540],
    ['banashankari', 12.9255, 77.5468],
    ['bellandur', 12.9304, 77.6784],
    ['sarjapur', 12.9010, 77.6870],
    ['rajajinagar', 12.9915, 77.5553],
    ['malleshwaram', 13.0031, 77.5643],
    ['domlur', 12.9609, 77.6387],
    ['ulsoor', 12.9816, 77.6200],
    ['airport', 13.1986, 77.7066],
    ['bengaluru', 12.9716, 77.5946],
    ['bangalore', 12.9716, 77.5946]
];

const cache = new Map();
let lastRequestAt = 0;

const normalise = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();

const demoLookup = (address) => {
    const text = normalise(address);
    for (const [needle, lat, lng] of DEMO_LOCATIONS) {
        if (text.includes(needle)) {
            return { lat, lng, source: 'demo-table' };
        }
    }
    return null;
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Nominatim asks for at most one request per second.
const throttle = async () => {
    const since = Date.now() - lastRequestAt;
    if (since < 1100) await wait(1100 - since);
    lastRequestAt = Date.now();
};

const geocodeAddress = async (address) => {
    const query = String(address || '').trim();
    if (!query) return null;

    if (cache.has(query)) return cache.get(query);

    const demo = demoLookup(query);
    if (demo) {
        cache.set(query, demo);
        return demo;
    }

    try {
        await throttle();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        const url = `${NOMINATIM_URL}?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`;
        const response = await fetch(url, {
            headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
            signal: controller.signal
        });
        clearTimeout(timer);

        if (!response.ok) return null;
        const rows = await response.json();
        if (!Array.isArray(rows) || rows.length === 0) return null;

        const result = {
            lat: Number(rows[0].lat),
            lng: Number(rows[0].lon),
            source: 'nominatim'
        };
        if (!Number.isFinite(result.lat) || !Number.isFinite(result.lng)) return null;

        cache.set(query, result);
        return result;
    } catch {
        // Offline, timeout, or rate limit: the map simply stays unavailable.
        return null;
    }
};

// Geocode a ride once and cache the result on the ride row.
const geocodeRide = async (rideId, { force = false } = {}) => {
    const [rows] = await db.query(
        `SELECT id, pickup_location, destination,
                pickup_lat, pickup_lng, destination_lat, destination_lng
         FROM rides WHERE id = ?`,
        [rideId]
    );
    if (rows.length === 0) {
        throw { status: 404, message: 'Ride not found' };
    }

    const ride = rows[0];
    const hasPickup = ride.pickup_lat !== null && ride.pickup_lng !== null;
    const hasDestination = ride.destination_lat !== null && ride.destination_lng !== null;

    if (!force && hasPickup && hasDestination) {
        return {
            pickup: { lat: Number(ride.pickup_lat), lng: Number(ride.pickup_lng) },
            destination: {
                lat: Number(ride.destination_lat),
                lng: Number(ride.destination_lng)
            },
            cached: true
        };
    }

    const [pickup, destination] = await Promise.all([
        hasPickup && !force
            ? { lat: Number(ride.pickup_lat), lng: Number(ride.pickup_lng) }
            : geocodeAddress(ride.pickup_location),
        hasDestination && !force
            ? { lat: Number(ride.destination_lat), lng: Number(ride.destination_lng) }
            : geocodeAddress(ride.destination)
    ]);

    if (pickup && destination) {
        await db.query(
            `UPDATE rides
             SET pickup_lat = ?, pickup_lng = ?,
                 destination_lat = ?, destination_lng = ?,
                 geocoded_at = NOW()
             WHERE id = ?`,
            [pickup.lat, pickup.lng, destination.lat, destination.lng, rideId]
        );
    }

    return {
        pickup: pickup ? { lat: pickup.lat, lng: pickup.lng } : null,
        destination: destination ? { lat: destination.lat, lng: destination.lng } : null,
        cached: false
    };
};

// Geocode one saved preference and cache the coordinates on its row.
// A preference may name only a pickup or only a destination, so a partial
// result is still useful.
const geocodePreference = async (preferenceId, { force = false } = {}) => {
    const [rows] = await db.query(
        `SELECT id, driver_id, preferred_pickup_location, preferred_pickup_lat,
                preferred_pickup_lng, preferred_destination,
                preferred_destination_lat, preferred_destination_lng
         FROM driver_preferences WHERE id = ?`,
        [preferenceId]
    );
    if (rows.length === 0) {
        throw { status: 404, message: 'Preference not found' };
    }

    const preference = rows[0];
    const hasPickup =
        preference.preferred_pickup_lat !== null && preference.preferred_pickup_lng !== null;
    const hasDestination =
        preference.preferred_destination_lat !== null &&
        preference.preferred_destination_lng !== null;

    const [pickup, destination] = await Promise.all([
        hasPickup && !force
            ? {
                  lat: Number(preference.preferred_pickup_lat),
                  lng: Number(preference.preferred_pickup_lng)
              }
            : geocodeAddress(preference.preferred_pickup_location),
        hasDestination && !force
            ? {
                  lat: Number(preference.preferred_destination_lat),
                  lng: Number(preference.preferred_destination_lng)
              }
            : geocodeAddress(preference.preferred_destination)
    ]);

    const updates = [];
    const params = [];

    if (pickup) {
        updates.push('preferred_pickup_lat = ?', 'preferred_pickup_lng = ?');
        params.push(pickup.lat, pickup.lng);
    }
    if (destination) {
        updates.push('preferred_destination_lat = ?', 'preferred_destination_lng = ?');
        params.push(destination.lat, destination.lng);
    }
    if (pickup && destination) {
        updates.push('geocoded_at = NOW()');
    }

    if (updates.length > 0) {
        params.push(preferenceId);
        await db.query(
            `UPDATE driver_preferences SET ${updates.join(', ')} WHERE id = ?`,
            params
        );
    }

    return {
        preferenceId,
        pickup: pickup ? { lat: pickup.lat, lng: pickup.lng } : null,
        destination: destination ? { lat: destination.lat, lng: destination.lng } : null,
        geocoded: Boolean(pickup || destination)
    };
};

// Geocode every active preference for one driver. Nominatim is throttled, so
// this is sequential and intentionally only called on demand or at setup.
const geocodePreferencesForDriver = async (driverId, { force = false } = {}) => {
    const [rows] = await db.query(
        `SELECT id FROM driver_preferences
         WHERE driver_id = ? AND is_active = TRUE
         ORDER BY id ASC`,
        [driverId]
    );

    const results = [];
    for (const row of rows) {
        try {
            results.push(await geocodePreference(row.id, { force }));
        } catch (error) {
            results.push({ preferenceId: row.id, geocoded: false, error: error.message });
        }
    }

    return {
        total: rows.length,
        geocoded: results.filter((result) => result.geocoded).length,
        results
    };
};

const toRadians = (degrees) => (degrees * Math.PI) / 180;

// Great-circle distance in kilometres.
const haversineKm = (from, to) => {
    if (!from || !to) return null;
    const earthRadiusKm = 6371;
    const dLat = toRadians(to.lat - from.lat);
    const dLng = toRadians(to.lng - from.lng);
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(dLng / 2) ** 2;
    return Math.round(earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 100) / 100;
};

module.exports = {
    geocodeAddress,
    geocodeRide,
    geocodePreference,
    geocodePreferencesForDriver,
    haversineKm
};
