-- ============================================================
-- TripLink — full database schema (fresh install)
-- Version: 2.0  (Phase 0)
--
-- Use this file to create a NEW database from scratch.
-- For an existing database created before 27 Nov 2026, run
-- database/migrations/002_per_agency_verification.sql instead.
--
-- Reset a local database:
--   DROP DATABASE triplink;
--   then run this file.
--
-- Key design rules:
--   1. One login identity per user (users).
--   2. One agency OR one driver profile per user.
--   3. Driver documents are central; approval is per agency.
--   4. A ride has at most one active primary driver (DB-enforced).
--   5. Applications and assignments are separate concepts.
--   6. Payments are tracking records, not transactions.
-- ============================================================

CREATE DATABASE IF NOT EXISTS triplink
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE triplink;

-- ============================================================
-- 1. users — every login identity
-- ============================================================

CREATE TABLE users (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    email           VARCHAR(255) NOT NULL UNIQUE,
    password_hash   VARCHAR(255) NULL,              -- NULL for Google-only accounts
    auth_provider   ENUM('local', 'google') NOT NULL DEFAULT 'local',
    google_subject  VARCHAR(255) NULL UNIQUE,       -- Google "sub" claim
    role            ENUM('driver', 'agency') NOT NULL,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- One-time codes for the forgot-password flow. Only a bcrypt hash of the
-- code is stored. A row is consumed after a successful reset.
CREATE TABLE password_reset_codes (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    user_id         INT NOT NULL,
    channel         ENUM('email', 'phone') NOT NULL,
    destination     VARCHAR(255) NOT NULL,
    code_hash       VARCHAR(255) NOT NULL,
    attempts        INT NOT NULL DEFAULT 0,
    expires_at      DATETIME NOT NULL,
    verified_at     DATETIME NULL,
    consumed_at     DATETIME NULL,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_password_resets_user
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_password_resets_user (user_id, consumed_at),
    INDEX idx_password_resets_expiry (expires_at)
) ENGINE=InnoDB;

-- ============================================================
-- 2. agencies — travel agency profile (1:1 with users)
-- ============================================================

CREATE TABLE agencies (
    id                          INT AUTO_INCREMENT PRIMARY KEY,
    user_id                     INT NOT NULL UNIQUE,
    company_name                VARCHAR(255) NOT NULL,
    contact_person              VARCHAR(255) NOT NULL,
    phone                       VARCHAR(20) NOT NULL,
    address                     TEXT NULL,
    business_registration_number VARCHAR(100) NULL,
    created_at                  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at                  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_agencies_user
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ============================================================
-- 3. drivers — one central profile per driver
--
-- is_verified is a DERIVED BADGE ("approved by at least one
-- agency"). It is never used to decide eligibility. Eligibility
-- always comes from agency_driver_verifications.
--
-- verified_by_agency_id / verified_at are legacy display fields.
-- ============================================================

CREATE TABLE drivers (
    id                      INT AUTO_INCREMENT PRIMARY KEY,
    user_id                 INT NOT NULL UNIQUE,
    full_name               VARCHAR(255) NOT NULL,
    phone                   VARCHAR(20) NOT NULL,
    date_of_birth           DATE NULL,
    license_number          VARCHAR(50) NULL,       -- filled during verification
    profile_photo_url       VARCHAR(500) NULL,
    is_verified             BOOLEAN NOT NULL DEFAULT FALSE,  -- derived badge only
    verified_by_agency_id   INT NULL,               -- legacy display field
    verified_at             TIMESTAMP NULL,         -- legacy display field
    is_available            BOOLEAN NOT NULL DEFAULT TRUE,
    created_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_drivers_user
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_drivers_legacy_agency
        FOREIGN KEY (verified_by_agency_id) REFERENCES agencies(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ============================================================
-- 4. vehicles — a driver can own multiple vehicles (v1 uses one active)
-- ============================================================

CREATE TABLE vehicles (
    id                  INT AUTO_INCREMENT PRIMARY KEY,
    driver_id           INT NOT NULL,
    vehicle_type        ENUM('sedan', 'suv', 'hatchback', 'van', 'mini_bus') NOT NULL,
    vehicle_make        VARCHAR(100) NOT NULL,
    vehicle_model       VARCHAR(100) NOT NULL,
    vehicle_year        YEAR NOT NULL,
    registration_number VARCHAR(20) NOT NULL UNIQUE,
    seating_capacity    INT NOT NULL,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_vehicles_driver
        FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE,
    CONSTRAINT chk_vehicles_capacity CHECK (seating_capacity > 0)
) ENGINE=InnoDB;

-- ============================================================
-- 5. driver_preferences — route, shift, distance preferences
--    A driver may register several preferred routes.
-- ============================================================

CREATE TABLE driver_preferences (
    id                      INT AUTO_INCREMENT PRIMARY KEY,
    driver_id               INT NOT NULL,
    preferred_pickup_location VARCHAR(255) NULL,
    preferred_pickup_lat    DECIMAL(10,7) NULL,
    preferred_pickup_lng    DECIMAL(10,7) NULL,
    preferred_destination   VARCHAR(255) NULL,
    preferred_destination_lat DECIMAL(10,7) NULL,
    preferred_destination_lng DECIMAL(10,7) NULL,
    preferred_shift         ENUM('morning', 'afternoon', 'evening', 'night', 'any')
                            NOT NULL DEFAULT 'any',
    max_distance_km         INT NULL,
    -- Area matching: a ride location within this radius of the saved
    -- preference counts as a match even when the place names differ.
    match_radius_km         INT NOT NULL DEFAULT 10,
    geocoded_at             DATETIME NULL,
    is_active               BOOLEAN NOT NULL DEFAULT TRUE,
    created_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_preferences_driver
        FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE,
    CONSTRAINT chk_preferences_distance CHECK (max_distance_km IS NULL OR max_distance_km > 0),
    CONSTRAINT chk_preferences_radius CHECK (match_radius_km BETWEEN 1 AND 50)
) ENGINE=InnoDB;

-- ============================================================
-- 6. documents — central driver documents (shared evidence)
--
-- verification_status is a legacy display field. Per-agency
-- decisions live in agency_driver_verifications.
-- ============================================================

CREATE TABLE documents (
    id                      INT AUTO_INCREMENT PRIMARY KEY,
    driver_id               INT NOT NULL,
    document_type           ENUM('driving_license', 'vehicle_registration', 'insurance', 'identity_proof') NOT NULL,
    document_url            VARCHAR(500) NOT NULL,
    verification_status     ENUM('pending', 'verified', 'rejected') NOT NULL DEFAULT 'pending',
    uploaded_at             TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    verified_at             TIMESTAMP NULL,
    reviewed_by_agency_id   INT NULL,
    review_notes            VARCHAR(500) NULL,
    -- OCR is advisory. These fields are filled by the AI service after upload
    -- and are always shown to a human as "detected", never as a decision.
    ocr_status              ENUM('pending', 'processed', 'unavailable', 'failed', 'confirmed')
                            NOT NULL DEFAULT 'pending',
    ocr_engine              VARCHAR(40) NULL,
    ocr_confidence          DECIMAL(5,2) NULL,
    extracted_document_number VARCHAR(100) NULL,
    extracted_expiry_date   DATE NULL,
    ocr_text                MEDIUMTEXT NULL,
    ocr_processed_at        DATETIME NULL,
    CONSTRAINT fk_documents_driver
        FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE,
    CONSTRAINT fk_documents_reviewer
        FOREIGN KEY (reviewed_by_agency_id) REFERENCES agencies(id) ON DELETE SET NULL,
    UNIQUE KEY unique_driver_document_type (driver_id, document_type)
) ENGINE=InnoDB;

-- ============================================================
-- 7. agency_driver_verifications — THE source of truth for
--    "may this driver work for this agency?"
--
-- No row  = this agency has not reviewed the driver.
-- pending = review opened, decision not made.
-- approved / rejected = final decision for THAT agency only.
-- ============================================================

CREATE TABLE agency_driver_verifications (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    agency_id   INT NOT NULL,
    driver_id   INT NOT NULL,
    status      ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
    notes       VARCHAR(500) NULL,
    reviewed_at TIMESTAMP NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_adv_agency
        FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE,
    CONSTRAINT fk_adv_driver
        FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE,
    UNIQUE KEY unique_agency_driver_verification (agency_id, driver_id)
) ENGINE=InnoDB;

-- ============================================================
-- 8. rides — every requirement published by an agency
-- ============================================================

CREATE TABLE rides (
    id                      INT AUTO_INCREMENT PRIMARY KEY,
    agency_id               INT NOT NULL,
    pickup_location         VARCHAR(255) NOT NULL,
    destination             VARCHAR(255) NOT NULL,
    pickup_date             DATE NOT NULL,
    pickup_time             TIME NOT NULL,
    reporting_time          TIME NULL,
    trip_distance_km        DECIMAL(10,2) NULL,
    trip_type               ENUM('one_way', 'round_trip') NOT NULL DEFAULT 'one_way',
    vehicle_type_required   ENUM('sedan', 'suv', 'hatchback', 'van', 'mini_bus') NOT NULL,
    employee_count          INT NOT NULL DEFAULT 1,
    expected_amount         DECIMAL(10,2) NULL,
    pickup_instructions     TEXT NULL,
    acceptance_deadline     DATETIME NOT NULL,
    status                  ENUM('open', 'assigned', 'in_progress', 'completed', 'cancelled', 'expired')
                            NOT NULL DEFAULT 'open',
    is_last_minute          BOOLEAN NOT NULL DEFAULT FALSE,
    completed_at            DATETIME NULL,
    -- Driver pressed "Trip completed" and is asking the agency to settle.
    completion_requested_at DATETIME NULL,
    -- Cached geocodes so the map does not depend on an external service
    -- every time a ride is opened.
    pickup_lat              DECIMAL(10,7) NULL,
    pickup_lng              DECIMAL(10,7) NULL,
    destination_lat         DECIMAL(10,7) NULL,
    destination_lng         DECIMAL(10,7) NULL,
    geocoded_at             DATETIME NULL,
    cancelled_at            DATETIME NULL,
    created_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_rides_agency
        FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE,
    CONSTRAINT chk_rides_employees CHECK (employee_count > 0),
    CONSTRAINT chk_rides_distance CHECK (trip_distance_km IS NULL OR trip_distance_km > 0)
) ENGINE=InnoDB;

-- ============================================================
-- 9. ride_applications — driver responses (accept / reject)
--    One response per driver per ride. Immutable.
-- ============================================================

CREATE TABLE ride_applications (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    ride_id     INT NOT NULL,
    driver_id   INT NOT NULL,
    vehicle_id  INT NOT NULL,
    response    ENUM('accepted', 'rejected') NOT NULL,
    responded_at TIMESTAMP NOT NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_applications_ride
        FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
    CONSTRAINT fk_applications_driver
        FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE,
    CONSTRAINT fk_applications_vehicle
        FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE,
    UNIQUE KEY unique_ride_driver (ride_id, driver_id)
) ENGINE=InnoDB;

-- ============================================================
-- 10. ride_assignments — confirmed primary + ordered backups
--
-- active_primary_ride_id is a generated column. It equals
-- ride_id only for an active primary, and is NULL otherwise.
-- The unique index therefore allows many NULLs but only ONE
-- active primary per ride. This is a database-level guarantee
-- that no amount of concurrent code can violate.
-- ============================================================

CREATE TABLE ride_assignments (
    id                          INT AUTO_INCREMENT PRIMARY KEY,
    ride_id                     INT NOT NULL,
    driver_id                   INT NOT NULL,
    vehicle_id                  INT NOT NULL,
    assignment_type             ENUM('primary', 'backup') NOT NULL,
    backup_order                INT NULL,
    status                      ENUM('confirmed', 'cancelled', 'reconfirmation_pending', 'completed')
                                NOT NULL DEFAULT 'confirmed',
    reconfirmation_deadline     DATETIME NULL,
    reconfirmation_requested_at DATETIME NULL,
    cancelled_at                DATETIME NULL,
    cancellation_reason         VARCHAR(255) NULL,
    assigned_at                 TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at                  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    -- VIRTUAL (not STORED) is required here: MySQL refuses to add a
    -- foreign key on ride_id when a STORED generated column also uses
    -- ride_id. A VIRTUAL generated column can still be uniquely indexed.
    active_primary_ride_id      INT
        GENERATED ALWAYS AS (
            CASE
                WHEN assignment_type = 'primary'
                 AND status IN ('confirmed', 'reconfirmation_pending')
                THEN ride_id
                ELSE NULL
            END
        ) VIRTUAL,
    CONSTRAINT fk_assignments_ride
        FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
    CONSTRAINT fk_assignments_driver
        FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE,
    CONSTRAINT fk_assignments_vehicle
        FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE,
    UNIQUE KEY unique_ride_driver_assign (ride_id, driver_id),
    UNIQUE KEY uq_one_active_primary (active_primary_ride_id),
    CONSTRAINT chk_backup_order CHECK (
        (assignment_type = 'backup' AND backup_order IS NOT NULL AND backup_order > 0)
        OR (assignment_type = 'primary' AND backup_order IS NULL)
    )
) ENGINE=InnoDB;

-- ============================================================
-- 11. payments — tracking only, no gateway
-- ============================================================

CREATE TABLE payments (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    ride_id         INT NOT NULL,
    agency_id       INT NOT NULL,
    driver_id       INT NOT NULL,
    trip_amount     DECIMAL(10,2) NOT NULL,
    payment_status  ENUM('pending', 'paid') NOT NULL DEFAULT 'pending',
    -- Who raised this payment demand: the driver at trip completion, or
    -- the agency directly. A driver demand is still only a request.
    requested_by    ENUM('agency', 'driver') NOT NULL DEFAULT 'agency',
    requested_at    DATETIME NULL,
    paid_at         TIMESTAMP NULL,
    notes           VARCHAR(500) NULL,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_payments_ride
        FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
    CONSTRAINT fk_payments_agency
        FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE,
    CONSTRAINT fk_payments_driver
        FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE,
    UNIQUE KEY unique_ride_payment (ride_id, driver_id),
    CONSTRAINT chk_payments_amount CHECK (trip_amount >= 0)
) ENGINE=InnoDB;

-- ============================================================
-- 12. notifications — event log + in-app bell
-- ============================================================

CREATE TABLE notifications (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    user_id     INT NOT NULL,
    ride_id     INT NULL,
    type        ENUM(
                    'ride_match',
                    'ride_update',
                    'cancellation',
                    'reconfirmation',
                    'payment_update',
                    'last_minute_ride',
                    'verification',
                    'message',
                    'general'
                ) NOT NULL,
    title       VARCHAR(255) NOT NULL,
    message     TEXT NOT NULL,
    is_read     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_notifications_user
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_notifications_ride
        FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ============================================================
-- 13. messages — ride-scoped communication
-- ============================================================

CREATE TABLE messages (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    ride_id     INT NOT NULL,
    sender_id   INT NOT NULL,
    receiver_id INT NOT NULL,
    content     TEXT NOT NULL,
    is_read     BOOLEAN NOT NULL DEFAULT FALSE,
    sent_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_messages_ride
        FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
    CONSTRAINT fk_messages_sender
        FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_messages_receiver
        FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ============================================================
-- 14. ride_events — append-only audit trail
--     Used for trip history, debugging, and the viva demo.
-- ============================================================

CREATE TABLE ride_events (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    ride_id     INT NOT NULL,
    actor_user_id INT NULL,
    event_type  VARCHAR(50) NOT NULL,
    metadata    JSON NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_events_ride
        FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
    CONSTRAINT fk_events_actor
        FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ============================================================
-- 15. ride_tracking — GPS breadcrumbs sent by the driver
--
-- This is an append-only location log. The latest row is the
-- driver's current position. Old rows are cheap to prune and the
-- table is never used to decide eligibility or payment.
-- ============================================================

CREATE TABLE ride_tracking (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    ride_id     INT NOT NULL,
    driver_id   INT NOT NULL,
    latitude    DECIMAL(10,7) NOT NULL,
    longitude   DECIMAL(10,7) NOT NULL,
    accuracy_m  DECIMAL(8,2) NULL,
    speed_kmph  DECIMAL(6,2) NULL,
    heading     DECIMAL(6,2) NULL,
    recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_tracking_ride
        FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
    CONSTRAINT fk_tracking_driver
        FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE,
    CONSTRAINT chk_tracking_latitude CHECK (latitude BETWEEN -90 AND 90),
    CONSTRAINT chk_tracking_longitude CHECK (longitude BETWEEN -180 AND 180),
    KEY idx_tracking_ride_time (ride_id, recorded_at),
    KEY idx_tracking_driver_time (driver_id, recorded_at)
) ENGINE=InnoDB;

-- ============================================================
-- 16. schema_migrations — which migrations are already applied
-- ============================================================

CREATE TABLE schema_migrations (
    version     VARCHAR(64) PRIMARY KEY,
    applied_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ============================================================
-- INDEXES
-- ============================================================

-- Driver eligibility: available drivers, per agency approval
CREATE INDEX idx_drivers_available ON drivers (is_available);
CREATE INDEX idx_adv_driver_status ON agency_driver_verifications (driver_id, status);
CREATE INDEX idx_adv_agency_status ON agency_driver_verifications (agency_id, status);

-- Vehicle matching
CREATE INDEX idx_vehicles_match ON vehicles (driver_id, is_active, vehicle_type, seating_capacity);

-- Preferences
CREATE INDEX idx_preferences_driver ON driver_preferences (driver_id, is_active);

-- Rides
CREATE INDEX idx_rides_status_date ON rides (status, pickup_date);
CREATE INDEX idx_rides_agency ON rides (agency_id, status);
CREATE INDEX idx_rides_last_minute ON rides (is_last_minute, status, pickup_date);
CREATE INDEX idx_rides_deadline ON rides (status, acceptance_deadline);

-- Applications and assignments
CREATE INDEX idx_applications_ride ON ride_applications (ride_id, response, responded_at);
CREATE INDEX idx_assignments_ride ON ride_assignments (ride_id, assignment_type, status);
CREATE INDEX idx_assignments_driver ON ride_assignments (driver_id, status);

-- Payments
CREATE INDEX idx_payments_driver ON payments (driver_id, payment_status);
CREATE INDEX idx_payments_agency ON payments (agency_id, payment_status);

-- Notifications and messages
CREATE INDEX idx_notifications_user ON notifications (user_id, is_read, created_at);
CREATE INDEX idx_messages_ride ON messages (ride_id, sent_at);
CREATE INDEX idx_messages_receiver ON messages (receiver_id, is_read);

-- Audit
CREATE INDEX idx_events_ride ON ride_events (ride_id, created_at);

-- Document OCR: find documents that are about to expire.
CREATE INDEX idx_documents_expiry ON documents (extracted_expiry_date);

-- ============================================================
-- BASELINE MIGRATION MARKERS
-- A fresh database already contains everything from 001 and 002.
-- ============================================================

INSERT INTO schema_migrations (version) VALUES
    ('001_shared_driver_verification'),
    ('002_per_agency_verification'),
    ('003_realtime_tracking_payments'),
    ('004_preference_area_matching'),
    ('005_document_ocr');
