-- ============================================================
-- Migration 004 — GPS area matching for driver preferences
--
-- Run once on an existing database:
--   node database/run-sql.js database/migrations/004_preference_area_matching.sql
--
-- Then backfill coordinates for preferences that already exist:
--   node backend/scripts/backfill-preference-geocodes.js
--
-- A fresh install already gets all of this from schema.sql.
-- ============================================================

USE triplink;

ALTER TABLE driver_preferences
    ADD COLUMN preferred_pickup_lat      DECIMAL(10,7) NULL,
    ADD COLUMN preferred_pickup_lng      DECIMAL(10,7) NULL,
    ADD COLUMN preferred_destination_lat DECIMAL(10,7) NULL,
    ADD COLUMN preferred_destination_lng DECIMAL(10,7) NULL,
    ADD COLUMN match_radius_km           INT NOT NULL DEFAULT 10,
    ADD COLUMN geocoded_at               DATETIME NULL,
    ADD CONSTRAINT chk_preferences_radius
        CHECK (match_radius_km BETWEEN 1 AND 50);

INSERT IGNORE INTO schema_migrations (version)
VALUES ('004_preference_area_matching');
