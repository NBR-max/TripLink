-- Run once on an existing TripLink database before deploying this version.
ALTER TABLE users
    MODIFY password_hash VARCHAR(255) NULL,
    ADD COLUMN auth_provider ENUM('local', 'google') NOT NULL DEFAULT 'local' AFTER password_hash,
    ADD COLUMN google_subject VARCHAR(255) NULL UNIQUE AFTER auth_provider;

ALTER TABLE drivers
    MODIFY license_number VARCHAR(50) NULL,
    ADD COLUMN verified_by_agency_id INT NULL AFTER is_verified,
    ADD COLUMN verified_at TIMESTAMP NULL AFTER verified_by_agency_id,
    ADD CONSTRAINT fk_drivers_verified_by_agency
        FOREIGN KEY (verified_by_agency_id) REFERENCES agencies(id) ON DELETE SET NULL;

ALTER TABLE documents
    ADD COLUMN reviewed_by_agency_id INT NULL AFTER verified_at,
    ADD COLUMN review_notes VARCHAR(500) NULL AFTER reviewed_by_agency_id,
    ADD CONSTRAINT fk_documents_reviewed_by_agency
        FOREIGN KEY (reviewed_by_agency_id) REFERENCES agencies(id) ON DELETE SET NULL,
    ADD UNIQUE KEY unique_driver_document_type (driver_id, document_type);

CREATE TABLE agency_driver_verifications (
    id INT AUTO_INCREMENT PRIMARY KEY,
    agency_id INT NOT NULL,
    driver_id INT NOT NULL,
    status ENUM('approved', 'rejected') NOT NULL,
    notes VARCHAR(500) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY unique_agency_driver_verification (agency_id, driver_id),
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE,
    FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE
);
