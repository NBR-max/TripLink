-- ============================================================
-- TripLink migration 002 — per-agency verification + audit
--
-- Run ONCE on an existing database that already has migration 001.
-- Fresh installs should use database/schema.sql instead.
--
-- What this migration does:
--   1. Adds 'pending' to agency_driver_verifications.status
--      and records when the review happened.
--   2. Adds completion/cancellation timestamps to rides.
--   3. Adds cancellation/reconfirmation audit fields to assignments.
--   4. Enforces ONE active primary driver per ride at DB level.
--   5. Adds payment notes, preference is_active, notification types.
--   6. Creates the ride_events audit table.
--   7. Backfills per-agency approvals from the legacy global flag.
--   8. Records the migration version.
--
-- Safety checks (run these first; both must return no rows):
--
--   SELECT ride_id, COUNT(*) AS c
--   FROM ride_assignments
--   WHERE assignment_type = 'primary'
--     AND status IN ('confirmed', 'reconfirmation_pending')
--   GROUP BY ride_id HAVING c > 1;
--
--   SELECT id, ride_id, assignment_type, backup_order
--   FROM ride_assignments
--   WHERE (assignment_type = 'backup'
--          AND (backup_order IS NULL OR backup_order <= 0))
--      OR (assignment_type = 'primary' AND backup_order IS NOT NULL);
-- ============================================================

USE triplink;

