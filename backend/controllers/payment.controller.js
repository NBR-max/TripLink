// controllers/payment.controller.js
// Handles HTTP requests for Trip Completion and Payment Tracking.

const paymentService = require('../services/payment.service');
const realtime = require('../realtime/hub');

// ─── COMPLETE TRIP (Agency only) ────────────────────────────
const completeTrip = async (req, res) => {
    try {
        const agencyId = req.user.profileId;
        const rideId = req.params.rideId;
        const { trip_amount, notes } = req.body;

        const result = await paymentService.completeTripAndRecordPayment(
            agencyId,
            rideId,
            trip_amount,
            notes
        );
        realtime.emitRideUpdate(rideId, 'trip_completed').catch(() => {});

        res.status(200).json({
            success: true,
            message: 'Trip marked as completed and payment recorded as Pending',
            data: result
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('completeTrip error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── DRIVER MARKS TRIP COMPLETE (payment demand) ────────────
const requestCompletion = async (req, res) => {
    try {
        const data = await paymentService.requestTripCompletion(
            req.user.profileId,
            req.params.rideId,
            req.body.trip_amount,
            req.body.notes
        );
        realtime.emitRideUpdate(req.params.rideId, 'completion_requested').catch(() => {});

        res.status(201).json({
            success: true,
            message: 'Trip completion sent to the agency. The payment is pending their confirmation.',
            data
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('requestCompletion error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── PAYMENT FOR ONE RIDE (Agency only) ─────────────────────
const getRidePayment = async (req, res) => {
    try {
        const data = await paymentService.getPaymentForRide(
            req.user.profileId,
            req.params.rideId
        );
        res.json({ success: true, data });
    } catch (error) {
        console.error('getRidePayment error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── UPDATE PAYMENT STATUS (Agency only) ────────────────────
const updateStatus = async (req, res) => {
    try {
        const agencyId = req.user.profileId;
        const paymentId = req.params.id;
        // Accept both names so the API stays friendly to older clients.
        const payment_status = req.body.payment_status || req.body.status;

        if (!payment_status) {
            return res.status(400).json({
                success: false,
                message: "payment_status field ('pending' or 'paid') is required"
            });
        }

        const result = await paymentService.updatePaymentStatus(
            agencyId,
            paymentId,
            String(payment_status).toLowerCase()
        );
        realtime.emitRideUpdate(result.rideId, 'payment_status').catch(() => {});

        res.status(200).json({
            success: true,
            message: `Payment status updated to ${result.paymentStatus.toUpperCase()}`,
            data: result
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('updateStatus error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── DRIVER PAYMENT DASHBOARD (Driver only) ─────────────────
// Module 4: Payment Tracking
const getDriverPayments = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const data = await paymentService.getDriverPaymentDashboard(driverId);

        res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        console.error('getDriverPayments error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── AGENCY PAYMENT DASHBOARD (Agency only) ─────────────────
// Module 4: Payment Management
const getAgencyPayments = async (req, res) => {
    try {
        const agencyId = req.user.profileId;
        const { status } = req.query;

        const data = await paymentService.getAgencyPaymentDashboard(agencyId, status);

        res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        console.error('getAgencyPayments error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

module.exports = {
    completeTrip,
    requestCompletion,
    getRidePayment,
    updateStatus,
    getDriverPayments,
    getAgencyPayments
};
