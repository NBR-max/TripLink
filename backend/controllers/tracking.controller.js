// controllers/tracking.controller.js
// HTTP layer for live GPS tracking. Business rules live in the service.

const trackingService = require('../services/tracking.service');
const geocodeService = require('../services/geocode.service');

const postLocation = async (req, res) => {
    try {
        const data = await trackingService.recordLocation(
            req.user.profileId,
            req.params.id,
            req.body
        );
        res.status(201).json({ success: true, data });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('postLocation error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const getTracking = async (req, res) => {
    try {
        const data = await trackingService.getTracking(req.user, req.params.id);
        res.json({ success: true, data });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('getTracking error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const geocodeRide = async (req, res) => {
    try {
        const data = await geocodeService.geocodeRide(req.params.id, { force: true });
        res.json({ success: true, data });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('geocodeRide error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

module.exports = { postLocation, getTracking, geocodeRide };
