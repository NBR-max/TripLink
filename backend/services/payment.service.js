// services/payment.service.js
// Trip completion and payment TRACKING.
// There is no payment gateway: an agency records that it paid externally.
//
// Rules enforced here:
//   - Only the owning agency can complete its ride.
//   - A ride needs an active primary driver to be completed.
//   - Completing creates one payment row per (ride, driver).
//   - Once a payment is marked paid, its amount is locked.
//   - A paid payment cannot be moved back to pending.

const db = require('../config/db');
const { logRideEvent } = require('../utils/audit');
const { notifyUser, getAgencyUserId } = require('../utils/notify');

// ─── COMPLETE TRIP ──────────────────────────────────────────
const completeTripAndRecordPayment = async (agencyId, rideId, tripAmount, notes) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const [rides] = await connection.query(
            `SELECT * FROM rides WHERE id = ? AND agency_id = ? FOR UPDATE`,
            [rideId, agencyId]
        );

        if (rides.length === 0) {
            throw { status: 404, message: 'Ride not found or does not belong to your agency' };
        }

        const ride = rides[0];

        // 'open' is allowed when a primary is already assigned but the
        // acceptance window has not closed yet.
        if (!['open', 'assigned', 'in_progress', 'completed'].includes(ride.status)) {
            throw {
                status: 400,
                message: 'Only a ride with an assigned driver can be completed'
            };
        }

        const [assignments] = await connection.query(
            `SELECT ra.*, d.user_id AS driver_user_id, d.full_name
             FROM ride_assignments ra
             JOIN drivers d ON ra.driver_id = d.id
             WHERE ra.ride_id = ?
               AND ra.assignment_type = 'primary'
               AND ra.status IN ('confirmed', 'reconfirmation_pending', 'completed')
             ORDER BY ra.id DESC
             LIMIT 1`,
            [rideId]
        );

        if (assignments.length === 0) {
            throw { status: 400, message: 'Cannot complete trip: no primary driver is assigned' };
        }

        const primaryDriver = assignments[0];

        const finalAmount =
            tripAmount === undefined || tripAmount === null || tripAmount === ''
                ? ride.expected_amount
                : Number(tripAmount);

        if (finalAmount === null || Number.isNaN(finalAmount) || finalAmount < 0) {
            throw { status: 400, message: 'A valid non-negative trip amount is required' };
        }

        // Amount lock: if this payment is already paid, refuse to change it.
        const [existingPayments] = await connection.query(
            `SELECT id, payment_status, trip_amount
             FROM payments WHERE ride_id = ? AND driver_id = ? FOR UPDATE`,
            [rideId, primaryDriver.driver_id]
        );

        if (existingPayments.length > 0 && existingPayments[0].payment_status === 'paid') {
            throw {
                status: 400,
                message: 'This payment is already paid. The amount is locked and cannot be changed.'
            };
        }

        await connection.query(
            `UPDATE rides
             SET status = 'completed',
                 completed_at = COALESCE(completed_at, NOW())
             WHERE id = ?`,
            [rideId]
        );

        await connection.query(
            `UPDATE ride_assignments SET status = 'completed' WHERE id = ?`,
            [primaryDriver.id]
        );

        // The trip is over, so no backup is needed any more.
        await connection.query(
            `UPDATE ride_assignments
             SET status = 'cancelled',
                 cancelled_at = NOW(),
                 cancellation_reason = 'Trip completed'
             WHERE ride_id = ?
               AND assignment_type = 'backup'
               AND status IN ('confirmed', 'reconfirmation_pending')`,
            [rideId]
        );

        let paymentId;
        if (existingPayments.length > 0) {
            paymentId = existingPayments[0].id;
            await connection.query(
                `UPDATE payments SET trip_amount = ?, notes = ? WHERE id = ?`,
                [finalAmount, notes || null, paymentId]
            );
        } else {
            const [paymentRes] = await connection.query(
                `INSERT INTO payments
                    (ride_id, agency_id, driver_id, trip_amount, payment_status,
                     requested_by, requested_at, notes)
                 VALUES (?, ?, ?, ?, 'pending', 'agency', NOW(), ?)`,
                [rideId, agencyId, primaryDriver.driver_id, finalAmount, notes || null]
            );
            paymentId = paymentRes.insertId;
        }

        await notifyUser(primaryDriver.driver_user_id, {
            rideId,
            type: 'payment_update',
            title: 'Trip completed — payment pending',
            message:
                `Trip #${rideId} from ${ride.pickup_location} to ${ride.destination} ` +
                `is completed. INR ${finalAmount} is pending settlement.`
        }, connection);

        await logRideEvent(rideId, null, 'ride_completed', {
            driver_id: primaryDriver.driver_id,
            amount: finalAmount,
            payment_id: paymentId
        }, connection);

        await connection.commit();

        return {
            paymentId,
            rideId,
            driverId: primaryDriver.driver_id,
            driverName: primaryDriver.full_name,
            tripAmount: finalAmount,
            paymentStatus: 'pending',
            notes: notes || null
        };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── DRIVER RAISES A PAYMENT DEMAND ─────────────────────────
