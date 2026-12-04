// services/driver.service.js
// Driver profile, vehicle, preferences, documents, and PER-AGENCY verification.
//
// The central rule:
//   documents  = shared evidence, uploaded once by the driver.
//   agency_driver_verifications = each agency's own decision.
//   drivers.is_verified = a display badge ("approved by at least one agency").
// It is never used to decide whether a driver may accept a ride.

const db = require('../config/db');
const { REQUIRED_DOCUMENTS } = require('../config/constants');
const { notifyUser } = require('../utils/notify');
const {
    geocodePreference,
    geocodePreferencesForDriver
} = require('./geocode.service');
const { DEFAULT_MATCH_RADIUS_KM } = require('./preference-match.service');

// ─── GET COMPLETE DRIVER PROFILE ────────────────────────────
const getDriverProfile = async (driverId) => {
    const [driverRows] = await db.query(
        `SELECT d.*, u.email
         FROM drivers d
         JOIN users u ON d.user_id = u.id
         WHERE d.id = ?`,
        [driverId]
    );

    if (driverRows.length === 0) {
        throw { status: 404, message: 'Driver not found' };
    }

    const driver = driverRows[0];

    const [vehicles] = await db.query(
        `SELECT * FROM vehicles WHERE driver_id = ? AND is_active = TRUE ORDER BY id ASC`,
        [driverId]
    );

    const [preferences] = await db.query(
        `SELECT * FROM driver_preferences
         WHERE driver_id = ? AND is_active = TRUE
         ORDER BY created_at DESC`,
        [driverId]
    );

    const [documents] = await db.query(
        `SELECT id, document_type, document_url, verification_status,
                uploaded_at, verified_at, review_notes,
                ocr_status, ocr_engine, ocr_confidence,
                extracted_document_number, extracted_expiry_date,
                ocr_processed_at
         FROM documents WHERE driver_id = ? ORDER BY document_type`,
        [driverId]
    );

    // Every agency's decision, so the driver can see exactly who approved them.
    const [agencyApprovals] = await db.query(
        `SELECT v.agency_id, a.company_name, v.status, v.notes, v.reviewed_at
         FROM agency_driver_verifications v
         JOIN agencies a ON a.id = v.agency_id
         WHERE v.driver_id = ?
         ORDER BY a.company_name`,
        [driverId]
    );

    const approvedAgencyCount = agencyApprovals.filter(
        (row) => row.status === 'approved'
    ).length;

    return {
        ...driver,
        vehicle: vehicles[0] || null,
        vehicles,
        preferences,
        documents,
        agency_approvals: agencyApprovals,
        approved_agency_count: approvedAgencyCount,
        required_documents: REQUIRED_DOCUMENTS,
        // A driver can accept a ride only from an agency that approved them.
        // The frontend uses this list to explain "waiting for approval".
        approved_agency_ids: agencyApprovals
            .filter((row) => row.status === 'approved')
            .map((row) => row.agency_id)
    };
};

// ─── TOGGLE AVAILABILITY ────────────────────────────────────
const setAvailability = async (driverId, isAvailable) => {
    await db.query(
        `UPDATE drivers SET is_available = ? WHERE id = ?`,
        [Boolean(isAvailable), driverId]
    );
    return { isAvailable: Boolean(isAvailable) };
};

