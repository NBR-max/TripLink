// routes/driver.routes.js
// Routes for Driver profile, vehicle, preferences, and availability.

const express = require('express');
const router = express.Router();
const driverController = require('../controllers/driver.controller');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate);

// Agency review routes. All agencies view the same central driver document set.
router.get('/review', authorize('agency'), driverController.listForAgencyReview);
router.get('/review/:driverId', authorize('agency'), driverController.getReviewProfile);
router.post('/review/:driverId', authorize('agency'), driverController.reviewDocuments);

// Secure document download. Must be declared before the driver-only gate,
// because an agency needs it too. The controller enforces ownership.
router.get(
    '/documents/:documentId/file',
    authorize('driver', 'agency'),
    driverController.downloadDocument
);

// Driver self-service routes
router.use(authorize('driver'));

// Profile & Availability
router.get('/profile', driverController.getProfile);
router.patch('/availability', driverController.updateAvailability);

// Vehicle & Preferences
router.post('/vehicle', driverController.saveVehicle);
router.post('/preferences', driverController.addPreference);
router.post('/preferences/geocode', driverController.geocodePreferences);
router.delete('/preferences/:preferenceId', driverController.deletePreference);

// Documents
router.post('/documents', driverController.uploadDocument);
router.post('/documents/:documentId/ocr', driverController.reprocessDocumentOcr);
router.patch('/documents/:documentId/ocr', driverController.confirmDocumentOcr);

module.exports = router;