// The driver pressed "Trip completed" in the app. This does NOT mark the
// ride completed and does NOT move money. It creates (or updates) a pending
// payment record and asks the agency to confirm the amount and settle.
const requestTripCompletion = async (driverId, rideId, proposedAmount, notes) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const [rides] = await connection.query(
            `SELECT * FROM rides WHERE id = ? FOR UPDATE`,
            [rideId]
        );
        if (rides.length === 0) {
            throw { status: 404, message: 'Ride not found' };
        }
        const ride = rides[0];

        // 'open' is allowed when the primary is already assigned but the
        // acceptance window has not closed yet. This mirrors the agency rule.
        if (!['open', 'assigned', 'in_progress'].includes(ride.status)) {
            throw {
                status: 400,
                message: 'Only a ride with an assigned driver can be marked complete'
            };
        }

        const [assignments] = await connection.query(
            `SELECT ra.*, d.full_name, d.user_id AS driver_user_id
             FROM ride_assignments ra
             JOIN drivers d ON ra.driver_id = d.id
             WHERE ra.ride_id = ?
               AND ra.driver_id = ?
               AND ra.assignment_type = 'primary'
               AND ra.status IN ('confirmed', 'reconfirmation_pending')
             ORDER BY ra.id DESC
             LIMIT 1`,
            [rideId, driverId]
        );

        if (assignments.length === 0) {
            throw {
                status: 403,
                message: 'Only the primary driver can mark this trip complete'
            };
        }

        const primary = assignments[0];
        const amount =
            proposedAmount === undefined || proposedAmount === null || proposedAmount === ''
                ? ride.expected_amount
                : Number(proposedAmount);

        if (amount === null || !Number.isFinite(amount) || amount < 0) {
            throw { status: 400, message: 'A valid non-negative amount is required' };
        }

        const [existing] = await connection.query(
            `SELECT * FROM payments
             WHERE ride_id = ? AND driver_id = ?
             FOR UPDATE`,
            [rideId, driverId]
        );

        let paymentId;
        if (existing.length > 0) {
            if (existing[0].payment_status === 'paid') {
                throw {
                    status: 400,
                    message: 'This payment is already paid. The amount is locked.'
                };
            }
            paymentId = existing[0].id;
            await connection.query(
                `UPDATE payments
                 SET trip_amount = ?,
                     notes = COALESCE(?, notes),
                     requested_by = 'driver',
                     requested_at = NOW()
                 WHERE id = ?`,
                [amount, notes || null, paymentId]
            );
        } else {
            const [result] = await connection.query(
                `INSERT INTO payments
                    (ride_id, agency_id, driver_id, trip_amount, payment_status,
                     requested_by, requested_at, notes)
                 VALUES (?, ?, ?, ?, 'pending', 'driver', NOW(), ?)`,
                [rideId, ride.agency_id, driverId, amount, notes || null]
            );
            paymentId = result.insertId;
        }

        await connection.query(
            `UPDATE rides
             SET completion_requested_at = COALESCE(completion_requested_at, NOW())
             WHERE id = ?`,
            [rideId]
        );

        const agencyUserId = await getAgencyUserId(ride.agency_id, connection);
        if (agencyUserId) {
            await notifyUser(agencyUserId, {
                rideId,
                type: 'payment_update',
                title: 'Driver marked the trip completed',
                message:
                    `${primary.full_name} marked trip #${rideId} complete and requested ` +
                    `INR ${amount}. Review the amount and settle the payment.`
            }, connection);
        }

        await logRideEvent(rideId, primary.driver_user_id, 'completion_requested', {
            driver_id: driverId,
            amount,
            payment_id: paymentId
        }, connection);

        await connection.commit();

        return {
            paymentId,
            rideId: Number(rideId),
            driverId: Number(driverId),
            driverName: primary.full_name,
            tripAmount: amount,
            paymentStatus: 'pending',
            requestedBy: 'driver'
        };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── PAYMENT FOR ONE RIDE (agency) ──────────────────────────