// ─── ADD OR UPDATE VEHICLE ──────────────────────────────────
const saveVehicle = async (driverId, vehicleData) => {
    const {
        vehicle_type,
        vehicle_make,
        vehicle_model,
        vehicle_year,
        registration_number,
        seating_capacity,
        license_number
    } = vehicleData;

    const [existing] = await db.query(
        `SELECT id, driver_id FROM vehicles WHERE registration_number = ?`,
        [registration_number]
    );

    if (existing.length > 0 && existing[0].driver_id !== driverId) {
        throw {
            status: 400,
            message: 'A vehicle with this registration number is already registered'
        };
    }

    const [currentVehicle] = await db.query(
        `SELECT id FROM vehicles WHERE driver_id = ? AND is_active = TRUE ORDER BY id ASC LIMIT 1`,
        [driverId]
    );

    let vehicleId;
    let updated = false;

    if (currentVehicle.length > 0) {
        vehicleId = currentVehicle[0].id;
        updated = true;
        await db.query(
            `UPDATE vehicles
             SET vehicle_type = ?, vehicle_make = ?, vehicle_model = ?,
                 vehicle_year = ?, registration_number = ?, seating_capacity = ?
             WHERE id = ?`,
            [
                vehicle_type,
                vehicle_make,
                vehicle_model,
                vehicle_year,
                registration_number,
                seating_capacity,
                vehicleId
            ]
        );
    } else {
        const [result] = await db.query(
            `INSERT INTO vehicles
                (driver_id, vehicle_type, vehicle_make, vehicle_model,
                 vehicle_year, registration_number, seating_capacity)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                driverId,
                vehicle_type,
                vehicle_make,
                vehicle_model,
                vehicle_year,
                registration_number,
                seating_capacity
            ]
        );
        vehicleId = result.insertId;
    }

    if (license_number) {
        await db.query('UPDATE drivers SET license_number = ? WHERE id = ?', [
            license_number,
            driverId
        ]);
    }

    return updated
        ? { vehicleId, updated: true }
        : { vehicleId, created: true };
};

// ─── DRIVER PREFERENCES ─────────────────────────────────────
const addPreference = async (driverId, preferenceData) => {
    const {
        preferred_pickup_location,
        preferred_destination,
        preferred_shift,
        max_distance_km,
        match_radius_km
    } = preferenceData;

    const radius = Math.min(
        50,
        Math.max(1, Number(match_radius_km) || DEFAULT_MATCH_RADIUS_KM)
    );

    const [result] = await db.query(
        `INSERT INTO driver_preferences
            (driver_id, preferred_pickup_location, preferred_destination,
             preferred_shift, max_distance_km, match_radius_km)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
            driverId,
            preferred_pickup_location || null,
            preferred_destination || null,
            preferred_shift || 'any',
            max_distance_km || null,
            radius
        ]
    );

    const preferenceId = result.insertId;

    // Geocode immediately so the very next matching request can use area
    // matching. A failure is not fatal: the text rule still applies.
    let geocode = null;
    try {
        geocode = await geocodePreference(preferenceId);
    } catch {
        geocode = null;
    }

    return {
        preferenceId,
        matchRadiusKm: radius,
        geocoded: Boolean(geocode?.geocoded),
        pickup: geocode?.pickup || null,
        destination: geocode?.destination || null
    };
};

// Let a driver retry area matching for preferences whose address could not be
// geocoded earlier (offline demo, typo, Nominatim timeout).
const refreshPreferenceGeocodes = async (driverId, { force = false } = {}) =>
    geocodePreferencesForDriver(driverId, { force });

// Soft delete keeps history and avoids breaking any future reference.
const deletePreference = async (driverId, preferenceId) => {
    const [result] = await db.query(
        `UPDATE driver_preferences
         SET is_active = FALSE
         WHERE id = ? AND driver_id = ? AND is_active = TRUE`,
        [preferenceId, driverId]
    );

    if (result.affectedRows === 0) {
        throw { status: 404, message: 'Preference not found' };
    }

    return { preferenceId: Number(preferenceId), removed: true };
};

