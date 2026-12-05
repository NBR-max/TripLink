// services/cancellation.service.js
// Primary cancellation, backup promotion, reconfirmation, and the
// last-minute board.
//
// Two rules that examiners usually ask about:
//   1. Reconfirmation deadline = min(now + 30 min, pickup - 15 min),
//      with a 5-minute floor. See utils/rules.js.
//   2. A last-minute ride is claimable only until its pickup time.

const db = require('../config/db');
const {
    computeReconfirmationDeadline,
    toSqlDateTime,
    isPastPickup,
    isWithinPickupWindow,
    vehicleRankSql
} = require('../utils/rules');
const { URGENT_PICKUP_WINDOW_MINUTES } = require('../config/constants');
const { logRideEvent } = require('../utils/audit');
const { notifyUser, notifyUsers, getAgencyUserId } = require('../utils/notify');
const { findScheduleConflict } = require('./allocation.service');

const isExpired = (deadline) => {
    if (!deadline) return false;
    return new Date(String(deadline).replace(' ', 'T')) <= new Date();
};

// ─── PROMOTE THE NEXT BACKUP ────────────────────────────────
const promoteNextBackup = async (connection, rideId, actorUserId = null) => {
    const [rides] = await connection.query(
        `SELECT * FROM rides WHERE id = ? FOR UPDATE`,
        [rideId]
    );
    if (rides.length === 0) return null;
    const ride = rides[0];

    const [nextBackups] = await connection.query(
        `SELECT ra.*, d.user_id, d.full_name
         FROM ride_assignments ra
         JOIN drivers d ON ra.driver_id = d.id
         WHERE ra.ride_id = ?
           AND ra.assignment_type = 'backup'
           AND ra.status = 'confirmed'
         ORDER BY ra.backup_order ASC
         LIMIT 1`,
        [rideId]
    );

    if (nextBackups.length > 0) {
        const nextBackup = nextBackups[0];

        // If the pickup moment has already passed, nobody can reconfirm.
        if (isPastPickup(ride.pickup_date, ride.pickup_time)) {
            await connection.query(
                `UPDATE rides SET status = 'expired', cancelled_at = NOW() WHERE id = ?`,
                [rideId]
            );
            await logRideEvent(rideId, actorUserId, 'ride_expired', {
                reason: 'pickup_passed_before_backup_promotion'
            }, connection);
            return { status: 'expired', message: 'Pickup time passed before a backup could be promoted.' };
        }

        const deadline = computeReconfirmationDeadline(
            ride.pickup_date,
            ride.pickup_time
        );

        await connection.query(
            `UPDATE ride_assignments
             SET status = 'reconfirmation_pending',
                 reconfirmation_deadline = ?,
                 reconfirmation_requested_at = NOW()
             WHERE id = ?`,
            [toSqlDateTime(deadline), nextBackup.id]
        );

        await notifyUser(
            nextBackup.user_id,
            {
                rideId,
                type: 'reconfirmation',
                title: 'URGENT: reconfirm this ride',
                message:
                    `You are next in line for ${ride.pickup_location} to ${ride.destination}. ` +
                    `Reconfirm before ${deadline.toLocaleString()}.`
            },
            connection
        );

        const agencyUserId = await getAgencyUserId(ride.agency_id, connection);
        await notifyUser(
            agencyUserId,
            {
                rideId,
                type: 'ride_update',
                title: 'Backup driver contacted',
                message: `Reconfirmation request sent to backup #${nextBackup.backup_order} (${nextBackup.full_name}).`
            },
            connection
        );

        await logRideEvent(rideId, actorUserId, 'reconfirmation_requested', {
            driver_id: nextBackup.driver_id,
            backup_order: nextBackup.backup_order,
            deadline: toSqlDateTime(deadline)
        }, connection);

        return {
            status: 'backup_contacted',
            backupDriverId: nextBackup.driver_id,
            backupOrder: nextBackup.backup_order,
            driverName: nextBackup.full_name,
            deadline: toSqlDateTime(deadline)
        };
    }

    // No backups left: publish to the last-minute board.
    if (isPastPickup(ride.pickup_date, ride.pickup_time)) {
        await connection.query(
            `UPDATE rides SET status = 'expired', cancelled_at = NOW() WHERE id = ?`,
            [rideId]
        );
        return { status: 'expired', message: 'Pickup time passed; ride expired.' };
    }

    await connection.query(
        `UPDATE rides
         SET status = 'open',
             is_last_minute = TRUE,
             acceptance_deadline = TIMESTAMP(pickup_date, pickup_time)
         WHERE id = ?`,
        [rideId]
    );

    const agencyUserId = await getAgencyUserId(ride.agency_id, connection);
    await notifyUser(
        agencyUserId,
        {
            rideId,
            type: 'ride_update',
            title: 'Ride moved to last-minute board',
            message: `All backups were exhausted for ride #${rideId}. It is now on the last-minute board until pickup.`
        },
        connection
    );

    // Broadcast only to drivers this agency has approved, who are available,
    // and whose vehicle can serve the requirement. No global blast.
    const [eligible] = await connection.query(
        `SELECT DISTINCT d.user_id
         FROM drivers d
         JOIN agency_driver_verifications adv
           ON adv.driver_id = d.id
          AND adv.agency_id = ?
          AND adv.status = 'approved'
         JOIN vehicles v ON v.driver_id = d.id AND v.is_active = TRUE
         WHERE d.is_available = TRUE
           AND ${vehicleRankSql('v.vehicle_type')} >= ${vehicleRankSql('?')}
           AND v.seating_capacity >= ?`,
        [ride.agency_id, ride.vehicle_type_required, ride.employee_count]
    );

    await notifyUsers(
        eligible.map((row) => row.user_id),
        {
            rideId,
            type: 'last_minute_ride',
            title: 'Urgent last-minute ride',
            message: `Urgent ride from ${ride.pickup_location} to ${ride.destination} is open until pickup.`
        },
        connection
    );

    await logRideEvent(rideId, actorUserId, 'moved_to_last_minute', {
        eligible_driver_count: eligible.length
    }, connection);

    return {
        status: 'moved_to_last_minute',
        message: 'All backups exhausted. Ride published to the last-minute board.',
        eligibleDriverCount: eligible.length
    };
};

