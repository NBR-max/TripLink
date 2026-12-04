// routes/ride.routes.js
// Routes for Ride publishing, matching notifications, and opportunity boards.

const express = require('express');
const router = express.Router();
const rideController = require('../controllers/ride.controller');
const trackingController = require('../controllers/tracking.controller');
const { authenticate, authorize } = require('../middleware/auth.middleware');

// All ride endpoints require authentication
router.use(authenticate);

// ─── AGENCY ROUTES ──────────────────────────────────────────
router.post('/', authorize('agency'), rideController.publishRide);
router.get('/agency', authorize('agency'), rideController.getAgencyRides);

// ─── DRIVER ROUTES ──────────────────────────────────────────
// Module 1: Matching Notifications
router.get('/matching', authorize('driver'), rideController.getDriverMatchingRides);
// Module 2: All Ride Opportunities
router.get('/opportunities', authorize('driver'), rideController.getAllOpenOpportunities);
// Module 3: Last-Minute Ride Opportunities
router.get('/last-minute', authorize('driver'), rideController.getLastMinuteRides);

// Driver Actions
router.post('/:id/respond', authorize('driver'), rideController.respondToRide);
router.post('/:id/cancel', authorize('driver'), rideController.cancelRide);
router.post('/:id/reconfirm', authorize('driver'), rideController.respondToReconfirmation);
router.post('/:id/claim-last-minute', authorize('driver'), rideController.claimLastMinuteRide);

// ─── LIVE GPS TRACKING ──────────────────────────────────────
// The driver posts breadcrumbs; the owning agency and assigned driver read
// the trail. Tracking never changes allocation or payment.
router.post('/:id/location', authorize('driver'), trackingController.postLocation);
router.get('/:id/tracking', trackingController.getTracking);

// ─── SHARED DETAILS & ASSIGNMENTS ROUTE ─────────────────────
router.get('/:id', rideController.getRideById);
router.get('/:id/assignments', rideController.getRideAssignments);
router.post('/:id/geocode', authorize('agency'), trackingController.geocodeRide);

module.exports = router;
