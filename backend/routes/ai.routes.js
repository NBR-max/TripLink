const express = require('express');
const router = express.Router();
const aiController = require('../controllers/ai.controller');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate);
router.get('/rides/:rideId/compatibility', authorize('driver'), aiController.getMyRideCompatibility);
router.get('/rides/:rideId/eta', aiController.getRideEta);
router.post('/demand/forecast', authorize('agency'), aiController.getDemandForecast);

module.exports = router;