// ─── DOCUMENTS ──────────────────────────────────────────────
// Re-uploading a document invalidates every agency's previous decision.
// That is deliberate: agencies approved the OLD evidence, not the new file.
const addDocument = async (driverId, documentData) => {
    const { document_type, document_url } = documentData;
    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const [result] = await connection.query(
            `INSERT INTO documents
                (driver_id, document_type, document_url, verification_status,
                 verified_at, reviewed_by_agency_id, review_notes)
             VALUES (?, ?, ?, 'pending', NULL, NULL, NULL)
             ON DUPLICATE KEY UPDATE
                document_url = VALUES(document_url),
                verification_status = 'pending',
                verified_at = NULL,
                reviewed_by_agency_id = NULL,
                review_notes = NULL,
                ocr_status = 'pending',
                ocr_engine = NULL,
                ocr_confidence = NULL,
                extracted_document_number = NULL,
                extracted_expiry_date = NULL,
                ocr_text = NULL,
                ocr_processed_at = NULL`,
            [driverId, document_type, document_url]
        );

        const [[documentRow]] = await connection.query(
            `SELECT id FROM documents
             WHERE driver_id = ? AND document_type = ? LIMIT 1`,
            [driverId, document_type]
        );

        // Every agency must look again. This is the isolation rule in reverse:
        // one driver action resets all agencies, not just one.
        await connection.query(
            `UPDATE agency_driver_verifications
             SET status = 'pending', reviewed_at = NULL,
                 notes = 'Document re-uploaded; review required again'
             WHERE driver_id = ?`,
            [driverId]
        );

        await connection.query(
            `UPDATE drivers
             SET is_verified = FALSE, verified_by_agency_id = NULL, verified_at = NULL
             WHERE id = ?`,
            [driverId]
        );

        await connection.commit();

        // Tell every agency there is something new to review. The queue is
        // still computed live; this only makes the dashboard feel immediate.
        const [[driverRow]] = await db.query(
            'SELECT full_name FROM drivers WHERE id = ?',
            [driverId]
        );
        const [agencies] = await db.query('SELECT user_id FROM agencies');
        for (const agency of agencies) {
            await notifyUser(agency.user_id, {
                type: 'verification',
                title: 'Driver documents updated',
                message: `${driverRow?.full_name || 'A driver'} uploaded a new ${String(document_type).replace('_', ' ')}. Review it in Driver verification.`
            });
        }

        return {
            documentId: documentRow?.id || result.insertId || null,
            status: 'pending',
            message:
                'Document uploaded. All agencies must review the new file before you can accept their rides.'
        };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

const getDocumentForDownload = async (documentId) => {
    const [rows] = await db.query(
        `SELECT d.id, d.driver_id, d.document_type, d.document_url
         FROM documents d WHERE d.id = ?`,
        [documentId]
    );
    if (rows.length === 0) {
        throw { status: 404, message: 'Document not found' };
    }
    return rows[0];
};

// ─── OCR RESULTS ────────────────────────────────────────────
// OCR is advisory metadata attached to the existing document. It never
// changes verification_status; only a human agency decision does that.
const saveDocumentOcr = async (documentId, result) => {
    if (!documentId) return null;

    const allowedStatuses = ['processed', 'unavailable', 'failed', 'confirmed'];
    const status = allowedStatuses.includes(result?.status)
        ? result.status
        : 'failed';
    const fields = result?.fields || {};
    const rawConfidence = result?.confidence;
    const confidence =
        rawConfidence === null || rawConfidence === undefined
            ? null
            : Number(rawConfidence);
    const safeConfidence = Number.isFinite(confidence) ? confidence : null;

    await db.query(
        `UPDATE documents
         SET ocr_status = ?,
             ocr_engine = ?,
             ocr_confidence = ?,
             extracted_document_number = ?,
             extracted_expiry_date = ?,
             ocr_text = ?,
             ocr_processed_at = NOW()
         WHERE id = ?`,
        [
            status,
            result?.engine || null,
            safeConfidence,
            fields.document_number || null,
            fields.expiry_date || null,
            result?.text || null,
            documentId
        ]
    );

    return { documentId: Number(documentId), status };
};

// A driver may correct what OCR guessed. This is the human-in-the-loop step:
// the extracted values are advisory until the driver confirms them.
const confirmDocumentOcr = async (documentId, driverId, updates = {}) => {
    const [rows] = await db.query(
        'SELECT id FROM documents WHERE id = ? AND driver_id = ? LIMIT 1',
        [documentId, driverId]
    );
    if (rows.length === 0) {
        throw { status: 404, message: 'Document not found' };
    }

    const number = updates.document_number
        ? String(updates.document_number).trim().slice(0, 100) || null
        : null;

    let expiry = null;
    if (updates.expiry_date) {
        const raw = String(updates.expiry_date).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
            throw { status: 400, message: 'expiry_date must be YYYY-MM-DD' };
        }
        const parsed = new Date(`${raw}T00:00:00Z`);
        const year = parsed.getUTCFullYear();
        if (Number.isNaN(parsed.getTime()) || year < 1990 || year > 2100) {
            throw { status: 400, message: 'expiry_date is out of range' };
        }
        expiry = raw;
    }

    await db.query(
        `UPDATE documents
         SET extracted_document_number = ?,
             extracted_expiry_date = ?,
             ocr_status = 'confirmed',
             ocr_processed_at = NOW()
         WHERE id = ?`,
        [number, expiry, documentId]
    );

    return {
        documentId: Number(documentId),
        status: 'confirmed',
        document_number: number,
        expiry_date: expiry
    };
};

