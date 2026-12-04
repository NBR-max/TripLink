// Adapter between TripLink's MySQL data and the internal FastAPI AI service.
// AI output is advisory only; it does not participate in driver notification or allocation.

const db = require('../config/db');
const { geocodeRide, haversineKm } = require('./geocode.service');
const { forecastDemand } = require('./demand-forecast.service');
const { vehicleRankSql } = require('../utils/rules');

const getShiftFromTime = (timeStr) => {
    if (!timeStr) return 'any';
    const hour = Number(String(timeStr).split(':')[0]);
    if (hour >= 6 && hour < 12) return 'morning';
    if (hour >= 12 && hour < 17) return 'afternoon';
    if (hour >= 17 && hour < 22) return 'evening';
    return 'night';
};

const getCompatibilityForDriver = async (rideId, driverId) => {
    const [rideRows] = await db.query(
        `SELECT id, agency_id, pickup_location, destination, pickup_time,
                pickup_lat, pickup_lng, destination_lat, destination_lng,
                trip_distance_km, vehicle_type_required, employee_count
         FROM rides WHERE id = ?`,
        [rideId]
    );
    if (rideRows.length === 0) {
        throw { status: 404, message: 'Ride not found' };
    }

    const [driverRows] = await db.query(
        `SELECT id, is_available FROM drivers WHERE id = ?`,
        [driverId]
    );
    if (driverRows.length === 0) {
        throw { status: 404, message: 'Driver not found' };
    }

    // Advisory score is still ride-scoped data, so only drivers this agency
    // has approved may ask for it.
    const [approval] = await db.query(
        `SELECT 1 FROM agency_driver_verifications
         WHERE agency_id = ? AND driver_id = ? AND status = 'approved' LIMIT 1`,
        [rideRows[0].agency_id, driverId]
    );
    if (approval.length === 0) {
        throw {
            status: 403,
            message: 'This agency has not approved you for their rides'
        };
    }

    const [vehicleRows] = await db.query(
        `SELECT vehicle_type, seating_capacity
         FROM vehicles WHERE driver_id = ? AND is_active = TRUE ORDER BY id ASC LIMIT 1`,
        [driverId]
    );
    const [preferences] = await db.query(
        `SELECT preferred_pickup_location, preferred_pickup_lat,
                preferred_pickup_lng, preferred_destination,
                preferred_destination_lat, preferred_destination_lng,
                preferred_shift, max_distance_km, match_radius_km
         FROM driver_preferences
         WHERE driver_id = ? AND is_active = TRUE`,
        [driverId]
    );

    const ride = { ...rideRows[0], shift: getShiftFromTime(rideRows[0].pickup_time) };
    const aiServiceUrl = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000';
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.AI_SERVICE_API_KEY) {
        headers['X-Internal-Api-Key'] = process.env.AI_SERVICE_API_KEY;
    }

    let response;
    try {
        response = await fetch(`${aiServiceUrl}/compatibility/score`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                ride_id: Number(rideId),
                driver_id: Number(driverId),
                ride,
                driver: { ...driverRows[0], agency_approved: true },
                vehicle: vehicleRows[0] || null,
                preferences
            }),
            signal: AbortSignal.timeout(5000)
        });
    } catch (error) {
        throw { status: 503, message: 'AI compatibility service is unavailable' };
    }

    if (!response.ok) {
        throw { status: 502, message: 'AI compatibility service returned an error' };
    }

    return response.json();
};

