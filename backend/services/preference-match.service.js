// services/preference-match.service.js
// Explainable AREA matching between a driver's saved preference and a ride.
//
// Why this exists
// ---------------
// Text matching alone misses the real-world case where the same place has
// several names:
//
//   driver preference : "Bidadi Town"      -> "Kumbalagodu"
//   agency ride       : "Bidadi, Wonderla" -> "Ramohalli Gate, Kumbalagudu"
//
// Those strings do not contain each other, so the old SQL LIKE rule silently
// hid the ride from the driver's "Matching" tab and sent no notification.
// Both places are only a few kilometres apart on the map.
//
// The fix is deliberately small and honest:
//   - every preference location is geocoded once and cached on the row,
//   - every ride location is geocoded once and cached on the ride,
//   - a location matches when the text matches OR the haversine distance is
//     within the preference's match radius (default 10 km).
//
// This is still only a preference filter. It never ranks drivers, never
// selects a driver, and never removes a ride from "All Opportunities".

const { haversineKm } = require('./geocode.service');
const { getShiftFromTime } = require('../utils/rules');

const DEFAULT_MATCH_RADIUS_KM = 10;
const MIN_MATCH_RADIUS_KM = 1;
const MAX_MATCH_RADIUS_KM = 50;

const normaliseText = (value) =>
    String(value || '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

const toCoordinate = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
};

const toPoint = (lat, lng) => {
    const latitude = toCoordinate(lat);
    const longitude = toCoordinate(lng);
    if (latitude === null || longitude === null) return null;
    return { lat: latitude, lng: longitude };
};

const clampRadius = (value) => {
    const radius = toCoordinate(value);
    if (radius === null) return DEFAULT_MATCH_RADIUS_KM;
    return Math.min(MAX_MATCH_RADIUS_KM, Math.max(MIN_MATCH_RADIUS_KM, Math.round(radius)));
};

// An empty preference means "no restriction". Otherwise the two strings must
// contain each other, exactly like the original LIKE rule.
const textMatches = (preferenceText, rideText) => {
    const preferred = normaliseText(preferenceText);
    if (!preferred) return true;
    const location = normaliseText(rideText);
    if (!location) return false;
    return location.includes(preferred) || preferred.includes(location);
};

const evaluateLocation = ({
    preferenceText,
    preferenceLat,
    preferenceLng,
    rideText,
    rideLat,
    rideLng,
    radiusKm
}) => {
    const preferred = normaliseText(preferenceText);
    const preferencePoint = toPoint(preferenceLat, preferenceLng);
    const ridePoint = toPoint(rideLat, rideLng);
    const distanceKm =
        preferencePoint && ridePoint ? haversineKm(preferencePoint, ridePoint) : null;

    const base = {
        preference: preferenceText || null,
        ride: rideText || null,
        distance_km: distanceKm
    };

    if (!preferred && !preferencePoint) {
        return { ...base, matched: true, method: 'any' };
    }

    if (preferred && textMatches(preferred, rideText)) {
        return { ...base, matched: true, method: 'text' };
    }

    if (distanceKm !== null && distanceKm <= radiusKm) {
        return { ...base, matched: true, method: 'area' };
    }

    return { ...base, matched: false, method: 'none' };
};

const describeLocation = (label, location) => {
    if (!location.matched) return `${label} is outside the saved preference`;
    if (location.method === 'any') return null;
    if (location.method === 'area' && location.distance_km !== null) {
        return (
            `${label} is ${location.distance_km} km from your preferred ` +
            `${location.preference || label} area`
        );
    }
    return `${label} matches your saved text`;
};