// ─── DRIVER CANCELS THEIR ASSIGNMENT ────────────────────────
const cancelRideByDriver = async (driverId, rideId, reason) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const [assignments] = await connection.query(
            `SELECT * FROM ride_assignments
             WHERE ride_id = ?
               AND driver_id = ?
               AND status IN ('confirmed', 'reconfirmation_pending')
             FOR UPDATE`,
            [rideId, driverId]
        );

        if (assignments.length === 0) {
            throw { status: 400, message: 'No active assignment found for this ride' };
        }

        const assignment = assignments[0];

        await connection.query(
            `UPDATE ride_assignments
             SET status = 'cancelled',
                 cancelled_at = NOW(),
                 cancellation_reason = ?,
                 reconfirmation_deadline = NULL
             WHERE id = ?`,
            [reason || 'Cancelled by driver', assignment.id]
        );

        await logRideEvent(rideId, null, 'assignment_cancelled', {
            driver_id: driverId,
            role: assignment.assignment_type,
            reason: reason || null
        }, connection);

        let result = {
            rideId,
            driverCancelled: driverId,
            role: assignment.assignment_type
        };

        if (assignment.assignment_type === 'primary') {
            result.promotion = await promoteNextBackup(connection, rideId);
        }

        const [rideRows] = await connection.query(
            'SELECT agency_id, pickup_location, destination FROM rides WHERE id = ?',
            [rideId]
        );
        if (rideRows.length) {
            const agencyUserId = await getAgencyUserId(rideRows[0].agency_id, connection);
            await notifyUser(
                agencyUserId,
                {
                    rideId,
                    type: 'cancellation',
                    title: 'Driver cancelled',
                    message:
                        `The ${assignment.assignment_type} driver cancelled ` +
                        `${rideRows[0].pickup_location} to ${rideRows[0].destination}.` +
                        (result.promotion?.status === 'backup_contacted'
                            ? ' The next backup has been contacted.'
                            : ' The ride is now on the last-minute board.')
                },
                connection
            );
        }

        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── BACKUP RECONFIRMS OR DECLINES ──────────────────────────
