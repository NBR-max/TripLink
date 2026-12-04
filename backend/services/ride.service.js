// services/ride.service.js
// Ride publishing and LIVE matching.
//
// Important design change from the first version:
//   The Matching list is NOT built from notification rows.
//   It is computed from current data every time the driver asks for it.
//   Notifications are only a convenience bell; deleting one cannot hide a ride.
//
// Eligibility for a ride always requires:
//   1. The ride is open, its deadline has not passed, pickup is in the future.
//   2. The ride's agency has APPROVED this driver (per-agency verification).
//   3. The driver has an active vehicle that can serve the requirement
//      (rank >= required rank, seats >= employee count).
//   4. For "Matching" only: at least one active preference matches.
//      "All Opportunities" deliberately ignores preferences.

const db = require('../config/db');
const { vehicleRankSql, getShiftFromTime, combineDateAndTime } = require('../utils/rules');
const { logRideEvent } = require('../utils/audit');
const { notifyUser } = require('../utils/notify');
const { geocodeRide } = require('./geocode.service');
const { findBestMatch, toPublicMatch } = require('./preference-match.service');

// ─── SHARED SQL FRAGMENTS ───────────────────────────────────
// driverExpr is either a positional placeholder ('?') or a column (d.id).
const vehicleEligibilitySql = (driverExpr = '?') => `
    EXISTS (
        SELECT 1
        FROM vehicles v
        WHERE v.driver_id = ${driverExpr}
          AND v.is_active = TRUE
          AND ${vehicleRankSql('v.vehicle_type')} >= ${vehicleRankSql('r.vehicle_type_required')}
          AND v.seating_capacity >= r.employee_count
    )`;

const liveRideSelect = `
    SELECT
        r.*,
        a.company_name AS agency_name,
        a.contact_person AS agency_contact,
        a.phone AS agency_phone,
        ra.response AS my_response,
        ra.responded_at AS my_responded_at,
        asg.assignment_type AS my_role,
        asg.backup_order AS my_backup_order,
        asg.status AS my_assignment_status,
        asg.reconfirmation_deadline AS my_reconfirmation_deadline
    FROM rides r
    JOIN agencies a ON a.id = r.agency_id
    LEFT JOIN agency_driver_verifications adv
      ON adv.agency_id = r.agency_id
     AND adv.driver_id = ?
     AND adv.status = 'approved'
    LEFT JOIN ride_applications ra
      ON ra.ride_id = r.id AND ra.driver_id = ?
    LEFT JOIN ride_assignments asg
      ON asg.ride_id = r.id
     AND asg.driver_id = ?
     AND asg.status IN ('confirmed', 'reconfirmation_pending')
    WHERE (
        (
            r.status = 'open'
            AND r.acceptance_deadline > NOW()
            AND TIMESTAMP(r.pickup_date, r.pickup_time) > NOW()
            AND adv.driver_id IS NOT NULL
        )
        OR asg.id IS NOT NULL
    )`;

// ─── PREFERENCE + AREA MATCHING HELPERS ─────────────────────
const getActivePreferences = async (driverId) => {
    const [rows] = await db.query(
        `SELECT * FROM driver_preferences
         WHERE driver_id = ? AND is_active = TRUE
         ORDER BY id ASC`,
        [driverId]
    );
    return rows;
};

const describeMatch = (match) => {
    const parts = [];
    const describeSide = (label, side) => {
        if (!side || !side.matched) return;
        if (side.method === 'area' && side.distance_km !== null) {
            parts.push(
                `${label.toLowerCase()} ${side.distance_km} km from your ` +
                    `${side.preference || 'saved'} area`
            );
        } else if (side.method === 'text') {
            parts.push(`${label.toLowerCase()} text matches`);
        }
    };
    describeSide('Pickup', match.pickup);
    describeSide('Destination', match.destination);
    if (parts.length === 0) parts.push('it fits your saved route preference');
    return parts.join(' and ');
};