// ─── DEMAND FORECAST ────────────────────────────────────────
// The AI service owns the explainable baseline. We also give it context the
// pure Python model cannot know: what is already scheduled on the target date
// and how many eligible drivers are free. If the service is down, the same
// baseline runs locally so the agency panel never goes blank.
const getDemandForecast = async (agencyId, target) => {
    // Cancelled requirements were withdrawn, so they are not demand. Expired
    // and completed rides still describe what the agency had to serve.
    const [history] = await db.query(
        `SELECT pickup_date, pickup_time, pickup_location, destination, vehicle_type_required
         FROM rides
         WHERE agency_id = ? AND pickup_date < ?
           AND status <> 'cancelled'
         ORDER BY pickup_date DESC
         LIMIT 5000`,
        [agencyId, target.pickup_date]
    );

    // Cancelled and expired rides are not demand the agency still has to serve.
    const [scheduled] = await db.query(
        `SELECT pickup_time, pickup_location, destination, vehicle_type_required
         FROM rides
         WHERE agency_id = ? AND pickup_date = ?
           AND status NOT IN ('cancelled', 'expired')`,
        [agencyId, target.pickup_date]
    );

    const [[fleet]] = await db.query(
        `SELECT
            (SELECT COUNT(*) FROM agency_driver_verifications
              WHERE agency_id = ? AND status = 'approved') AS approved_drivers,
            (SELECT COUNT(*) FROM agency_driver_verifications adv
              JOIN drivers d ON d.id = adv.driver_id
              WHERE adv.agency_id = ? AND adv.status = 'approved'
                AND d.is_available = TRUE) AS available_drivers,
            (SELECT COUNT(*) FROM agency_driver_verifications adv
              JOIN drivers d ON d.id = adv.driver_id
              WHERE adv.agency_id = ? AND adv.status = 'approved'
                AND d.is_available = TRUE
                AND EXISTS (
                    SELECT 1 FROM vehicles v
                    WHERE v.driver_id = d.id AND v.is_active = TRUE
                      AND ${vehicleRankSql('v.vehicle_type')} >= ${vehicleRankSql('?')}
                )) AS available_eligible_drivers`,
        [agencyId, agencyId, agencyId, target.vehicle_type_required]
    );

    const context = {
        scheduled_rides: scheduled,
        fleet: {
            approved_drivers: Number(fleet?.approved_drivers ?? 0),
            available_drivers: Number(fleet?.available_drivers ?? 0),
            available_eligible_drivers: Number(fleet?.available_eligible_drivers ?? 0)
        }
    };

    const aiServiceUrl = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000';
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.AI_SERVICE_API_KEY) {
        headers['X-Internal-Api-Key'] = process.env.AI_SERVICE_API_KEY;
    }

    try {
        const response = await fetch(`${aiServiceUrl}/demand/forecast`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ target, historical_rides: history, context }),
            signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) {
            throw new Error(`AI service returned ${response.status}`);
        }
        return { ...(await response.json()), source: 'ai' };
    } catch (error) {
        console.error('Demand forecast AI fallback:', error.message);
        return { ...forecastDemand(target, history, context), source: 'local_fallback' };
    }
};

// ─── ADVISORY ETA ───────────────────────────────────────────
// A transparent estimate for the ride detail page. The AI service is tried
// first; if it is down, the same formula runs locally so the page still
// shows an honest range. This never affects allocation or deadlines.
const SPEED_BY_SHIFT = { morning: 22, afternoon: 24, evening: 19, night: 32, any: 24 };

const round1 = (value) => Math.round(value * 10) / 10;