const respondToReconfirmation = async (driverId, rideId, reconfirmed) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const [pending] = await connection.query(
            `SELECT * FROM ride_assignments
             WHERE ride_id = ?
               AND driver_id = ?
               AND status = 'reconfirmation_pending'
             FOR UPDATE`,
            [rideId, driverId]
        );

        if (pending.length === 0) {
            throw { status: 400, message: 'No pending reconfirmation request found for this ride' };
        }

        const assignment = pending[0];
        const expired = isExpired(assignment.reconfirmation_deadline);

        if (reconfirmed && !expired) {
            await connection.query(
                `UPDATE ride_assignments
                 SET assignment_type = 'primary',
                     status = 'confirmed',
                     backup_order = NULL,
                     reconfirmation_deadline = NULL,
                     reconfirmation_requested_at = NULL
                 WHERE id = ?`,
                [assignment.id]
            );

            // Keep the ride's current window state. If it was still 'open',
            // other drivers may keep joining as backups until the deadline.
            await connection.query(
                `UPDATE rides SET is_last_minute = FALSE WHERE id = ?`,
                [rideId]
            );

            const [driverRows] = await connection.query(
                'SELECT user_id FROM drivers WHERE id = ?',
                [driverId]
            );
            await notifyUser(
                driverRows[0].user_id,
                {
                    rideId,
                    type: 'ride_update',
                    title: 'Promoted to primary driver',
                    message: `You reconfirmed and are now the PRIMARY driver for ride #${rideId}.`
                },
                connection
            );

            const [rideRows] = await connection.query(
                'SELECT agency_id FROM rides WHERE id = ?',
                [rideId]
            );
            const agencyUserId = await getAgencyUserId(rideRows[0].agency_id, connection);
            await notifyUser(
                agencyUserId,
                {
                    rideId,
                    type: 'ride_update',
                    title: 'Replacement driver confirmed',
                    message: `The backup driver reconfirmed and is now primary for ride #${rideId}.`
                },
                connection
            );

            await logRideEvent(rideId, null, 'backup_promoted', {
                driver_id: driverId
            }, connection);

            await connection.commit();
            return {
                rideId,
                status: 'promoted_to_primary',
                message: 'You have reconfirmed and are now the PRIMARY driver!'
            };
        }

        // Declined or timed out.
        await connection.query(
            `UPDATE ride_assignments
             SET status = 'cancelled',
                 cancelled_at = NOW(),
                 cancellation_reason = ?,
                 reconfirmation_deadline = NULL
             WHERE id = ?`,
            [expired ? 'Reconfirmation expired' : 'Reconfirmation declined', assignment.id]
        );

        const cascade = await promoteNextBackup(connection, rideId);

        await connection.commit();
        return {
            rideId,
            status: 'declined',
            message: expired ? 'Reconfirmation expired.' : 'Reconfirmation declined.',
            cascade
        };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── LAST-MINUTE BOARD ──────────────────────────────────────