// Every driver this agency has approved, is available, and whose vehicle can
// serve the ride. Preferences are evaluated in JavaScript so text and area
// matching share exactly the same rules as the driver's "Matching" tab.
const findMatchingDriversForRide = async (ride, agencyId) => {
    const [drivers] = await db.query(
        `SELECT DISTINCT d.id AS driver_id, d.user_id
         FROM drivers d
         JOIN agency_driver_verifications adv
           ON adv.driver_id = d.id
          AND adv.agency_id = ?
          AND adv.status = 'approved'
         JOIN rides r ON r.id = ?
         WHERE d.is_available = TRUE
           AND ${vehicleEligibilitySql('d.id')}`,
        [agencyId, ride.id]
    );

    if (drivers.length === 0) return [];

    const [preferences] = await db.query(
        `SELECT * FROM driver_preferences
         WHERE is_active = TRUE AND driver_id IN (?)`,
        [drivers.map((driver) => driver.driver_id)]
    );

    const byDriver = new Map();
    for (const preference of preferences) {
        if (!byDriver.has(preference.driver_id)) byDriver.set(preference.driver_id, []);
        byDriver.get(preference.driver_id).push(preference);
    }

    const rideWithShift = {
        ...ride,
        shift: ride.shift || getShiftFromTime(ride.pickup_time)
    };

    const matches = [];
    for (const driver of drivers) {
        const match = findBestMatch(byDriver.get(driver.driver_id) || [], rideWithShift);
        if (match.matched) {
            matches.push({
                driver_id: driver.driver_id,
                user_id: driver.user_id,
                match
            });
        }
    }
    return matches;
};

// Insert bell notifications. `onlyNew` is used after the late geocode pass so
// a driver is never told about the same ride twice.
// Wait for a promise, but never longer than `ms`. Publishing must stay
// responsive even when Nominatim is offline.
const waitFor = async (promise, ms) => {
    let timer = null;
    try {
        return await Promise.race([
            promise.then(() => true).catch(() => false),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve(false), ms);
            })
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
};

const notifyMatchingDrivers = async (rideId, agencyId, { onlyNew = false } = {}) => {
    const [rides] = await db.query(`SELECT * FROM rides WHERE id = ?`, [rideId]);
    if (rides.length === 0) return { count: 0, areaMatched: 0, drivers: [] };

    const ride = rides[0];
    const matches = await findMatchingDriversForRide(ride, agencyId);
    const areaMatched = matches.filter(
        (match) =>
            match.match.pickup.method === 'area' ||
            match.match.destination.method === 'area'
    ).length;

    let recipients = matches;
    if (onlyNew) {
        const [existing] = await db.query(
            `SELECT DISTINCT user_id FROM notifications
             WHERE ride_id = ? AND type = 'ride_match'`,
            [rideId]
        );
        const alreadyNotified = new Set(existing.map((row) => Number(row.user_id)));
        recipients = matches.filter(
            (match) => !alreadyNotified.has(Number(match.user_id))
        );
    }

    const pickupDate = String(ride.pickup_date || '').slice(0, 10);
    const pickupTime = String(ride.pickup_time || '').slice(0, 5);

    for (const recipient of recipients) {
        await notifyUser(recipient.user_id, {
            rideId,
            type: 'ride_match',
            title: onlyNew ? 'New ride near your saved area' : 'New matching ride',
            message:
                `A ride from ${ride.pickup_location} to ${ride.destination} ` +
                `on ${pickupDate} at ${pickupTime} matches your preference: ` +
                `${describeMatch(recipient.match)}.`
        });
    }

    return { count: recipients.length, areaMatched, drivers: recipients };
};