const getRideEta = async (rideId, user) => {
    const [rows] = await db.query(
        `SELECT id, agency_id, trip_distance_km, pickup_time,
                pickup_lat, pickup_lng, destination_lat, destination_lng
         FROM rides WHERE id = ?`,
        [rideId]
    );
    if (rows.length === 0) {
        throw { status: 404, message: 'Ride not found' };
    }
    const ride = rows[0];

    if (user.role === 'agency') {
        if (Number(user.profileId) !== Number(ride.agency_id)) {
            throw { status: 403, message: 'This ride belongs to another agency' };
        }
    } else {
        const [allowed] = await db.query(
            `SELECT 1 FROM agency_driver_verifications
             WHERE agency_id = ? AND driver_id = ? AND status = 'approved'
             UNION
             SELECT 1 FROM ride_assignments
             WHERE ride_id = ? AND driver_id = ?
             LIMIT 1`,
            [ride.agency_id, user.profileId, rideId, user.profileId]
        );
        if (allowed.length === 0) {
            throw { status: 403, message: 'This agency has not approved you for their rides' };
        }
    }

    let distance = ride.trip_distance_km ? Number(ride.trip_distance_km) : null;
    if (
        !distance &&
        ride.pickup_lat !== null &&
        ride.destination_lat !== null
    ) {
        distance = haversineKm(
            { lat: Number(ride.pickup_lat), lng: Number(ride.pickup_lng) },
            { lat: Number(ride.destination_lat), lng: Number(ride.destination_lng) }
        );
    }

    if (!distance) {
        try {
            const geo = await geocodeRide(rideId);
            if (geo.pickup && geo.destination) {
                distance = haversineKm(geo.pickup, geo.destination);
            }
        } catch {
            // Fall through to the validation error below.
        }
    }

    if (!distance || distance <= 0) {
        throw {
            status: 422,
            message: 'Trip distance is unavailable. Add a distance or a recognised pickup area.'
        };
    }

    const shift = getShiftFromTime(ride.pickup_time);
    const aiServiceUrl = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000';
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.AI_SERVICE_API_KEY) {
        headers['X-Internal-Api-Key'] = process.env.AI_SERVICE_API_KEY;
    }

    try {
        const response = await fetch(`${aiServiceUrl}/eta/estimate`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                distance_km: distance,
                shift,
                historical_minutes: []
            }),
            signal: AbortSignal.timeout(5000)
        });
        if (response.ok) {
            return { ...(await response.json()), source: 'ai-service' };
        }
    } catch {
        // Local fallback below.
    }

    const speed = SPEED_BY_SHIFT[shift] || SPEED_BY_SHIFT.any;
    const estimate = round1((distance / speed) * 60 * 1.15);
    const spread = Math.max(4, estimate * 0.2);

    return {
        estimated_minutes: estimate,
        range_minutes: [Math.max(1, round1(estimate - spread)), round1(estimate + spread)],
        average_speed_kmph: speed,
        distance_km: round1(distance),
        shift,
        sample_size: 0,
        basis: `distance divided by a typical ${speed} km/h ${shift} speed (local fallback)`,
        model_type: 'transparent_speed_baseline',
        advisory_only: true,
        source: 'local-fallback'
    };
};

// ─── DOCUMENT OCR ───────────────────────────────────────────
// The AI service reads the uploaded file on-device and returns extracted
// fields. A failure here must never block the upload: the driver still has a
// valid document, and a human can type the details manually.
const emptyOcrResult = (status, warning) => ({
    status,
    engine: null,
    confidence: null,
    text: '',
    fields: {
        document_number: null,
        expiry_date: null,
        expiry_status: 'unknown',
        days_until_expiry: null
    },
    warnings: warning ? [warning] : [],
    advisory_only: true
});

const analyzeDocument = async ({ fileBuffer, mimeType, documentType, fileName }) => {
    const aiServiceUrl = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000';
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.AI_SERVICE_API_KEY) {
        headers['X-Internal-Api-Key'] = process.env.AI_SERVICE_API_KEY;
    }

    try {
        const response = await fetch(`${aiServiceUrl}/documents/ocr`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                file_name: fileName,
                mime_type: mimeType,
                document_type: documentType,
                file_data: fileBuffer.toString('base64')
            }),
            signal: AbortSignal.timeout(45000)
        });

        if (!response.ok) {
            const payload = await response.json().catch(() => ({}));
            return emptyOcrResult(
                'failed',
                payload.detail || 'The OCR service could not read this document.'
            );
        }

        return await response.json();
    } catch (error) {
        console.error('analyzeDocument error:', error.message);
        return emptyOcrResult(
            'unavailable',
            'The OCR service is offline. You can still upload the document and enter the details manually.'
        );
    }
};

module.exports = {
    getCompatibilityForDriver,
    getDemandForecast,
    getRideEta,
    analyzeDocument
};
