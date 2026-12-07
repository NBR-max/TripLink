// controllers/ride.controller.js
// Handles HTTP requests for Ride publishing, matching notifications, and opportunity boards.

const rideService = require('../services/ride.service');
const allocationService = require('../services/allocation.service');
const cancellationService = require('../services/cancellation.service');
const realtime = require('../realtime/hub');

// ─── PUBLISH RIDE (Agency only) ─────────────────────────────
const publishRide = async (req, res) => {
    try {
        const agencyId = req.user.profileId;
        const {
            pickup_location,
            destination,
            pickup_date,
            pickup_time,
            vehicle_type_required,
            employee_count,
            acceptance_deadline
        } = req.body;

        // Validation for required fields
        if (!pickup_location || !destination || !pickup_date || !pickup_time || !vehicle_type_required || !employee_count || !acceptance_deadline) {
            return res.status(400).json({
                success: false,
                message: 'Missing required ride fields: pickup_location, destination, pickup_date, pickup_time, vehicle_type_required, employee_count, acceptance_deadline'
            });
        }

        const validVehicleTypes = ['sedan', 'suv', 'hatchback', 'van', 'mini_bus'];
        if (!validVehicleTypes.includes(vehicle_type_required.toLowerCase())) {
            return res.status(400).json({
                success: false,
                message: `Invalid vehicle_type_required. Must be one of: ${validVehicleTypes.join(', ')}`
            });
        }

        const result = await rideService.publishRide(agencyId, {
            ...req.body,
            vehicle_type_required: vehicle_type_required.toLowerCase()
        });

        // Tell every connected driver to re-check their boards. The event
        // carries only the ride id; eligibility is still decided by REST.
        realtime.broadcastRole('driver', 'ride:update', {
            rideId: Number(result.rideId),
            reason: 'published'
        });

        const areaNote = result.areaMatchedCount > 0
            ? ` (${result.areaMatchedCount} by saved GPS area)`
            : '';

        res.status(201).json({
            success: true,
            message: `Ride published successfully! Notified ${result.matchingDriverCount} matching driver(s)${areaNote}.`,
            data: result
        });

    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('publishRide error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── GET AGENCY RIDES (Agency only) ─────────────────────────
const getAgencyRides = async (req, res) => {
    try {
        const agencyId = req.user.profileId;
        const { status } = req.query;

        const rides = await rideService.getAgencyRides(agencyId, status);

        res.status(200).json({
            success: true,
            data: rides
        });
    } catch (error) {
        console.error('getAgencyRides error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── GET DRIVER MATCHING NOTIFICATIONS (Driver only) ─────────
// Module 1: My Matching Notifications
const getDriverMatchingRides = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const rides = await rideService.getDriverMatchingRides(driverId);

        res.status(200).json({
            success: true,
            count: rides.length,
            data: rides
        });
    } catch (error) {
        console.error('getDriverMatchingRides error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── GET ALL RIDE OPPORTUNITIES (Driver only) ────────────────
// Module 2: All Ride Opportunities
const getAllOpenOpportunities = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const rides = await rideService.getAllOpenOpportunities(driverId);

        res.status(200).json({
            success: true,
            count: rides.length,
            data: rides
        });
    } catch (error) {
        console.error('getAllOpenOpportunities error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── GET RIDE BY ID (Both roles) ────────────────────────────
const getRideById = async (req, res) => {
    try {
        const rideId = req.params.id;
        const ride = await rideService.getRideById(rideId, req.user);

        res.status(200).json({
            success: true,
            data: ride
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('getRideById error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── RESPOND TO RIDE (Driver accepts or rejects) ────────────
const respondToRide = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const rideId = req.params.id;
        const { response } = req.body;

        if (!response) {
            return res.status(400).json({
                success: false,
                message: "response ('accepted' or 'rejected') is required"
            });
        }

        const result = await allocationService.respondToRide(driverId, rideId, response.toLowerCase());
        realtime.emitRideUpdate(rideId, 'response').catch(() => {});

        res.status(200).json({
            success: true,
            message: result.message,
            data: result
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('respondToRide error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── GET RIDE ASSIGNMENTS (Primary & Backup status) ─────────
const getRideAssignments = async (req, res) => {
    try {
        const rideId = req.params.id;
        const data = await allocationService.getRideAssignments(rideId, req.user);

        res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('getRideAssignments error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── CANCEL RIDE (Driver cancels their assignment) ──────────
const cancelRide = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const rideId = req.params.id;
        const { reason } = req.body;

        const result = await cancellationService.cancelRideByDriver(driverId, rideId, reason);
        realtime.emitRideUpdate(rideId, 'cancellation').catch(() => {});

        res.status(200).json({
            success: true,
            message: 'Ride assignment cancelled successfully',
            data: result
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('cancelRide error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── RECONFIRM RIDE (Backup accepts or rejects promotion) ────
const respondToReconfirmation = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const rideId = req.params.id;
        const { reconfirmed } = req.body;

        if (reconfirmed === undefined) {
            return res.status(400).json({
                success: false,
                message: 'reconfirmed boolean field is required'
            });
        }

        const result = await cancellationService.respondToReconfirmation(driverId, rideId, Boolean(reconfirmed));
        realtime.emitRideUpdate(rideId, 'reconfirmation').catch(() => {});

        res.status(200).json({
            success: true,
            message: result.message,
            data: result
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('respondToReconfirmation error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── GET LAST-MINUTE RIDES (Module 3) ───────────────────────
const getLastMinuteRides = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const rides = await cancellationService.getLastMinuteRides(driverId);

        res.status(200).json({
            success: true,
            count: rides.length,
            data: rides
        });
    } catch (error) {
        console.error('getLastMinuteRides error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── CLAIM LAST-MINUTE RIDE ─────────────────────────────────
const claimLastMinuteRide = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const rideId = req.params.id;

        const result = await cancellationService.claimLastMinuteRide(driverId, rideId);
        realtime.emitRideUpdate(rideId, 'last_minute_claimed').catch(() => {});

        res.status(200).json({
            success: true,
            message: result.message,
            data: result
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('claimLastMinuteRide error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

module.exports = {
    publishRide,
    getAgencyRides,
    getDriverMatchingRides,
    getAllOpenOpportunities,
    getRideById,
    respondToRide,
    getRideAssignments,
    cancelRide,
    respondToReconfirmation,
    getLastMinuteRides,
    claimLastMinuteRide
};