// Two kinds of ride appear here:
//   1. A true last-minute ride: its primary cancelled and every backup was
//      exhausted. It stays claimable until pickup.
//   2. An urgent normal ride: still open, still unassigned, and its pickup is
//      within URGENT_PICKUP_WINDOW_MINUTES. This is a visibility aid only; the
//      eligibility rules do not change.
const getLastMinuteRides = async (driverId) => {
    const [rides] = await db.query(
        `SELECT r.*, a.company_name AS agency_name, a.phone AS agency_phone,
                ra.response AS my_response,
                CASE
                    WHEN r.is_last_minute = TRUE THEN 'last_minute'
                    ELSE 'pickup_soon'
                END AS urgent_source,
                TIMESTAMPDIFF(
                    MINUTE,
                    NOW(),
                    TIMESTAMP(r.pickup_date, r.pickup_time)
                ) AS minutes_to_pickup
         FROM rides r
         JOIN agencies a ON r.agency_id = a.id
         JOIN agency_driver_verifications adv
           ON adv.agency_id = r.agency_id
          AND adv.driver_id = ?
          AND adv.status = 'approved'
         LEFT JOIN ride_applications ra
           ON ra.ride_id = r.id AND ra.driver_id = ?
         WHERE r.status = 'open'
           AND r.acceptance_deadline > NOW()
           AND TIMESTAMP(r.pickup_date, r.pickup_time) > NOW()
           AND (
                r.is_last_minute = TRUE
                OR (
                    TIMESTAMP(r.pickup_date, r.pickup_time)
                        <= DATE_ADD(NOW(), INTERVAL ? MINUTE)
                    AND NOT EXISTS (
                        SELECT 1 FROM ride_assignments active
                        WHERE active.ride_id = r.id
                          AND active.status IN (
                              'confirmed',
                              'reconfirmation_pending'
                          )
                    )
                )
           )
           AND EXISTS (
               SELECT 1 FROM vehicles v
               WHERE v.driver_id = ?
                 AND v.is_active = TRUE
                 AND ${vehicleRankSql('v.vehicle_type')} >= ${vehicleRankSql('r.vehicle_type_required')}
                 AND v.seating_capacity >= r.employee_count
           )
         ORDER BY r.pickup_date ASC, r.pickup_time ASC`,
        [driverId, driverId, URGENT_PICKUP_WINDOW_MINUTES, driverId]
    );

    return rides;
};

