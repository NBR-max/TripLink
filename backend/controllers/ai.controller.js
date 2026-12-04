const aiService = require('../services/ai.service');
const { VEHICLE_TYPES } = require('../config/constants');

// A driver can view an advisory score for their own profile only.
const getMyRideCompatibility = async (req, res) => {
    try {
        const data = await aiService.getCompatibilityForDriver(req.params.rideId, req.user.profileId);
        res.status(200).json({ success: true, data });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('getMyRideCompatibility error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// Advisory travel-time estimate for one ride (agency owner or approved driver).
const getRideEta = async (req, res) => {
    try {
        const data = await aiService.getRideEta(req.params.rideId, req.user);
        res.status(200).json({ success: true, data });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('getRideEta error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// Historical data is queried only for the authenticated agency.
const getDemandForecast = async (req, res) => {
    const required = ['pickup_date', 'pickup_time', 'pickup_location', 'destination', 'vehicle_type_required'];
    const missing = required.filter(field => !req.body[field]);
    if (missing.length > 0) {
        return res.status(400).json({
            success: false,
            message: `Missing forecast fields: ${missing.join(', ')}`
        });
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.body.pickup_date))) {
        return res.status(400).json({
            success: false,
            message: 'pickup_date must use YYYY-MM-DD'
        });
    }
    if (!/^\d{2}:\d{2}(:\d{2})?$/.test(String(req.body.pickup_time))) {
        return res.status(400).json({
            success: false,
            message: 'pickup_time must use HH:MM or HH:MM:SS'
        });
    }
    if (!VEHICLE_TYPES.includes(req.body.vehicle_type_required)) {
        return res.status(400).json({
            success: false,
            message: `vehicle_type_required must be one of: ${VEHICLE_TYPES.join(', ')}`
        });
    }

    try {
        const data = await aiService.getDemandForecast(req.user.profileId, req.body);
        res.status(200).json({ success: true, data });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('getDemandForecast error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

module.exports = { getMyRideCompatibility, getRideEta, getDemandForecast };
