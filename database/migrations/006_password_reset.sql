-- ============================================================
-- Migration 006 — forgot password
--
-- Adds the one-time code table used by the email/phone password
-- reset flow. Codes are stored as bcrypt hashes, expire after ten
-- minutes, and are consumed after a successful reset.
--
-- Run once on an existing database:
--   node database/run-sql.js database/migrations/006_password_reset.sql
--
-- A fresh install already gets this table from schema.sql.
-- ============================================================

USE triplink;

CREATE TABLE IF NOT EXISTS password_reset_codes (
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

INSERT IGNORE INTO schema_migrations (version)
VALUES ('006_password_reset');