CREATE TABLE IF NOT EXISTS schema_migrations (
    version     VARCHAR(64) PRIMARY KEY,
    applied_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 1. Verification lifecycle
-- ------------------------------------------------------------

ALTER TABLE agency_driver_verifications
    MODIFY COLUMN status ENUM('pending', 'approved', 'rejected')
        NOT NULL DEFAULT 'pending',
    ADD COLUMN reviewed_at TIMESTAMP NULL AFTER notes;

UPDATE agency_driver_verifications
SET reviewed_at = updated_at
WHERE status IN ('approved', 'rejected')
  AND reviewed_at IS NULL;

-- ------------------------------------------------------------
-- 2. Ride lifecycle timestamps
-- ------------------------------------------------------------

ALTER TABLE rides
    ADD COLUMN completed_at DATETIME NULL AFTER is_last_minute,
    ADD COLUMN cancelled_at DATETIME NULL AFTER completed_at;

UPDATE rides SET completed_at = updated_at
WHERE status = 'completed' AND completed_at IS NULL;

UPDATE rides SET cancelled_at = updated_at
WHERE status = 'cancelled' AND cancelled_at IS NULL;

-- ------------------------------------------------------------
-- 3. Assignment audit fields + one-active-primary guarantee
-- ------------------------------------------------------------

ALTER TABLE ride_assignments
    ADD COLUMN reconfirmation_requested_at DATETIME NULL
        AFTER reconfirmation_deadline,
    ADD COLUMN cancelled_at DATETIME NULL
        AFTER reconfirmation_requested_at,
    ADD COLUMN cancellation_reason VARCHAR(255) NULL
        AFTER cancelled_at,
    -- VIRTUAL (not STORED): MySQL rejects a foreign key on ride_id
    -- when a STORED generated column also references ride_id.
    ADD COLUMN active_primary_ride_id INT
        GENERATED ALWAYS AS (
            CASE
                WHEN assignment_type = 'primary'
                 AND status IN ('confirmed', 'reconfirmation_pending')
                THEN ride_id
                ELSE NULL
            END
        ) VIRTUAL,
    ADD UNIQUE KEY uq_one_active_primary (active_primary_ride_id),
    ADD CONSTRAINT chk_backup_order CHECK (
        (assignment_type = 'backup'
         AND backup_order IS NOT NULL
         AND backup_order > 0)
        OR (assignment_type = 'primary' AND backup_order IS NULL)
    );

-- ------------------------------------------------------------
-- 4. Payments, preferences, notifications
-- ------------------------------------------------------------

ALTER TABLE payments
    ADD COLUMN notes VARCHAR(500) NULL AFTER paid_at;

ALTER TABLE driver_preferences
    ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE AFTER max_distance_km;

ALTER TABLE notifications
    MODIFY COLUMN type ENUM(
        'ride_match',
        'ride_update',
        'cancellation',
        'reconfirmation',
        'payment_update',
        'last_minute_ride',
        'verification',
        'message',
        'general'
    ) NOT NULL;

-- ------------------------------------------------------------
-- 5. Audit table
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ride_events (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    ride_id       INT NOT NULL,
    actor_user_id INT NULL,
    event_type    VARCHAR(50) NOT NULL,
    metadata      JSON NULL,
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_events_ride
        FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
    CONSTRAINT fk_events_actor
        FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_events_ride (ride_id, created_at)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 6. Normalize nullability to match schema.sql
-- ------------------------------------------------------------

UPDATE users SET is_active = TRUE WHERE is_active IS NULL;
ALTER TABLE users MODIFY COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE drivers SET is_verified = FALSE WHERE is_verified IS NULL;
UPDATE drivers SET is_available = TRUE WHERE is_available IS NULL;
ALTER TABLE drivers
    MODIFY COLUMN is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    MODIFY COLUMN is_available BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE rides SET is_last_minute = FALSE WHERE is_last_minute IS NULL;
UPDATE rides SET trip_type = 'one_way' WHERE trip_type IS NULL;
ALTER TABLE rides
    MODIFY COLUMN trip_type ENUM('one_way', 'round_trip') NOT NULL DEFAULT 'one_way',
    MODIFY COLUMN is_last_minute BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE ride_assignments SET status = 'confirmed' WHERE status IS NULL;
ALTER TABLE ride_assignments
    MODIFY COLUMN status ENUM('confirmed', 'cancelled', 'reconfirmation_pending', 'completed')
        NOT NULL DEFAULT 'confirmed';

UPDATE payments SET payment_status = 'pending' WHERE payment_status IS NULL;
ALTER TABLE payments
    MODIFY COLUMN payment_status ENUM('pending', 'paid') NOT NULL DEFAULT 'pending';

UPDATE documents SET verification_status = 'pending' WHERE verification_status IS NULL;
ALTER TABLE documents
    MODIFY COLUMN verification_status ENUM('pending', 'verified', 'rejected')
        NOT NULL DEFAULT 'pending';

UPDATE driver_preferences SET preferred_shift = 'any' WHERE preferred_shift IS NULL;
ALTER TABLE driver_preferences
    MODIFY COLUMN preferred_shift ENUM('morning', 'afternoon', 'evening', 'night', 'any')
        NOT NULL DEFAULT 'any';

-- ------------------------------------------------------------
-- 7. Backfill per-agency approvals from the legacy global flag
--
-- INSERT IGNORE preserves any decision an agency has already
-- made. We never overwrite a rejection with an approval.
-- ------------------------------------------------------------

INSERT IGNORE INTO agency_driver_verifications
    (agency_id, driver_id, status, notes, reviewed_at)
SELECT
    d.verified_by_agency_id,
    d.id,
    'approved',
    'Backfilled from legacy global verification',
    COALESCE(d.verified_at, NOW())
FROM drivers d
WHERE d.is_verified = TRUE
  AND d.verified_by_agency_id IS NOT NULL;

-- Recompute the display badge from the new source of truth.
UPDATE drivers d
LEFT JOIN (
    SELECT driver_id, COUNT(*) AS approved_count
    FROM agency_driver_verifications
    WHERE status = 'approved'
    GROUP BY driver_id
) a ON a.driver_id = d.id
SET d.is_verified = COALESCE(a.approved_count > 0, FALSE);

-- ------------------------------------------------------------
-- 8. Indexes
-- ------------------------------------------------------------

CREATE INDEX idx_adv_driver_status
    ON agency_driver_verifications (driver_id, status);
CREATE INDEX idx_adv_agency_status
    ON agency_driver_verifications (agency_id, status);
CREATE INDEX idx_vehicles_eligibility
    ON vehicles (driver_id, is_active, vehicle_type, seating_capacity);
CREATE INDEX idx_preferences_driver_active
    ON driver_preferences (driver_id, is_active);
CREATE INDEX idx_rides_last_minute
    ON rides (is_last_minute, status, pickup_date);
CREATE INDEX idx_rides_deadline
    ON rides (status, acceptance_deadline);
CREATE INDEX idx_assignments_driver
    ON ride_assignments (driver_id, status);
CREATE INDEX idx_messages_ride
    ON messages (ride_id, sent_at);
CREATE INDEX idx_messages_receiver
    ON messages (receiver_id, is_read);

-- ------------------------------------------------------------
-- 9. Record versions
-- ------------------------------------------------------------

INSERT INTO schema_migrations (version) VALUES
    ('001_shared_driver_verification'),
    ('002_per_agency_verification')
ON DUPLICATE KEY UPDATE applied_at = applied_at;
