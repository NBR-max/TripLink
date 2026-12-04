-- ============================================================
-- Migration 003 — realtime, GPS tracking, driver payment demand
--
-- Run once on an existing database:
--   node database/run-sql.js database/migrations/003_realtime_tracking_payments.sql
--
-- A fresh install already gets all of this from schema.sql.
-- ============================================================

USE triplink;

-- 1. Ride-level geocodes + the driver's "trip completed" request.
ALTER TABLE rides
    ADD COLUMN completion_requested_at DATETIME NULL AFTER completed_at,
    ADD COLUMN pickup_lat              DECIMAL(10,7) NULL AFTER completion_requested_at,
    ADD COLUMN pickup_lng              DECIMAL(10,7) NULL AFTER pickup_lat,
    ADD COLUMN destination_lat         DECIMAL(10,7) NULL AFTER pickup_lng,
    ADD COLUMN destination_lng         DECIMAL(10,7) NULL AFTER destination_lat,
    ADD COLUMN geocoded_at             DATETIME NULL AFTER destination_lng;

-- 2. Who raised the payment demand (driver request vs agency entry).
ALTER TABLE payments
    ADD COLUMN requested_by ENUM('agency', 'driver') NOT NULL DEFAULT 'agency'
        AFTER payment_status,
    ADD COLUMN requested_at DATETIME NULL AFTER requested_by;

-- 3. Append-only GPS breadcrumbs.
CREATE TABLE IF NOT EXISTS ride_tracking (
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

INSERT IGNORE INTO schema_migrations (version)
VALUES ('003_realtime_tracking_payments');
