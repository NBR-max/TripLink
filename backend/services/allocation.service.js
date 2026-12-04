// services/allocation.service.js
// Driver response, primary allocation, and the backup queue.
//
// Equal opportunity rules:
//   - No ranking by rating, acceptance rate, or past rejections.
//   - Every eligible driver sees the same ride at the same time.
//   - The FIRST eligible acceptance becomes primary; later acceptances
//     become ordered backups.
//   - Rejecting a ride has no penalty and does not affect other agencies.

const db = require('../config/db');
const { CONFLICT_WINDOW_MINUTES } = require('../config/constants');
const { logRideEvent } = require('../utils/audit');
const { notifyUser, getAgencyUserId, getDriverUserId } = require('../utils/notify');
const rideService = require('./ride.service');

// ─── CONFLICT CHECK ─────────────────────────────────────────
// Covers primary AND backup assignments. A driver cannot hold two active
// assignments whose pickup times are closer than the configured window.
const findScheduleConflict = async (connection, driverId, ride, excludeRideId) => {
    const [conflicts] = await connection.query(
        `SELECT r.id, r.pickup_date, r.pickup_time, ra.assignment_type
         FROM ride_assignments ra
         JOIN rides r ON ra.ride_id = r.id
         WHERE ra.driver_id = ?
           AND ra.ride_id <> ?
           AND ra.status IN ('confirmed', 'reconfirmation_pending')
           AND ABS(
                 TIMESTAMPDIFF(
                   MINUTE,
                   TIMESTAMP(r.pickup_date, r.pickup_time),
                   TIMESTAMP(?, ?)
                 )
               ) < ?`,
        [
            driverId,
            excludeRideId,
            ride.pickup_date,
            ride.pickup_time,
            CONFLICT_WINDOW_MINUTES
        ]
    );
    return conflicts[0] || null;
};