// ─── AGENCY REVIEW LIST ─────────────────────────────────────
// Each row shows THIS agency's decision plus the global badge.
// Optional status filter powers the dashboard's "verification queue":
//   ?status=pending      -> drivers waiting for this agency
//   ?status=not_reviewed -> drivers this agency has never looked at
const getDriversForAgencyReview = async (agencyId, statusFilter = null) => {
    const params = [agencyId];
    let sql = `
        SELECT
            d.id,
            d.full_name,
            d.phone,
            d.license_number,
            d.is_verified,
            d.created_at,
            v.status AS my_status,
            v.notes AS my_notes,
            v.reviewed_at AS my_reviewed_at,
            (SELECT COUNT(*) FROM documents doc WHERE doc.driver_id = d.id) AS document_count,
            (SELECT COUNT(*) FROM documents doc
              WHERE doc.driver_id = d.id AND doc.verification_status = 'pending') AS pending_document_count,
            (SELECT COUNT(*) FROM agency_driver_verifications av
              WHERE av.driver_id = d.id AND av.status = 'approved') AS approved_agency_count
         FROM drivers d
         LEFT JOIN agency_driver_verifications v
            ON v.driver_id = d.id AND v.agency_id = ?
         WHERE EXISTS (
                 SELECT 1 FROM documents doc WHERE doc.driver_id = d.id
               )
            OR v.agency_id IS NOT NULL`;

    if (statusFilter) {
        sql += ` HAVING COALESCE(v.status, 'not_reviewed') = ?`;
        params.push(statusFilter);
    }

    sql += `
         ORDER BY
            CASE COALESCE(v.status, 'not_reviewed')
                WHEN 'pending' THEN 0
                WHEN 'not_reviewed' THEN 1
                WHEN 'approved' THEN 2
                ELSE 3
            END,
            d.created_at DESC`;

    const [drivers] = await db.query(sql, params);

    return drivers.map((driver) => ({
        ...driver,
        my_status: driver.my_status || 'not_reviewed'
    }));
};

const getDriverReviewProfile = async (agencyId, driverId) => {
    const profile = await getDriverProfile(driverId);
    const myDecision = profile.agency_approvals.find(
        (row) => row.agency_id === Number(agencyId)
    );

    // An agency may know HOW MANY agencies approved the driver, but not
    // WHICH agencies did. Other agencies' decisions stay private.
    const {
        agency_approvals: _allApprovals,
        approved_agency_ids: _approvedIds,
        ...sharedProfile
    } = profile;

    return {
        ...sharedProfile,
        my_verification: myDecision || {
            agency_id: Number(agencyId),
            status: 'not_reviewed',
            notes: null,
            reviewed_at: null
        }
    };
};

