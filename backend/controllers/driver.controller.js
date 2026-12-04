// controllers/driver.controller.js
// Handles HTTP requests for driver profile, vehicle, preferences, and availability.

const driverService = require('../services/driver.service');
const aiService = require('../services/ai.service');
const realtime = require('../realtime/hub');
const crypto = require('crypto');
const fs = require('fs/promises');
const { createReadStream } = require('fs');
const path = require('path');
const {
    DOCUMENT_TYPES,
    ALLOWED_DOCUMENT_MIME_TYPES,
    MAX_DOCUMENT_BYTES
} = require('../config/constants');

// ─── GET PROFILE ────────────────────────────────────────────
const getProfile = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const profile = await driverService.getDriverProfile(driverId);

        res.status(200).json({
            success: true,
            data: profile
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('getProfile error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── TOGGLE AVAILABILITY ────────────────────────────────────
const updateAvailability = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const { is_available } = req.body;

        if (is_available === undefined) {
            return res.status(400).json({
                success: false,
                message: 'is_available boolean field is required'
            });
        }

        const result = await driverService.setAvailability(driverId, is_available);

        res.status(200).json({
            success: true,
            message: `Availability updated to ${result.isAvailable ? 'Available' : 'Offline'}`,
            data: result
        });
    } catch (error) {
        console.error('updateAvailability error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── SAVE / UPDATE VEHICLE ──────────────────────────────────
const saveVehicle = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const { vehicle_type, vehicle_make, vehicle_model, vehicle_year, registration_number, seating_capacity, license_number } = req.body;

        if (!vehicle_type || !vehicle_make || !vehicle_model || !vehicle_year || !registration_number || !seating_capacity) {
            return res.status(400).json({
                success: false,
                message: 'All vehicle fields are required: vehicle_type, vehicle_make, vehicle_model, vehicle_year, registration_number, seating_capacity'
            });
        }
        if (license_number !== undefined && !String(license_number).trim()) {
            return res.status(400).json({ success: false, message: 'license_number cannot be empty when provided' });
        }

        const validTypes = ['sedan', 'suv', 'hatchback', 'van', 'mini_bus'];
        if (!validTypes.includes(vehicle_type.toLowerCase())) {
            return res.status(400).json({
                success: false,
                message: `Invalid vehicle_type. Must be one of: ${validTypes.join(', ')}`
            });
        }

        const result = await driverService.saveVehicle(driverId, {
            ...req.body,
            vehicle_type: vehicle_type.toLowerCase()
        });

        res.status(200).json({
            success: true,
            message: result.updated ? 'Vehicle updated successfully' : 'Vehicle registered successfully',
            data: result
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('saveVehicle error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── ADD PREFERENCE ─────────────────────────────────────────
const addPreference = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const {
            preferred_pickup_location,
            preferred_destination,
            preferred_shift,
            max_distance_km,
            match_radius_km
        } = req.body;

        if (!preferred_pickup_location && !preferred_destination) {
            return res.status(400).json({
                success: false,
                message: 'At least preferred_pickup_location or preferred_destination must be provided'
            });
        }

        if (
            match_radius_km !== undefined &&
            match_radius_km !== null &&
            match_radius_km !== '' &&
            (Number.isNaN(Number(match_radius_km)) ||
                Number(match_radius_km) < 1 ||
                Number(match_radius_km) > 50)
        ) {
            return res.status(400).json({
                success: false,
                message: 'match_radius_km must be between 1 and 50'
            });
        }

        const result = await driverService.addPreference(driverId, req.body);

        res.status(201).json({
            success: true,
            message: result.geocoded
                ? 'Preference added with area matching'
                : 'Preference added (text matching only until the address is located)',
            data: result
        });
    } catch (error) {
        console.error('addPreference error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── RETRY PREFERENCE GEOCODING ─────────────────────────────
const geocodePreferences = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const force = Boolean(req.body?.force);
        const result = await driverService.refreshPreferenceGeocodes(driverId, { force });

        res.status(200).json({
            success: true,
            message: result.geocoded > 0
                ? `Area matching updated for ${result.geocoded} of ${result.total} preference(s)`
                : 'No preference address could be located',
            data: result
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('geocodePreferences error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── DELETE PREFERENCE ──────────────────────────────────────
const deletePreference = async (req, res) => {
    try {
        const result = await driverService.deletePreference(
            req.user.profileId,
            req.params.preferenceId
        );
        res.status(200).json({
            success: true,
            message: 'Preference removed',
            data: result
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('deletePreference error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── UPLOAD DOCUMENT ────────────────────────────────────────
const uploadDocument = async (req, res) => {
    try {
        const driverId = req.user.profileId;
        const { document_type, file_name, mime_type, file_data } = req.body;

        if (!document_type || !file_name || !mime_type || !file_data) {
            return res.status(400).json({
                success: false,
                message: 'document_type and a document file are required'
            });
        }

        if (!DOCUMENT_TYPES.includes(document_type)) {
            return res.status(400).json({
                success: false,
                message: `Invalid document_type. Must be one of: ${DOCUMENT_TYPES.join(', ')}`
            });
        }

        if (!ALLOWED_DOCUMENT_MIME_TYPES.includes(mime_type)) {
            return res.status(400).json({ success: false, message: 'Upload a PDF, JPG, or PNG document' });
        }

        const fileBuffer = Buffer.from(file_data, 'base64');
        if (!fileBuffer.length || fileBuffer.length > MAX_DOCUMENT_BYTES) {
            return res.status(400).json({ success: false, message: 'Document must be between 1 byte and 8 MB' });
        }
        const extension = mime_type === 'application/pdf' ? 'pdf' : mime_type === 'image/png' ? 'png' : 'jpg';
        const filename = `${driverId}-${document_type}-${crypto.randomUUID()}.${extension}`;
        const uploadDir = path.join(__dirname, '..', 'uploads');
        await fs.mkdir(uploadDir, { recursive: true });
        await fs.writeFile(path.join(uploadDir, filename), fileBuffer);

        const result = await driverService.addDocument(driverId, {
            document_type,
            document_url: `/uploads/${filename}`
        });

        // OCR is advisory metadata. A failure never blocks the upload.
        let ocr = null;
        if (result.documentId) {
            try {
                ocr = await aiService.analyzeDocument({
                    fileBuffer,
                    mimeType: mime_type,
                    documentType: document_type,
                    fileName: file_name
                });
                await driverService.saveDocumentOcr(result.documentId, ocr);
            } catch (ocrError) {
                console.error('uploadDocument OCR error:', ocrError.message);
                ocr = {
                    status: 'failed',
                    engine: null,
                    confidence: null,
                    text: '',
                    fields: {
                        document_number: null,
                        expiry_date: null,
                        expiry_status: 'unknown',
                        days_until_expiry: null
                    },
                    warnings: ['OCR could not run. The document was still uploaded.'],
                    advisory_only: true
                };
                await driverService
                    .saveDocumentOcr(result.documentId, ocr)
                    .catch(() => {});
            }
        }

        // Agencies keep their review queue live. This is a hint only; the
        // queue still comes from GET /api/drivers/review.
        realtime.emitVerificationUpdate(driverId, 'document_uploaded').catch(() => {});

        res.status(201).json({
            success: true,
            message: 'Document uploaded. It is now ready for travel-agency review.',
            data: { ...result, ocr }
        });
    } catch (error) {
        console.error('uploadDocument error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// ─── OCR RETRY / CORRECTION ────────────────────────────────
// A driver may re-run OCR if the AI service was offline during upload, or
// correct a field that OCR guessed incorrectly. Both actions are scoped to
// the driver who owns the document.
const mimeForFilename = (filename) => {
    const extension = path.extname(filename).toLowerCase();
    return {
        '.pdf': 'application/pdf',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg'
    }[extension] || 'application/octet-stream';
};

const reprocessDocumentOcr = async (req, res) => {
    try {
        const document = await driverService.getDocumentForDownload(
            req.params.documentId
        );
        if (Number(req.user.profileId) !== Number(document.driver_id)) {
            return res.status(403).json({ success: false, message: 'Access denied' });
        }

        const filename = path.basename(document.document_url);
        const absolute = path.join(__dirname, '..', 'uploads', filename);
        let fileBuffer;
        try {
            fileBuffer = await fs.readFile(absolute);
        } catch {
            return res.status(404).json({ success: false, message: 'Document file is missing' });
        }

        const ocr = await aiService.analyzeDocument({
            fileBuffer,
            mimeType: mimeForFilename(filename),
            documentType: document.document_type,
            fileName: filename
        });
        await driverService.saveDocumentOcr(document.id, ocr);

        res.json({ success: true, data: ocr });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('reprocessDocumentOcr error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const confirmDocumentOcr = async (req, res) => {
    try {
        const data = await driverService.confirmDocumentOcr(
            req.params.documentId,
            req.user.profileId,
            req.body
        );
        res.json({ success: true, message: 'Document details confirmed', data });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('confirmDocumentOcr error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const listForAgencyReview = async (req, res) => {
    try {
        const status = req.query.status;
        const allowed = ['pending', 'approved', 'rejected', 'not_reviewed'];
        if (status && !allowed.includes(status)) {
            return res.status(400).json({
                success: false,
                message: `status must be one of: ${allowed.join(', ')}`
            });
        }
        res.json({
            success: true,
            data: await driverService.getDriversForAgencyReview(
                req.user.profileId,
                status || null
            )
        });
    } catch (error) {
        console.error('listForAgencyReview error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const getReviewProfile = async (req, res) => {
    try {
        const data = await driverService.getDriverReviewProfile(
            req.user.profileId,
            req.params.driverId
        );
        res.json({ success: true, data });
    } catch (error) {
        res.status(error.status || 500).json({ success: false, message: error.message || 'Internal server error' });
    }
};

// ─── SECURE DOCUMENT DOWNLOAD ───────────────────────────────
// Documents are never served by a public static folder. An agency may view
// any shared driver document; a driver may view only their own documents.
const downloadDocument = async (req, res) => {
    try {
        const document = await driverService.getDocumentForDownload(req.params.documentId);

        const isOwner =
            req.user.role === 'driver' && Number(req.user.profileId) === Number(document.driver_id);
        const isAgency = req.user.role === 'agency';

        if (!isOwner && !isAgency) {
            return res.status(403).json({ success: false, message: 'Access denied' });
        }

        // basename() prevents ../../ path traversal.
        const filename = path.basename(document.document_url);
        const absolute = path.join(__dirname, '..', 'uploads', filename);

        try {
            await fs.access(absolute);
        } catch {
            return res.status(404).json({ success: false, message: 'Document file is missing' });
        }

        // Serve the real type so the browser can preview PDFs and images.
        const extension = path.extname(filename).toLowerCase();
        const mimeByExtension = {
            '.pdf': 'application/pdf',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg'
        };

        res.setHeader('Content-Type', mimeByExtension[extension] || 'application/octet-stream');
        res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        createReadStream(absolute).pipe(res);
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('downloadDocument error:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const reviewDocuments = async (req, res) => {
    try {
        const { status, notes } = req.body;
        if (!['approved', 'rejected'].includes(status)) {
            return res.status(400).json({ success: false, message: 'status must be approved or rejected' });
        }
        const result = await driverService.reviewDriverDocuments(req.user.profileId, req.params.driverId, status, notes);
        realtime.emitVerificationUpdate(req.params.driverId, `agency_${status}`).catch(() => {});
        res.json({ success: true, message: `Driver documents ${status}`, data: result });
    } catch (error) {
        res.status(error.status || 500).json({ success: false, message: error.message || 'Internal server error' });
    }
};

module.exports = {
    getProfile,
    updateAvailability,
    saveVehicle,
    addPreference,
    geocodePreferences,
    deletePreference,
    uploadDocument,
    reprocessDocumentOcr,
    confirmDocumentOcr,
    downloadDocument,
    listForAgencyReview,
    getReviewProfile,
    reviewDocuments
};