// ─── PUBLISH RIDE ───────────────────────────────────────────
const publishRide = async (agencyId, rideData) => {
    const {
        pickup_location,
        destination,
        pickup_date,
        pickup_time,
        reporting_time,
        trip_distance_km,
        trip_type,
        vehicle_type_required,
        employee_count,
        expected_amount,
        pickup_instructions,
        acceptance_deadline
    } = rideData;

    const deadlineAt = new Date(String(acceptance_deadline).replace(' ', 'T'));
    if (deadlineAt <= new Date()) {
        throw { status: 400, message: 'Acceptance deadline must be in the future' };
    }

    // Drivers must be able to respond before the pickup happens.
    const pickupAt = combineDateAndTime(pickup_date, pickup_time);
    if (pickupAt && deadlineAt > pickupAt) {
        throw {
            status: 400,
            message: 'Acceptance deadline cannot be later than the pickup time'
        };
    }

    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const [rideResult] = await connection.query(
            `INSERT INTO rides (
                agency_id, pickup_location, destination, pickup_date, pickup_time,
                reporting_time, trip_distance_km, trip_type, vehicle_type_required,
                employee_count, expected_amount, pickup_instructions,
                acceptance_deadline, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
            [
                agencyId,
                pickup_location,
                destination,
                pickup_date,
                pickup_time,
                reporting_time || null,
                trip_distance_km || null,
                trip_type || 'one_way',
                vehicle_type_required,
                employee_count || 1,
                expected_amount || null,
                pickup_instructions || null,
                acceptance_deadline
            ]
        );

        const rideId = rideResult.insertId;
        await connection.commit();

        // Geocode first, but never let a slow geocoder hold the publish
        // response for more than two seconds. The demo table is instant, so
        // the normal path notifies with full area matching in one pass.
        const geocodePromise = geocodeRide(rideId).catch(() => null);
        const geocoded = await waitFor(geocodePromise, 2000);

        // Notifications are a convenience layer, so a failure here must never
        // undo a published ride.
        let matchingDriverCount = 0;
        let areaMatchedCount = 0;
        try {
            const initial = await notifyMatchingDrivers(rideId, agencyId);
            matchingDriverCount = initial.count;
            areaMatchedCount = initial.areaMatched;
            await logRideEvent(rideId, null, 'ride_published', {
                matching_driver_count: matchingDriverCount,
                area_matched_count: areaMatchedCount,
                geocoded,
                vehicle_type_required
            });
        } catch (error) {
            console.error('publishRide notification error:', error.message);
        }

        // If geocoding did not finish in time, notify only the drivers who
        // were not already told about this ride once the coordinates arrive.
        if (!geocoded) {
            geocodePromise
                .then(async () => {
                    try {
                        const late = await notifyMatchingDrivers(rideId, agencyId, {
                            onlyNew: true
                        });
                        if (late.count > 0) {
                            await logRideEvent(rideId, null, 'ride_area_matched', {
                                new_driver_count: late.count,
                                area_matched_count: late.areaMatched
                            });
                        }
                    } catch (error) {
                        console.error('publishRide area-match error:', error.message);
                    }
                })
                .catch(() => {});
        }

        return {
            rideId,
            matchingDriverCount,
            areaMatchedCount,
            geocoded,
            status: 'open'
        };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── AGENCY RIDES ───────────────────────────────────────────
const getAgencyRides = async (agencyId, statusFilter) => {
    let sql = `
        SELECT r.*,
            (SELECT COUNT(*) FROM ride_applications ra WHERE ra.ride_id = r.id) AS application_count,
            (SELECT COUNT(*) FROM ride_assignments rb
              WHERE rb.ride_id = r.id AND rb.assignment_type = 'backup'
                AND rb.status = 'confirmed') AS backup_count,
            (SELECT d.full_name FROM ride_assignments rp
              JOIN drivers d ON d.id = rp.driver_id
              WHERE rp.ride_id = r.id AND rp.assignment_type = 'primary'
                AND rp.status IN ('confirmed', 'reconfirmation_pending')
              LIMIT 1) AS primary_driver_name,
            (SELECT d.phone FROM ride_assignments rp
              JOIN drivers d ON d.id = rp.driver_id
              WHERE rp.ride_id = r.id AND rp.assignment_type = 'primary'
                AND rp.status IN ('confirmed', 'reconfirmation_pending')
              LIMIT 1) AS primary_driver_phone
        FROM rides r
        WHERE r.agency_id = ?`;
    const params = [agencyId];

    if (statusFilter) {
        sql += ` AND r.status = ?`;
        params.push(statusFilter);
    }

    sql += ` ORDER BY r.created_at DESC`;

    const [rides] = await db.query(sql, params);
    return rides;
};

// ─── DRIVER MATCHING LIST ───────────────────────────────────
const getDriverMatchingRides = async (driverId) => {
    // Eligibility is still enforced in SQL (approval, vehicle, open ride).
    // The preference filter runs in JS so a text match and a GPS area match
    // use the same evaluator as publish-time notifications.
    const [rides] = await db.query(
        `${liveRideSelect}
           AND (
                asg.id IS NOT NULL
             OR ${vehicleEligibilitySql('?')}
           )
         ORDER BY r.pickup_date ASC, r.pickup_time ASC`,
        [driverId, driverId, driverId, driverId]
    );

    const preferences = await getActivePreferences(driverId);

    return rides
        .map((ride) => ({ ride, match: findBestMatch(preferences, ride) }))
        // An active assignment always stays visible, even if the driver later
        // edits or deletes the preference that originally matched it.
        .filter(({ ride, match }) => Boolean(ride.my_role) || match.matched)
        .map(({ ride, match }) => ({
            ...ride,
            preference_match: toPublicMatch(match)
        }));
};

// ─── ALL OPEN OPPORTUNITIES (preferences ignored) ───────────
const getAllOpenOpportunities = async (driverId) => {
    const [rides] = await db.query(
        `${liveRideSelect}
           AND (
                asg.id IS NOT NULL
             OR ${vehicleEligibilitySql('?')}
           )
         ORDER BY r.pickup_date ASC, r.pickup_time ASC`,
        [driverId, driverId, driverId, driverId]
    );

    const preferences = await getActivePreferences(driverId);

    // Preferences never hide a ride here. The annotation is only a badge so a
    // driver can see that an "All rides" entry also fits their saved area.
    return rides.map((ride) => ({
        ...ride,
        preference_match: toPublicMatch(findBestMatch(preferences, ride))
    }));
};

// ─── RIDE DETAILS + ACCESS CONTROL ──────────────────────────
const getRideById = async (rideId, user) => {
    const [rides] = await db.query(
        `SELECT r.*, a.company_name, a.contact_person, a.phone AS agency_phone,
                (SELECT COUNT(*) FROM ride_applications ra WHERE ra.ride_id = r.id) AS application_count
         FROM rides r
         JOIN agencies a ON r.agency_id = a.id
         WHERE r.id = ?`,
        [rideId]
    );

    if (rides.length === 0) {
        throw { status: 404, message: 'Ride not found' };
    }

    const ride = rides[0];

    if (user?.role === 'agency') {
        if (Number(user.profileId) !== Number(ride.agency_id)) {
            throw { status: 403, message: 'This ride belongs to another agency' };
        }
    } else if (user?.role === 'driver') {
        const [allowed] = await db.query(
            `SELECT 1
             FROM agency_driver_verifications
             WHERE agency_id = ? AND driver_id = ? AND status = 'approved'
             UNION
             SELECT 1 FROM ride_applications WHERE ride_id = ? AND driver_id = ?
             UNION
             SELECT 1 FROM ride_assignments WHERE ride_id = ? AND driver_id = ?
             LIMIT 1`,
            [
                ride.agency_id,
                user.profileId,
                rideId,
                user.profileId,
                rideId,
                user.profileId
            ]
        );
        if (allowed.length === 0) {
            throw {
                status: 403,
                message: 'This agency has not approved you for their rides'
            };
        }
    }

    return ride;
};

// ─── HELPERS USED BY ALLOCATION / CANCELLATION ─────────────
const driverCanServeRide = async (driverId, ride, connection = null) => {
    const runner = connection || db;
    const [rows] = await runner.query(
        `SELECT 1
         FROM vehicles v
         WHERE v.driver_id = ?
           AND v.is_active = TRUE
           AND ${vehicleRankSql('v.vehicle_type')} >= ${vehicleRankSql('?')}
           AND v.seating_capacity >= ?
         LIMIT 1`,
        [driverId, ride.vehicle_type_required, ride.employee_count]
    );
    return rows.length > 0;
};

const isApprovedByAgency = async (driverId, agencyId, connection = null) => {
    const runner = connection || db;
    const [rows] = await runner.query(
        `SELECT 1 FROM agency_driver_verifications
         WHERE driver_id = ? AND agency_id = ? AND status = 'approved' LIMIT 1`,
        [driverId, agencyId]
    );
    return rows.length > 0;
};

module.exports = {
    publishRide,
    getAgencyRides,
    getDriverMatchingRides,
    getAllOpenOpportunities,
    getRideById,
    driverCanServeRide,
    isApprovedByAgency,
    getShiftFromTime
};
