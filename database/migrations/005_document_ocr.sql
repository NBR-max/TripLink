-- ============================================================
-- Migration 005 — advisory document OCR
--
-- Adds the fields filled by the AI service after a driver uploads a
-- document. OCR never approves or rejects anyone; it only extracts a
-- document number and an expiry date for a human to confirm.
--
-- Run once on an existing database:
--   node database/run-sql.js database/migrations/005_document_ocr.sql
--
-- A fresh install already gets all of this from schema.sql.
-- ============================================================

USE triplink;

ALTER TABLE documents
    ADD COLUMN ocr_status ENUM('pending', 'processed', 'unavailable', 'failed', 'confirmed')
        NOT NULL DEFAULT 'pending',
    ADD COLUMN ocr_engine VARCHAR(40) NULL,
    ADD COLUMN ocr_confidence DECIMAL(5,2) NULL,
    ADD COLUMN extracted_document_number VARCHAR(100) NULL,
    ADD COLUMN extracted_expiry_date DATE NULL,
    ADD COLUMN ocr_text MEDIUMTEXT NULL,
    ADD COLUMN ocr_processed_at DATETIME NULL,
    ADD INDEX idx_documents_expiry (extracted_expiry_date);

INSERT IGNORE INTO schema_migrations (version)
VALUES ('005_document_ocr');