const getPaymentForRide = async (agencyId, rideId) => {
    const [rows] = await db.query(
        `SELECT p.*, d.full_name AS driver_name
         FROM payments p
         JOIN drivers d ON p.driver_id = d.id
         WHERE p.ride_id = ? AND p.agency_id = ?
         ORDER BY p.id DESC
         LIMIT 1`,
        [rideId, agencyId]
    );
    return rows[0] || null;
};

// ─── UPDATE PAYMENT STATUS ──────────────────────────────────
const updatePaymentStatus = async (agencyId, paymentId, paymentStatus) => {
    if (!['pending', 'paid'].includes(paymentStatus)) {
        throw { status: 400, message: "paymentStatus must be 'pending' or 'paid'" };
    }

    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const [payments] = await connection.query(
            `SELECT p.*, d.user_id AS driver_user_id, a.company_name,
                    r.pickup_location, r.destination
             FROM payments p
             JOIN drivers d ON p.driver_id = d.id
             JOIN agencies a ON p.agency_id = a.id
             JOIN rides r ON p.ride_id = r.id
             WHERE p.id = ? AND p.agency_id = ?
             FOR UPDATE`,
            [paymentId, agencyId]
        );

        if (payments.length === 0) {
            throw { status: 404, message: 'Payment record not found or access denied' };
        }

        const payment = payments[0];

        if (payment.payment_status === 'paid' && paymentStatus === 'pending') {
            throw {
                status: 400,
                message: 'A paid record cannot be reverted. Its amount is locked.'
            };
        }

        const isPaid = paymentStatus === 'paid';

        await connection.query(
            `UPDATE payments SET payment_status = ?, paid_at = ? WHERE id = ?`,
            [paymentStatus, isPaid ? new Date() : null, paymentId]
        );

        if (isPaid) {
            await notifyUser(payment.driver_user_id, {
                rideId: payment.ride_id,
                type: 'payment_update',
                title: 'Payment received',
                message:
                    `${payment.company_name} marked INR ${payment.trip_amount} ` +
                    `for trip #${payment.ride_id} as paid.`
            }, connection);

            await logRideEvent(payment.ride_id, null, 'payment_paid', {
                payment_id: paymentId,
                amount: payment.trip_amount
            }, connection);
        }

        await connection.commit();

        return {
            paymentId,
            rideId: payment.ride_id,
            paymentStatus,
            paidAt: isPaid ? new Date() : null,
            amount: payment.trip_amount
        };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── DRIVER DASHBOARD ───────────────────────────────────────
const getDriverPaymentDashboard = async (driverId) => {
    const [summary] = await db.query(
        `SELECT
            COALESCE(SUM(trip_amount), 0) AS total_amount,
            COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN trip_amount ELSE 0 END), 0) AS paid_amount,
            COALESCE(SUM(CASE WHEN payment_status = 'pending' THEN trip_amount ELSE 0 END), 0) AS pending_amount,
            COUNT(*) AS total_trips
         FROM payments
         WHERE driver_id = ?`,
        [driverId]
    );

    const [agencySummary] = await db.query(
        `SELECT
            a.id AS agency_id,
            a.company_name,
            a.phone AS agency_phone,
            COUNT(p.id) AS trips_count,
            COALESCE(SUM(p.trip_amount), 0) AS total_amount,
            COALESCE(SUM(CASE WHEN p.payment_status = 'paid' THEN p.trip_amount ELSE 0 END), 0) AS paid_amount,
            COALESCE(SUM(CASE WHEN p.payment_status = 'pending' THEN p.trip_amount ELSE 0 END), 0) AS pending_amount
         FROM payments p
         JOIN agencies a ON p.agency_id = a.id
         WHERE p.driver_id = ?
         GROUP BY a.id, a.company_name, a.phone
         ORDER BY total_amount DESC`,
        [driverId]
    );

    const [tripHistory] = await db.query(
        `SELECT
            p.id AS payment_id,
            p.ride_id,
            r.pickup_location,
            r.destination,
            r.pickup_date,
            r.pickup_time,
            a.company_name AS agency_name,
            p.trip_amount,
            p.payment_status,
            p.requested_by,
            p.requested_at,
            p.paid_at,
            p.notes,
            p.created_at AS completed_at
         FROM payments p
         JOIN rides r ON p.ride_id = r.id
         JOIN agencies a ON p.agency_id = a.id
         WHERE p.driver_id = ?
         ORDER BY p.created_at DESC`,
        [driverId]
    );

    const metrics = {
        ...summary[0],
        // Friendly aliases used by the dashboard cards.
        total_earned: summary[0].paid_amount,
        total_paid: summary[0].paid_amount,
        total_pending: summary[0].pending_amount
    };

    return { metrics, agencySummary, tripHistory, payments: tripHistory };
};

// ─── AGENCY DASHBOARD ───────────────────────────────────────
const getAgencyPaymentDashboard = async (agencyId, statusFilter) => {
    const [summary] = await db.query(
        `SELECT
            COALESCE(SUM(trip_amount), 0) AS total_billed_amount,
            COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN trip_amount ELSE 0 END), 0) AS total_paid_amount,
            COALESCE(SUM(CASE WHEN payment_status = 'pending' THEN trip_amount ELSE 0 END), 0) AS total_pending_amount,
            COUNT(*) AS total_completed_rides
         FROM payments
         WHERE agency_id = ?`,
        [agencyId]
    );

    const [driverSummary] = await db.query(
        `SELECT
            d.id AS driver_id,
            d.full_name AS driver_name,
            d.phone AS driver_phone,
            COUNT(p.id) AS trips_count,
            COALESCE(SUM(p.trip_amount), 0) AS total_amount,
            COALESCE(SUM(CASE WHEN p.payment_status = 'paid' THEN p.trip_amount ELSE 0 END), 0) AS paid_amount,
            COALESCE(SUM(CASE WHEN p.payment_status = 'pending' THEN p.trip_amount ELSE 0 END), 0) AS pending_amount
         FROM payments p
         JOIN drivers d ON p.driver_id = d.id
         WHERE p.agency_id = ?
         GROUP BY d.id, d.full_name, d.phone
         ORDER BY total_amount DESC`,
        [agencyId]
    );

    let historySql = `
        SELECT
            p.id AS payment_id,
            p.ride_id,
            d.full_name AS driver_name,
            d.phone AS driver_phone,
            r.pickup_location,
            r.destination,
            r.pickup_date,
            r.pickup_time,
            p.trip_amount,
            p.payment_status,
            p.requested_by,
            p.requested_at,
            p.paid_at,
            p.notes,
            p.created_at
         FROM payments p
         JOIN drivers d ON p.driver_id = d.id
         JOIN rides r ON p.ride_id = r.id
         WHERE p.agency_id = ?`;
    const params = [agencyId];

    if (statusFilter && ['pending', 'paid'].includes(statusFilter)) {
        historySql += ` AND p.payment_status = ?`;
        params.push(statusFilter);
    }

    historySql += ` ORDER BY p.created_at DESC`;

    const [paymentHistory] = await db.query(historySql, params);

    return {
        metrics: {
            ...summary[0],
            total_trips: summary[0].total_completed_rides
        },
        driverSummary,
        paymentHistory,
        payments: paymentHistory
    };
};

module.exports = {
    completeTripAndRecordPayment,
    requestTripCompletion,
    getPaymentForRide,
    updatePaymentStatus,
    getDriverPaymentDashboard,
    getAgencyPaymentDashboard
};