const evaluatePreference = (preference, ride) => {
    const radiusKm = clampRadius(preference.match_radius_km);
    const rideShift = ride.shift || getShiftFromTime(ride.pickup_time);

    const pickup = evaluateLocation({
        preferenceText: preference.preferred_pickup_location,
        preferenceLat: preference.preferred_pickup_lat,
        preferenceLng: preference.preferred_pickup_lng,
        rideText: ride.pickup_location,
        rideLat: ride.pickup_lat,
        rideLng: ride.pickup_lng,
        radiusKm
    });

    const destination = evaluateLocation({
        preferenceText: preference.preferred_destination,
        preferenceLat: preference.preferred_destination_lat,
        preferenceLng: preference.preferred_destination_lng,
        rideText: ride.destination,
        rideLat: ride.destination_lat,
        rideLng: ride.destination_lng,
        radiusKm
    });

    const preferredShift = preference.preferred_shift || 'any';
    const shiftMatched = preferredShift === 'any' || preferredShift === rideShift;

    const maxDistance = toCoordinate(preference.max_distance_km);
    const tripDistance = toCoordinate(ride.trip_distance_km);
    const distanceMatched =
        maxDistance === null || tripDistance === null || maxDistance >= tripDistance;

    const reasons = [];
    const pickupReason = describeLocation('Pickup', pickup);
    const destinationReason = describeLocation('Destination', destination);
    if (pickupReason) reasons.push(pickupReason);
    if (destinationReason) reasons.push(destinationReason);
    reasons.push(
        shiftMatched
            ? `Preferred ${preferredShift === 'any' ? 'shift (any)' : preferredShift + ' shift'} fits`
            : `Ride is in the ${rideShift} shift, not ${preferredShift}`
    );
    reasons.push(
        distanceMatched
            ? 'Trip distance is within the preferred limit'
            : `Trip distance ${tripDistance} km exceeds the preferred ${maxDistance} km`
    );

    const matched = pickup.matched && destination.matched && shiftMatched && distanceMatched;

    // Prefer an exact text match over an area match, then the closest area.
    const strength = (location) =>
        location.method === 'text' ? 2 : location.method === 'area' ? 1 : 0;
    const score =
        strength(pickup) * 100 +
        strength(destination) * 100 -
        (pickup.distance_km || 0) -
        (destination.distance_km || 0);

    return {
        matched,
        preference_id: preference.id ?? null,
        radius_km: radiusKm,
        pickup,
        destination,
        shift: { matched: shiftMatched, preferred: preferredShift, ride: rideShift },
        max_distance: {
            matched: distanceMatched,
            preferred_km: maxDistance,
            trip_km: tripDistance
        },
        reasons,
        summary: reasons.join('; '),
        score
    };
};

// Return the best matching preference, or a clear "why not" result.
const findBestMatch = (preferences, ride) => {
    if (!Array.isArray(preferences) || preferences.length === 0) {
        return {
            matched: false,
            reason: 'no_preferences',
            preference_id: null,
            summary: 'No route preference is registered yet'
        };
    }

    let best = null;
    let closestMiss = null;

    for (const preference of preferences) {
        const evaluation = evaluatePreference(preference, ride);
        if (evaluation.matched) {
            if (!best || evaluation.score > best.score) best = evaluation;
        } else if (!closestMiss || evaluation.score > closestMiss.score) {
            closestMiss = evaluation;
        }
    }

    if (best) return { ...best, matched: true };
    return {
        ...(closestMiss || {}),
        matched: false,
        reason: 'no_preference_matched',
        summary: closestMiss?.summary || 'No saved preference matched this ride'
    };
};

// Shape sent to the browser. Keep it small and explainable.
const toPublicMatch = (result) => {
    if (!result || !result.matched) {
        return {
            matched: false,
            reason: result?.reason || 'no_preference_matched',
            summary: result?.summary || 'No saved preference matched this ride'
        };
    }

    return {
        matched: true,
        preference_id: result.preference_id,
        radius_km: result.radius_km,
        pickup: {
            method: result.pickup.method,
            distance_km: result.pickup.distance_km,
            preferred: result.pickup.preference
        },
        destination: {
            method: result.destination.method,
            distance_km: result.destination.distance_km,
            preferred: result.destination.preference
        },
        summary: result.summary,
        reasons: result.reasons
    };
};

module.exports = {
    DEFAULT_MATCH_RADIUS_KM,
    MIN_MATCH_RADIUS_KM,
    MAX_MATCH_RADIUS_KM,
    normaliseText,
    textMatches,
    evaluateLocation,
    evaluatePreference,
    findBestMatch,
    toPublicMatch,
    clampRadius
};