const claimLastMinuteRide = async (driverId, rideId) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const [rides] = await connection.query(
            `SELECT * FROM rides
             WHERE id = ? AND status = 'open'
             FOR UPDATE`,
            [rideId]
        );

        if (rides.length === 0) {
            throw { status: 400, message: 'This ride is no longer available on the last-minute board' };
        }

        const ride = rides[0];

        if (isPastPickup(ride.pickup_date, ride.pickup_time)) {
            await connection.query(
                `UPDATE rides SET status = 'expired', cancelled_at = NOW() WHERE id = ?`,
                [rideId]
            );
            await connection.commit();
            throw { status: 400, message: 'This ride expired at its pickup time' };
        }

        const [windows] = await connection.query(
            `SELECT (acceptance_deadline > NOW()) AS acceptance_open
             FROM rides WHERE id = ?`,
            [rideId]
        );
        if (!Number(windows[0]?.acceptance_open)) {
            throw { status: 400, message: 'The acceptance window for this ride has closed' };
        }

        // A true last-minute ride is always claimable. A normal open ride is
        // claimable here only when nobody is assigned and pickup is close.
        if (!ride.is_last_minute) {
            const [active] = await connection.query(
                `SELECT 1 FROM ride_assignments
                 WHERE ride_id = ?
                   AND status IN ('confirmed', 'reconfirmation_pending')
                 LIMIT 1`,
                [rideId]
            );
            if (active.length > 0) {
                throw { status: 400, message: 'A driver is already assigned to this ride' };
            }
            if (
                !isWithinPickupWindow(
                    ride.pickup_date,
                    ride.pickup_time,
                    URGENT_PICKUP_WINDOW_MINUTES
                )
            ) {
                throw { status: 400, message: 'This ride is not on the last-minute board' };
            }
        }

        const [approval] = await connection.query(
            `SELECT 1 FROM agency_driver_verifications
             WHERE agency_id = ? AND driver_id = ? AND status = 'approved' LIMIT 1`,
            [ride.agency_id, driverId]
        );
        if (approval.length === 0) {
            throw { status: 403, message: 'This agency has not approved you for their rides' };
        }

        const [driverRows] = await connection.query(
            'SELECT id, user_id, is_available FROM drivers WHERE id = ?',
            [driverId]
        );
        if (!driverRows[0].is_available) {
            throw { status: 400, message: 'Set yourself available before claiming rides' };
        }

        const [vehicles] = await connection.query(
            `SELECT id FROM vehicles
             WHERE driver_id = ? AND is_active = TRUE
               AND ${vehicleRankSql('vehicle_type')} >= ${vehicleRankSql('?')}
               AND seating_capacity >= ?
             ORDER BY id ASC LIMIT 1`,
            [driverId, ride.vehicle_type_required, ride.employee_count]
        );
        if (vehicles.length === 0) {
            throw { status: 400, message: 'Your active vehicle cannot serve this ride' };
        }
        const vehicle = vehicles[0];

        const conflict = await findScheduleConflict(connection, driverId, ride, rideId);
        if (conflict) {
            throw {
                status: 400,
                message:
                    `Schedule conflict with your ${conflict.assignment_type} assignment ` +
                    `at ${conflict.pickup_time} on ${conflict.pickup_date}.`
            };
        }

        // Record the acceptance for history (a previous rejection is overwritten).
        await connection.query(
            `INSERT INTO ride_applications
                (ride_id, driver_id, vehicle_id, response, responded_at)
             VALUES (?, ?, ?, 'accepted', CURRENT_TIMESTAMP)
             ON DUPLICATE KEY UPDATE
                response = 'accepted',
                vehicle_id = VALUES(vehicle_id),
                responded_at = CURRENT_TIMESTAMP`,
            [rideId, driverId, vehicle.id]
        );

        // A driver may already have a cancelled (or backup) row for this ride.
        // The unique key is (ride_id, driver_id), so reactivate that row instead
        // of failing with a duplicate-entry error.
        await connection.query(
            `INSERT INTO ride_assignments
                (ride_id, driver_id, vehicle_id, assignment_type, status,
                 backup_order, cancelled_at, cancellation_reason, assigned_at)
             VALUES (?, ?, ?, 'primary', 'confirmed', NULL, NULL, NULL, NOW())
             ON DUPLICATE KEY UPDATE
                vehicle_id = VALUES(vehicle_id),
                assignment_type = 'primary',
                status = 'confirmed',
                backup_order = NULL,
                reconfirmation_deadline = NULL,
                reconfirmation_requested_at = NULL,
                cancelled_at = NULL,
                cancellation_reason = NULL,
                assigned_at = NOW()`,
            [rideId, driverId, vehicle.id]
        );

        await connection.query(
            `UPDATE rides SET status = 'assigned', is_last_minute = FALSE WHERE id = ?`,
            [rideId]
        );

        await notifyUser(
            driverRows[0].user_id,
            {
                rideId,
                type: 'ride_update',
                title: 'Claimed last-minute ride',
                message: `You successfully claimed ride #${rideId} as primary driver.`
            },
            connection
        );

        const [rideRows] = await connection.query(
            'SELECT agency_id FROM rides WHERE id = ?',
            [rideId]
        );
        const agencyUserId = await getAgencyUserId(rideRows[0].agency_id, connection);
        await notifyUser(
            agencyUserId,
            {
                rideId,
                type: 'ride_update',
                title: 'Last-minute ride recovered',
                message: `Ride #${rideId} was claimed by a replacement driver.`
            },
            connection
        );

        await logRideEvent(rideId, driverRows[0].user_id, 'last_minute_claimed', {
            driver_id: driverId
        }, connection);

        await connection.commit();

        return {
            rideId,
            status: 'claimed',
            message: 'You have successfully claimed this urgent ride as primary driver!'
        };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── SCHEDULER ENTRY POINTS ─────────────────────────────────
const expireOverdueReconfirmations = async () => {
    const [rows] = await db.query(
        `SELECT id, ride_id, driver_id
         FROM ride_assignments
         WHERE status = 'reconfirmation_pending'
           AND reconfirmation_deadline IS NOT NULL
           AND reconfirmation_deadline <= NOW()`
    );

    let processed = 0;
    for (const row of rows) {
        const connection = await db.getConnection();
        try {
            await connection.beginTransaction();

            const [locked] = await connection.query(
                `SELECT * FROM ride_assignments
                 WHERE id = ? AND status = 'reconfirmation_pending'
                 FOR UPDATE`,
                [row.id]
            );

            if (locked.length === 0) {
                await connection.rollback();
                continue;
            }

            if (!isExpired(locked[0].reconfirmation_deadline)) {
                await connection.rollback();
                continue;
            }

            await connection.query(
                `UPDATE ride_assignments
                 SET status = 'cancelled',
                     cancelled_at = NOW(),
                     cancellation_reason = 'Reconfirmation expired',
                     reconfirmation_deadline = NULL
                 WHERE id = ?`,
                [row.id]
            );

            await promoteNextBackup(connection, row.ride_id);
            await connection.commit();
            processed += 1;
        } catch (error) {
            await connection.rollback();
            console.error('expireOverdueReconfirmations row error:', error.message);
        } finally {
            connection.release();
        }
    }

    return processed;
};