// ─── PER-AGENCY DECISION ────────────────────────────────────
const reviewDriverDocuments = async (agencyId, driverId, status, notes) => {
    if (!['approved', 'rejected'].includes(status)) {
        throw { status: 400, message: 'status must be approved or rejected' };
    }

    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const [driverRows] = await connection.query(
            'SELECT id, user_id FROM drivers WHERE id = ? FOR UPDATE',
            [driverId]
        );
        if (!driverRows.length) {
            throw { status: 404, message: 'Driver not found' };
        }

        const [documents] = await connection.query(
            'SELECT document_type FROM documents WHERE driver_id = ?',
            [driverId]
        );
        const uploaded = documents.map((document) => document.document_type);

        if (
            status === 'approved' &&
            !REQUIRED_DOCUMENTS.every((type) => uploaded.includes(type))
        ) {
            throw {
                status: 400,
                message:
                    'The driver must upload both the driving licence and vehicle registration before approval'
            };
        }

        await connection.query(
            `INSERT INTO agency_driver_verifications
                (agency_id, driver_id, status, notes, reviewed_at)
             VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
             ON DUPLICATE KEY UPDATE
                status = VALUES(status),
                notes = VALUES(notes),
                reviewed_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP`,
            [agencyId, driverId, status, notes || null]
        );

        // Recompute the global badge and the legacy display fields.
        const [approvedRows] = await connection.query(
            `SELECT COUNT(*) AS approved_count
             FROM agency_driver_verifications
             WHERE driver_id = ? AND status = 'approved'`,
            [driverId]
        );
        const approvedCount = Number(approvedRows[0].approved_count || 0);
        const isVerified = approvedCount > 0;

        if (isVerified) {
            const [latest] = await connection.query(
                `SELECT agency_id, reviewed_at
                 FROM agency_driver_verifications
                 WHERE driver_id = ? AND status = 'approved'
                 ORDER BY reviewed_at DESC, id DESC LIMIT 1`,
                [driverId]
            );
            await connection.query(
                `UPDATE drivers
                 SET is_verified = TRUE, verified_by_agency_id = ?, verified_at = ?
                 WHERE id = ?`,
                [latest[0].agency_id, latest[0].reviewed_at, driverId]
            );
        } else {
            await connection.query(
                `UPDATE drivers
                 SET is_verified = FALSE, verified_by_agency_id = NULL, verified_at = NULL
                 WHERE id = ?`,
                [driverId]
            );
        }

        // Document status is an aggregate display: verified if ANY agency
        // approved, pending otherwise. One rejection never marks shared
        // documents globally rejected.
        await connection.query(
            `UPDATE documents
             SET verification_status = ?,
                 verified_at = CASE WHEN ? = 'verified' THEN CURRENT_TIMESTAMP ELSE NULL END,
                 reviewed_by_agency_id = ?,
                 review_notes = ?
             WHERE driver_id = ?`,
            [
                isVerified ? 'verified' : 'pending',
                isVerified ? 'verified' : 'pending',
                agencyId,
                notes || null,
                driverId
            ]
        );

        const [agencyRows] = await connection.query(
            'SELECT company_name FROM agencies WHERE id = ?',
            [agencyId]
        );
        const agencyName = agencyRows[0]?.company_name || 'A travel agency';

        await notifyUser(
            driverRows[0].user_id,
            {
                rideId: null,
                type: 'verification',
                title:
                    status === 'approved'
                        ? `Approved by ${agencyName}`
                        : `Verification rejected by ${agencyName}`,
                message:
                    status === 'approved'
                        ? `${agencyName} approved your documents. Their rides now appear in your Matching list.`
                        : `${agencyName} rejected your documents.${notes ? ` Reason: ${notes}` : ''} Other agencies are not affected.`
            },
            connection
        );

        await connection.commit();
        return {
            driverId: Number(driverId),
            status,
            reviewedByAgencyId: Number(agencyId),
            approvedAgencyCount: approvedCount,
            isVerified
        };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ─── SMALL INTERNAL HELPERS ─────────────────────────────────
const recomputeBadge = async (driverId, connection = null) => {
    const runner = connection || db;
    await runner.query(
        `UPDATE drivers d
         LEFT JOIN (
             SELECT driver_id, COUNT(*) AS approved_count
             FROM agency_driver_verifications
             WHERE status = 'approved'
             GROUP BY driver_id
         ) a ON a.driver_id = d.id
         SET d.is_verified = COALESCE(a.approved_count > 0, FALSE)
         WHERE d.id = ?`,
        [driverId]
    );
};

module.exports = {
    getDriverProfile,
    setAvailability,
    saveVehicle,
    addPreference,
    refreshPreferenceGeocodes,
    deletePreference,
    addDocument,
    getDocumentForDownload,
    getDriversForAgencyReview,
    getDriverReviewProfile,
    reviewDriverDocuments,
    saveDocumentOcr,
    confirmDocumentOcr,
    recomputeBadge
};
