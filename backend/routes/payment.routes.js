// routes/payment.routes.js
// Routes for Trip Completion and Payment Tracking.

const express = require('express');
const router = express.Router();
const paymentController = require('../controllers/payment.controller');
const { authenticate, authorize } = require('../middleware/auth.middleware');

// All payment endpoints require authentication
router.use(authenticate);

// ─── AGENCY ROUTES ──────────────────────────────────────────
// Complete ride & enter agreed amount
router.post('/complete/:rideId', authorize('agency'), paymentController.completeTrip);
// Mark payment as 'paid' or 'pending'
router.patch('/:id/status', authorize('agency'), paymentController.updateStatus);
// Payment record for one ride (used by the ride detail page)
router.get('/ride/:rideId', authorize('agency'), paymentController.getRidePayment);
// Agency Payment Management Dashboard
router.get('/agency', authorize('agency'), paymentController.getAgencyPayments);

// ─── DRIVER ROUTES ──────────────────────────────────────────
// Driver presses "Trip completed" -> raises a pending payment demand
router.post('/request/:rideId', authorize('driver'), paymentController.requestCompletion);
// Driver Payment Tracking Dashboard
router.get('/driver', authorize('driver'), paymentController.getDriverPayments);

module.exports = router;