// ─── RESPOND TO A RIDE ──────────────────────────────────────
const respondToRide = async (driverId, rideId, response) => {
    if (!['accepted', 'rejected'].includes(response)) {
        throw { status: 400, message: "Response must be 'accepted' or 'rejected'" };
    }

    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        // Lock the ride so two simultaneous acceptances cannot both become primary.
        const [rides] = await connection.query(
            `SELECT * FROM rides WHERE id = ? FOR UPDATE`,
            [rideId]
        );

        if (rides.length === 0) {
            throw { status: 404, message: 'Ride not found' };
        }

        const ride = rides[0];

        if (ride.status !== 'open') {
            throw { status: 400, message: 'This ride is no longer open for responses' };
        }

        if (new Date(String(ride.acceptance_deadline).replace(' ', 'T')) < new Date()) {
            throw { status: 400, message: 'The acceptance deadline for this ride has passed' };
        }

        if (new Date(`${ride.pickup_date}T${ride.pickup_time}`) <= new Date()) {
            throw { status: 400, message: 'This ride has already reached its pickup time' };
        }

        // The agency must have approved this driver.
        const approved = await rideService.isApprovedByAgency(
            driverId,
            ride.agency_id,
            connection
        );
        if (!approved) {
            throw {
                status: 403,
                message: 'This agency has not approved you for their rides'
            };
        }

        const [driverRows] = await connection.query(
            `SELECT id, is_available FROM drivers WHERE id = ?`,
            [driverId]
        );
        if (driverRows.length === 0) {
            throw { status: 404, message: 'Driver not found' };
        }
        if (!driverRows[0].is_available) {
            throw { status: 400, message: 'Set yourself available before accepting rides' };
        }

        const canServe = await rideService.driverCanServeRide(driverId, ride, connection);
        if (!canServe) {
            throw {
                status: 400,
                message: 'Your active vehicle cannot serve this ride (type or seating capacity)'
            };
        }

        const [existingApps] = await connection.query(
            `SELECT id FROM ride_applications WHERE ride_id = ? AND driver_id = ?`,
            [rideId, driverId]
        );
        if (existingApps.length > 0) {
            throw { status: 400, message: 'You have already submitted a response for this ride' };
        }

        const [vehicles] = await connection.query(
            `SELECT id, vehicle_type, seating_capacity
             FROM vehicles
             WHERE driver_id = ? AND is_active = TRUE
             ORDER BY id ASC LIMIT 1`,
            [driverId]
        );
        const vehicle = vehicles[0];

        // ── REJECT: record it, no penalty, no side effects ──
        if (response === 'rejected') {
            await connection.query(
                `INSERT INTO ride_applications
                    (ride_id, driver_id, vehicle_id, response, responded_at)
                 VALUES (?, ?, ?, 'rejected', CURRENT_TIMESTAMP)`,
                [rideId, driverId, vehicle.id]
            );

            await logRideEvent(
                rideId,
                await getDriverUserId(driverId, connection),
                'application_rejected',
                { driver_id: driverId },
                connection
            );

            await connection.commit();
            return {
                rideId,
                response: 'rejected',
                message: 'Ride rejected. No penalty applied.'
            };
        }

        // ── ACCEPT: conflict check, then primary or backup ──
        const conflict = await findScheduleConflict(connection, driverId, ride, rideId);
        if (conflict) {
            throw {
                status: 400,
                message:
                    `Schedule conflict: you already hold a ${conflict.assignment_type} assignment ` +
                    `at ${conflict.pickup_time} on ${conflict.pickup_date}. ` +
                    `Active assignments must be at least ${CONFLICT_WINDOW_MINUTES} minutes apart.`
            };
        }

        await connection.query(
            `INSERT INTO ride_applications
                (ride_id, driver_id, vehicle_id, response, responded_at)
             VALUES (?, ?, ?, 'accepted', CURRENT_TIMESTAMP)`,
            [rideId, driverId, vehicle.id]
        );

        const [primaryAssignment] = await connection.query(
            `SELECT id FROM ride_assignments
             WHERE ride_id = ?
               AND assignment_type = 'primary'
               AND status IN ('confirmed', 'reconfirmation_pending')
             LIMIT 1`,
            [rideId]
        );

        const driverUserId = await getDriverUserId(driverId, connection);
        const agencyUserId = await getAgencyUserId(ride.agency_id, connection);

        let assignmentResult;

        if (primaryAssignment.length === 0) {
            await connection.query(
                `INSERT INTO ride_assignments
                    (ride_id, driver_id, vehicle_id, assignment_type, status)
                 VALUES (?, ?, ?, 'primary', 'confirmed')`,
                [rideId, driverId, vehicle.id]
            );

            // The ride intentionally stays 'open' until its acceptance
            // deadline. That is what lets later drivers join as backups.
            // The scheduler closes the window and sets 'assigned' later.

            await notifyUser(
                driverUserId,
                {
                    rideId,
                    type: 'ride_update',
                    title: 'Confirmed as primary driver',
                    message: `You are the PRIMARY driver for ${ride.pickup_location} to ${ride.destination}.`
                },
                connection
            );

            await notifyUser(
                agencyUserId,
                {
                    rideId,
                    type: 'ride_update',
                    title: 'Primary driver assigned',
                    message: `A primary driver accepted ride #${rideId}.`
                },
                connection
            );

            await logRideEvent(
                rideId,
                driverUserId,
                'primary_assigned',
                { driver_id: driverId },
                connection
            );

            assignmentResult = {
                role: 'primary',
                status: 'confirmed',
                message: 'You have been assigned as the PRIMARY driver!'
            };
        } else {
            const [backupCount] = await connection.query(
                `SELECT COALESCE(MAX(backup_order), 0) AS max_order
                 FROM ride_assignments
                 WHERE ride_id = ? AND assignment_type = 'backup'`,
                [rideId]
            );

            const nextOrder = Number(backupCount[0].max_order) + 1;

            await connection.query(
                `INSERT INTO ride_assignments
                    (ride_id, driver_id, vehicle_id, assignment_type, backup_order, status)
                 VALUES (?, ?, ?, 'backup', ?, 'confirmed')`,
                [rideId, driverId, vehicle.id, nextOrder]
            );

            await notifyUser(
                driverUserId,
                {
                    rideId,
                    type: 'ride_update',
                    title: `Added as backup driver #${nextOrder}`,
                    message: `You are BACKUP #${nextOrder} for ${ride.pickup_location} to ${ride.destination}.`
                },
                connection
            );

            await logRideEvent(
                rideId,
                driverUserId,
                'backup_assigned',
                { driver_id: driverId, backup_order: nextOrder },
                connection
            );

            assignmentResult = {
                role: 'backup',
                backupOrder: nextOrder,
                status: 'confirmed',
                message: `Primary driver already filled. You are registered as BACKUP driver #${nextOrder}.`
            };
        }

        await connection.commit();
        return { rideId, response: 'accepted', ...assignmentResult };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── ASSIGNMENTS FOR A RIDE ─────────────────────────────────
const getRideAssignments = async (rideId, user) => {
    // Reuse the ride access-control rule (owning agency, approved/assigned driver).
    await rideService.getRideById(rideId, user);

    const [assignments] = await db.query(
        `SELECT ra.*,
                ra.assignment_type AS assignment_role,
                d.full_name AS driver_name,
                d.phone AS driver_phone,
                d.user_id AS driver_user_id,
                v.vehicle_type, v.vehicle_make, v.vehicle_model,
                v.registration_number, v.seating_capacity
         FROM ride_assignments ra
         JOIN drivers d ON ra.driver_id = d.id
         LEFT JOIN vehicles v ON ra.vehicle_id = v.id
         WHERE ra.ride_id = ?
         ORDER BY
            CASE WHEN ra.assignment_type = 'primary' THEN 0 ELSE 1 END,
            ra.backup_order ASC`,
        [rideId]
    );

    const primary = assignments.find(
        (a) =>
            a.assignment_type === 'primary' &&
            ['confirmed', 'reconfirmation_pending'].includes(a.status)
    ) || null;

    const backups = assignments.filter(
        (a) => a.assignment_type === 'backup' && a.status === 'confirmed'
    );

    return {
        rideId: Number(rideId),
        primaryDriver: primary,
        backupDrivers: backups,
        assignments,
        totalBackups: backups.length
    };
};

module.exports = {
    respondToRide,
    getRideAssignments,
    findScheduleConflict
};