const expireStaleOpenRides = async () => {
    // When the acceptance window closes:
    //   - a ride WITH an active primary becomes 'assigned'
    //   - a ride WITHOUT one expires
    // A last-minute ride also expires at pickup time.
    const [rows] = await db.query(
        `SELECT r.id, r.agency_id, r.is_last_minute,
                TIMESTAMP(r.pickup_date, r.pickup_time) <= NOW() AS pickup_passed,
                EXISTS (
                    SELECT 1 FROM ride_assignments ra
                    WHERE ra.ride_id = r.id
                      AND ra.assignment_type = 'primary'
                      AND ra.status IN ('confirmed', 'reconfirmation_pending')
                ) AS has_primary
         FROM rides r
         WHERE r.status = 'open'
           AND (
                r.acceptance_deadline <= NOW()
             OR TIMESTAMP(r.pickup_date, r.pickup_time) <= NOW()
           )`
    );

    let processed = 0;
    for (const ride of rows) {
        const passed = Boolean(Number(ride.pickup_passed));

        if (ride.has_primary) {
            await db.query(
                `UPDATE rides SET status = 'assigned'
                 WHERE id = ? AND status = 'open'`,
                [ride.id]
            );
            await logRideEvent(ride.id, null, 'acceptance_window_closed', {
                primary_assigned: true
            });
        } else {
            await db.query(
                `UPDATE rides SET status = 'expired', cancelled_at = NOW()
                 WHERE id = ? AND status = 'open'`,
                [ride.id]
            );
            await logRideEvent(ride.id, null, 'ride_expired', {
                reason: passed
                    ? 'pickup_time_reached_without_assignment'
                    : 'acceptance_deadline_passed_without_primary'
            });
        }
        processed += 1;
    }
    return processed;
};

const markPickupsInProgress = async () => {
    const [rows] = await db.query(
        `SELECT id FROM rides
         WHERE status = 'assigned'
           AND TIMESTAMP(pickup_date, pickup_time) <= NOW()`
    );

    for (const ride of rows) {
        await db.query(
            `UPDATE rides SET status = 'in_progress' WHERE id = ? AND status = 'assigned'`,
            [ride.id]
        );
        await logRideEvent(ride.id, null, 'ride_in_progress', {});
    }

    return rows.length;
};

// If a ride says "assigned" but has no active primary (e.g. a crash between
// two statements), repair it by promoting a backup or re-opening it.
const recoverOrphanedAssignments = async () => {
    const [rows] = await db.query(
        `SELECT r.id
         FROM rides r
         WHERE r.status IN ('assigned', 'in_progress')
           AND NOT EXISTS (
               SELECT 1 FROM ride_assignments ra
               WHERE ra.ride_id = r.id
                 AND ra.assignment_type = 'primary'
                 AND ra.status IN ('confirmed', 'reconfirmation_pending')
           )`
    );

    let processed = 0;
    for (const row of rows) {
        const connection = await db.getConnection();
        try {
            await connection.beginTransaction();
            await connection.query('SELECT id FROM rides WHERE id = ? FOR UPDATE', [row.id]);
            await promoteNextBackup(connection, row.id);
            await connection.commit();
            processed += 1;
        } catch (error) {
            await connection.rollback();
            console.error('recoverOrphanedAssignments row error:', error.message);
        } finally {
            connection.release();
        }
    }
    return processed;
};

module.exports = {
    cancelRideByDriver,
    respondToReconfirmation,
    getLastMinuteRides,
    claimLastMinuteRide,
    promoteNextBackup,
    expireOverdueReconfirmations,
    expireStaleOpenRides,
    markPickupsInProgress,
    recoverOrphanedAssignments
};
