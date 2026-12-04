// services/tracking.service.js
// Live GPS breadcrumbs for a ride.
//
// The driver's browser sends its position every few seconds while the trip
// is active. The agency reads the same trail. Tracking is informational only:
// it never changes assignment, payment, or eligibility.

const db = require('../config/db');
const realtime = require('../realtime/hub');
const { geocodeRide, haversineKm } = require('./geocode.service');

const MIN_SECONDS_BETWEEN_POINTS = 2;
const LIVE_WINDOW_SECONDS = 90;

const assertDriverAssignment = async (driverId, rideId) => {
    const [rows] = await db.query(
        `SELECT ra.id, ra.assignment_type, ra.status,
                r.status AS ride_status, r.agency_id
         FROM ride_assignments ra
         JOIN rides r ON r.id = ra.ride_id
         WHERE ra.ride_id = ? AND ra.driver_id = ? AND ra.status <> 'cancelled'
         ORDER BY ra.id DESC
         LIMIT 1`,
        [rideId, driverId]
    );

    if (rows.length === 0) {
        throw { status: 403, message: 'You are not assigned to this ride' };
    }

    const assignment = rows[0];
    if (['completed', 'cancelled', 'expired'].includes(assignment.ride_status)) {
        throw { status: 400, message: 'This ride is no longer active' };
    }

    return assignment;
};

const assertCanView = async (user, rideId) => {
    const [rows] = await db.query(
        `SELECT r.id, r.agency_id FROM rides r WHERE r.id = ?`,
        [rideId]
    );
    if (rows.length === 0) {
        throw { status: 404, message: 'Ride not found' };
    }

    if (user.role === 'agency') {
        if (Number(user.profileId) !== Number(rows[0].agency_id)) {
            throw { status: 403, message: 'This ride belongs to another agency' };
        }
        return;
    }

    await assertDriverAssignment(user.profileId, rideId);
};

const recordLocation = async (driverId, rideId, payload) => {
    const latitude = Number(payload.latitude);
    const longitude = Number(payload.longitude);

    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
        throw { status: 400, message: 'latitude must be between -90 and 90' };
    }
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        throw { status: 400, message: 'longitude must be between -180 and 180' };
    }

    await assertDriverAssignment(driverId, rideId);

    // Protect the table from a browser that fires watchPosition too often.
    const [recent] = await db.query(
        `SELECT id, recorded_at,
                TIMESTAMPDIFF(SECOND, recorded_at, NOW()) AS age_seconds
         FROM ride_tracking
         WHERE ride_id = ? AND driver_id = ?
         ORDER BY id DESC LIMIT 1`,
        [rideId, driverId]
    );
    if (recent.length > 0 && Number(recent[0].age_seconds) < MIN_SECONDS_BETWEEN_POINTS) {
        return { skipped: true, reason: 'too soon' };
    }

    const accuracy = payload.accuracy === undefined ? null : Number(payload.accuracy);
    const speed = payload.speed === undefined ? null : Number(payload.speed);
    const heading = payload.heading === undefined ? null : Number(payload.heading);

    const [result] = await db.query(
        `INSERT INTO ride_tracking
            (ride_id, driver_id, latitude, longitude, accuracy_m, speed_kmph, heading)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
            rideId,
            driverId,
            latitude,
            longitude,
            Number.isFinite(accuracy) ? accuracy : null,
            Number.isFinite(speed) ? speed : null,
            Number.isFinite(heading) ? heading : null
        ]
    );

    const point = {
        id: result.insertId,
        ride_id: Number(rideId),
        driver_id: Number(driverId),
        latitude,
        longitude,
        accuracy_m: Number.isFinite(accuracy) ? accuracy : null,
        speed_kmph: Number.isFinite(speed) ? speed : null,
        heading: Number.isFinite(heading) ? heading : null,
        recorded_at: new Date().toISOString()
    };

    await realtime.broadcastRide(rideId, 'ride:location', point);

    return { skipped: false, point };
};

const getTracking = async (user, rideId) => {
    await assertCanView(user, rideId);

    const [rides] = await db.query(
        `SELECT id, pickup_location, destination, pickup_date, pickup_time, status,
                pickup_lat, pickup_lng, destination_lat, destination_lng
         FROM rides WHERE id = ?`,
        [rideId]
    );
    const ride = rides[0];

    // Lazy geocode. The fallback table makes this fast for demo addresses.
    if (ride.pickup_lat === null || ride.destination_lat === null) {
        try {
            await geocodeRide(rideId);
        } catch {
            // A map without pins is better than a broken ride page.
        }
    }

    const [refreshed] = await db.query(
        `SELECT pickup_lat, pickup_lng, destination_lat, destination_lng
         FROM rides WHERE id = ?`,
        [rideId]
    );

    const [trail] = await db.query(
        `SELECT latitude, longitude, accuracy_m, speed_kmph, heading, recorded_at
         FROM (
            SELECT latitude, longitude, accuracy_m, speed_kmph, heading, recorded_at
            FROM ride_tracking
            WHERE ride_id = ?
            ORDER BY id DESC
            LIMIT 60
         ) recent
         ORDER BY recorded_at ASC`,
        [rideId]
    );

    const [latestRows] = await db.query(
        `SELECT latitude, longitude, accuracy_m, speed_kmph, heading, recorded_at,
                TIMESTAMPDIFF(SECOND, recorded_at, NOW()) AS age_seconds
         FROM ride_tracking
         WHERE ride_id = ?
         ORDER BY id DESC LIMIT 1`,
        [rideId]
    );

    const latest = latestRows[0] || null;
    const pickup =
        refreshed[0].pickup_lat === null
            ? null
            : { lat: Number(refreshed[0].pickup_lat), lng: Number(refreshed[0].pickup_lng) };
    const destination =
        refreshed[0].destination_lat === null
            ? null
            : {
                  lat: Number(refreshed[0].destination_lat),
                  lng: Number(refreshed[0].destination_lng)
              };

    return {
        ride: {
            id: ride.id,
            pickup_location: ride.pickup_location,
            destination: ride.destination,
            pickup_date: ride.pickup_date,
            pickup_time: ride.pickup_time,
            status: ride.status
        },
        pickup,
        destination,
        latest: latest
            ? {
                  lat: Number(latest.latitude),
                  lng: Number(latest.longitude),
                  accuracy_m: latest.accuracy_m === null ? null : Number(latest.accuracy_m),
                  speed_kmph: latest.speed_kmph === null ? null : Number(latest.speed_kmph),
                  heading: latest.heading === null ? null : Number(latest.heading),
                  recorded_at: latest.recorded_at,
                  age_seconds: Number(latest.age_seconds)
              }
            : null,
        trail: trail.map((point) => ({
            lat: Number(point.latitude),
            lng: Number(point.longitude),
            recorded_at: point.recorded_at
        })),
        is_live: latest ? Number(latest.age_seconds) <= LIVE_WINDOW_SECONDS : false,
        distance_to_destination_km: latest && destination
            ? haversineKm(
                  { lat: Number(latest.latitude), lng: Number(latest.longitude) },
                  destination
              )
            : null
    };
};

module.exports = {
    recordLocation,
    getTracking
};
