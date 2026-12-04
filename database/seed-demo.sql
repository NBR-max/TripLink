-- ============================================================
-- TripLink demo seed data
--
-- WARNING: this file deletes every user whose email ends with
-- "@triplink.demo" and re-creates them. Cascading foreign keys
-- also delete their agencies, drivers, rides, assignments,
-- payments and messages. Never use it on production data.
--
-- Demo logins (password is the same for each role):
--   agency1@triplink.demo  / Agency@123   Skyline Travels
--   agency2@triplink.demo  / Agency@123   MetroMove Fleet
--   driver1@triplink.demo  / Driver@123   Arjun Rao  (sedan)
--   driver2@triplink.demo  / Driver@123   Meera Shah (SUV)
--   driver3@triplink.demo  / Driver@123   Farhan Ali (sedan, no preferences)
--   driver4@triplink.demo  / Driver@123   Deepa Nair (van)
--
-- Demo documents live at:
--   backend/uploads/demo-driving-licence.pdf
--   backend/uploads/demo-vehicle-registration.pdf
--
-- Run with:
--   mysql -u root -p triplink < database/seed-demo.sql
-- or paste it into MySQL Workbench.
-- ============================================================

USE triplink;

DELETE FROM users WHERE email LIKE '%@triplink.demo';

-- ------------------------------------------------------------
-- Agencies
-- ------------------------------------------------------------

INSERT INTO users (email, password_hash, role)
VALUES ('agency1@triplink.demo',
        '$2b$10$LiJ4bSopRF9LOZy8k6.Bfu/naNREYrxiuLAZE7emhD/H2eSNaLiVa',
        'agency');
SET @u_a1 = LAST_INSERT_ID();

INSERT INTO agencies (user_id, company_name, contact_person, phone, address)
VALUES (@u_a1, 'Skyline Travels', 'Priya Menon', '9000000001',
        'Indiranagar, Bengaluru');
SET @a1 = LAST_INSERT_ID();

INSERT INTO users (email, password_hash, role)
VALUES ('agency2@triplink.demo',
        '$2b$10$LiJ4bSopRF9LOZy8k6.Bfu/naNREYrxiuLAZE7emhD/H2eSNaLiVa',
        'agency');
SET @u_a2 = LAST_INSERT_ID();

INSERT INTO agencies (user_id, company_name, contact_person, phone, address)
VALUES (@u_a2, 'MetroMove Fleet', 'Rakesh Iyer', '9000000002',
        'HSR Layout, Bengaluru');
SET @a2 = LAST_INSERT_ID();

-- ------------------------------------------------------------
-- Drivers
-- ------------------------------------------------------------

INSERT INTO users (email, password_hash, role)
VALUES ('driver1@triplink.demo',
        '$2b$10$0C63og/S7txwuAjgVCU.DOPTvYii3yBIpIrCMs74dLdaO6jz7VtQ6',
        'driver');
SET @u_d1 = LAST_INSERT_ID();

INSERT INTO drivers (user_id, full_name, phone, license_number,
                     is_verified, verified_by_agency_id, verified_at, is_available)
VALUES (@u_d1, 'Arjun Rao', '9100000001', 'KA0120180001234',
        TRUE, @a1, NOW(), TRUE);
SET @d1 = LAST_INSERT_ID();

INSERT INTO vehicles (driver_id, vehicle_type, vehicle_make, vehicle_model,
                      vehicle_year, registration_number, seating_capacity)
VALUES (@d1, 'sedan', 'Maruti Suzuki', 'Dzire', 2021, 'KA01AB1234', 4);
SET @v1 = LAST_INSERT_ID();

INSERT INTO driver_preferences
    (driver_id, preferred_pickup_location, preferred_pickup_lat, preferred_pickup_lng,
     preferred_destination, preferred_destination_lat, preferred_destination_lng,
     preferred_shift, max_distance_km, match_radius_km, geocoded_at)
VALUES (@d1, 'Koramangala', 12.9352, 77.6245, 'Whitefield', 12.9698, 77.7500,
        'morning', 30, 10, NOW());

-- Area-match demo. These words do not match R8 ("Bidadi, Wonderla" to
-- "Ramohalli Gate, Kumbalagudu"), but the two pairs of coordinates are within
-- 10 km, so the ride still appears in Arjun's "Matching" tab and notifies him.
INSERT INTO driver_preferences
    (driver_id, preferred_pickup_location, preferred_pickup_lat, preferred_pickup_lng,
     preferred_destination, preferred_destination_lat, preferred_destination_lng,
     preferred_shift, max_distance_km, match_radius_km, geocoded_at)
VALUES (@d1, 'Bidadi Town', 12.7950, 77.3800, 'Kumbalagodu', 12.8990, 77.4610,
        'any', 30, 10, NOW());

INSERT INTO users (email, password_hash, role)
VALUES ('driver2@triplink.demo',
        '$2b$10$0C63og/S7txwuAjgVCU.DOPTvYii3yBIpIrCMs74dLdaO6jz7VtQ6',
        'driver');
SET @u_d2 = LAST_INSERT_ID();

INSERT INTO drivers (user_id, full_name, phone, license_number,
                     is_verified, verified_by_agency_id, verified_at, is_available)
VALUES (@u_d2, 'Meera Shah', '9100000002', 'KA0220190005678',
        TRUE, @a1, NOW(), TRUE);
SET @d2 = LAST_INSERT_ID();

INSERT INTO vehicles (driver_id, vehicle_type, vehicle_make, vehicle_model,
                      vehicle_year, registration_number, seating_capacity)
VALUES (@d2, 'suv', 'Toyota', 'Innova', 2022, 'KA02CD5678', 6);
SET @v2 = LAST_INSERT_ID();

INSERT INTO driver_preferences
    (driver_id, preferred_pickup_location, preferred_pickup_lat, preferred_pickup_lng,
     preferred_destination, preferred_destination_lat, preferred_destination_lng,
     preferred_shift, max_distance_km, match_radius_km, geocoded_at)
VALUES (@d2, 'Indiranagar', 12.9719, 77.6412, 'Electronic City', 12.8452, 77.6602,
        'any', 40, 12, NOW());

INSERT INTO users (email, password_hash, role)
VALUES ('driver3@triplink.demo',
        '$2b$10$0C63og/S7txwuAjgVCU.DOPTvYii3yBIpIrCMs74dLdaO6jz7VtQ6',
        'driver');
SET @u_d3 = LAST_INSERT_ID();

INSERT INTO drivers (user_id, full_name, phone, license_number,
                     is_verified, verified_by_agency_id, verified_at, is_available)
VALUES (@u_d3, 'Farhan Ali', '9100000003', 'KA0320200009012',
        TRUE, @a1, NOW(), TRUE);
SET @d3 = LAST_INSERT_ID();

INSERT INTO vehicles (driver_id, vehicle_type, vehicle_make, vehicle_model,
                      vehicle_year, registration_number, seating_capacity)
VALUES (@d3, 'sedan', 'Hyundai', 'Aura', 2020, 'KA03EF9012', 4);
SET @v3 = LAST_INSERT_ID();

-- Farhan intentionally has NO route preferences, so he appears
-- only in "All Opportunities", never in "Matching".

INSERT INTO users (email, password_hash, role)
VALUES ('driver4@triplink.demo',
        '$2b$10$0C63og/S7txwuAjgVCU.DOPTvYii3yBIpIrCMs74dLdaO6jz7VtQ6',
        'driver');
SET @u_d4 = LAST_INSERT_ID();

INSERT INTO drivers (user_id, full_name, phone, license_number,
                     is_verified, verified_by_agency_id, verified_at, is_available)
VALUES (@u_d4, 'Deepa Nair', '9100000004', 'KA0420210003456',
        TRUE, @a2, NOW(), TRUE);
SET @d4 = LAST_INSERT_ID();

INSERT INTO vehicles (driver_id, vehicle_type, vehicle_make, vehicle_model,
                      vehicle_year, registration_number, seating_capacity)
VALUES (@d4, 'van', 'Force', 'Traveller', 2021, 'KA04GH3456', 7);
SET @v4 = LAST_INSERT_ID();

INSERT INTO driver_preferences
    (driver_id, preferred_pickup_location, preferred_pickup_lat, preferred_pickup_lng,
     preferred_destination, preferred_destination_lat, preferred_destination_lng,
     preferred_shift, max_distance_km, match_radius_km, geocoded_at)
VALUES (@d4, 'Whitefield', 12.9698, 77.7500, 'Kempegowda Airport', 13.1986, 77.7066,
        'night', 50, 10, NOW());

-- ------------------------------------------------------------
-- Documents (central evidence, shared across agencies)
-- ------------------------------------------------------------

INSERT INTO documents (driver_id, document_type, document_url,
                       verification_status, verified_at,
                       ocr_status, ocr_engine, ocr_confidence,
                       extracted_document_number, extracted_expiry_date,
                       ocr_processed_at)
VALUES
    (@d1, 'driving_license',      '/uploads/demo-driving-licence.pdf',      'verified', NOW(),
     'processed', 'demo_seed', 100.00, 'KA0120180001234', '2034-12-31', NOW()),
    (@d1, 'vehicle_registration', '/uploads/demo-vehicle-registration.pdf', 'verified', NOW(),
     'processed', 'demo_seed', 100.00, 'KA01AB1234', NULL, NOW()),
    (@d2, 'driving_license',      '/uploads/demo-driving-licence.pdf',      'verified', NOW(),
     'processed', 'demo_seed', 100.00, 'KA0120180001234', '2034-12-31', NOW()),
    (@d2, 'vehicle_registration', '/uploads/demo-vehicle-registration.pdf', 'verified', NOW(),
     'processed', 'demo_seed', 100.00, 'KA01AB1234', NULL, NOW()),
    (@d3, 'driving_license',      '/uploads/demo-driving-licence.pdf',      'verified', NOW(),
     'processed', 'demo_seed', 100.00, 'KA0120180001234', '2034-12-31', NOW()),
    (@d3, 'vehicle_registration', '/uploads/demo-vehicle-registration.pdf', 'verified', NOW(),
     'processed', 'demo_seed', 100.00, 'KA01AB1234', NULL, NOW()),
    (@d4, 'driving_license',      '/uploads/demo-driving-licence.pdf',      'verified', NOW(),
     'processed', 'demo_seed', 100.00, 'KA0120180001234', '2034-12-31', NOW()),
    (@d4, 'vehicle_registration', '/uploads/demo-vehicle-registration.pdf', 'verified', NOW(),
     'processed', 'demo_seed', 100.00, 'KA01AB1234', NULL, NOW());

-- ------------------------------------------------------------
-- Per-agency approvals
--
-- Agency 1 approves Arjun, Meera and Farhan.
-- Agency 2 approves Meera and Deepa.
-- Agency 2 has a PENDING review for Farhan (demonstrates isolation).
-- ------------------------------------------------------------

INSERT INTO agency_driver_verifications
    (agency_id, driver_id, status, notes, reviewed_at)
VALUES
    (@a1, @d1, 'approved', 'Licence and RC verified.', NOW()),
    (@a1, @d2, 'approved', 'Licence and RC verified.', NOW()),
    (@a1, @d3, 'approved', 'Licence and RC verified.', NOW()),
    (@a2, @d2, 'approved', 'Documents verified by MetroMove.', NOW()),
    (@a2, @d4, 'approved', 'Documents verified by MetroMove.', NOW()),
    (@a2, @d3, 'pending',  'Review not started yet.', NULL);

-- ------------------------------------------------------------
-- Rides
-- ------------------------------------------------------------

SET @tomorrow = DATE_ADD(CURDATE(), INTERVAL 1 DAY);
SET @in2days  = DATE_ADD(CURDATE(), INTERVAL 2 DAY);
SET @today    = CURDATE();
SET @d3ago    = DATE_SUB(CURDATE(), INTERVAL 3 DAY);
SET @d5ago    = DATE_SUB(CURDATE(), INTERVAL 5 DAY);

-- R1: open, matches Arjun's morning preference
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status)
VALUES
    (@a1, 'Koramangala', 'Whitefield', @tomorrow, '09:00:00', '08:45:00',
     18.0, 'one_way', 'sedan', 3, 850.00,
     '[DEMO] Pickup at the main gate. Ask for the transport desk.',
     TIMESTAMP(@tomorrow, '07:00:00'), 'open');
SET @r1 = LAST_INSERT_ID();

-- R2: open, SUV, matches Meera's preferences
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status)
VALUES
    (@a1, 'Indiranagar', 'Electronic City', @tomorrow, '14:00:00', '13:50:00',
     22.0, 'one_way', 'suv', 5, 1200.00,
     '[DEMO] Two pickup points on the same road.',
     TIMESTAMP(@tomorrow, '12:00:00'), 'open');
SET @r2 = LAST_INSERT_ID();

-- R3: assigned, demonstrates primary + backup
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status)
VALUES
    (@a1, 'MG Road', 'Hebbal', @tomorrow, '08:00:00', '07:45:00',
     12.0, 'one_way', 'sedan', 2, 600.00,
     '[DEMO] Assigned ride with one backup driver.',
     TIMESTAMP(@today, '20:00:00'), 'assigned');
SET @r3 = LAST_INSERT_ID();

-- R4: open, van, night shift
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status)
VALUES
    (@a1, 'Whitefield', 'Kempegowda Airport', @in2days, '22:00:00', '21:40:00',
     45.0, 'one_way', 'van', 6, 1800.00,
     '[DEMO] Night airport transfer. Luggage space required.',
     TIMESTAMP(@in2days, '20:00:00'), 'open');
SET @r4 = LAST_INSERT_ID();

-- R5: completed, pending payment
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status, completed_at)
VALUES
    (@a1, 'Jayanagar', 'BTM Layout', @d3ago, '09:00:00', '08:50:00',
     10.0, 'one_way', 'sedan', 2, 500.00,
     '[DEMO] Completed ride with pending payment.',
     TIMESTAMP(@d3ago, '07:00:00'), 'completed', TIMESTAMP(@d3ago, '11:00:00'));
SET @r5 = LAST_INSERT_ID();

-- R6: last-minute board (Agency 2)
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status, is_last_minute)
VALUES
    (@a2, 'HSR Layout', 'Marathahalli', DATE(DATE_ADD(NOW(), INTERVAL 3 HOUR)),
     TIME(DATE_ADD(NOW(), INTERVAL 3 HOUR)), NULL,
     12.0, 'one_way', 'sedan', 2, 450.00,
     '[DEMO] Urgent replacement needed. Original driver cancelled.',
     -- A last-minute ride stays claimable until its pickup moment.
     DATE_ADD(NOW(), INTERVAL 3 HOUR), 'open', TRUE);
SET @r6 = LAST_INSERT_ID();

-- R7: completed, paid (Agency 2)
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status, completed_at)
VALUES
    (@a2, 'Electronic City', 'Indiranagar', @d5ago, '18:00:00', '17:50:00',
     20.0, 'one_way', 'suv', 4, 900.00,
     '[DEMO] Completed ride with settled payment.',
     TIMESTAMP(@d5ago, '16:00:00'), 'completed', TIMESTAMP(@d5ago, '20:00:00'));
SET @r7 = LAST_INSERT_ID();

-- R8: open, GPS area-match demo (Agency 1)
--
-- Arjun's second preference says "Bidadi Town" -> "Kumbalagodu".
-- This ride says "Bidadi, Wonderla" -> "Ramohalli Gate, Kumbalagudu".
-- The words do not contain each other, so text matching alone would hide it.
-- The coordinates are within 10 km, so area matching shows it and notifies him.
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status,
     pickup_lat, pickup_lng, destination_lat, destination_lng, geocoded_at)
VALUES
    (@a1, 'Bidadi, Wonderla', 'Ramohalli Gate, Kumbalagudu', @tomorrow, '09:00:00', '08:45:00',
     14.0, 'one_way', 'sedan', 2, 700.00,
     '[DEMO] Area-match ride. Pickup is near Bidadi; drop is near Kumbalagodu.',
     TIMESTAMP(@tomorrow, '07:00:00'), 'open',
     12.8340, 77.4010, 12.8830, 77.4380, NOW());
SET @r8 = LAST_INSERT_ID();

-- ------------------------------------------------------------
-- Historical demand (for the demand-forecast demo)
--
-- Six weeks of completed rides so the forecast has a real sample.
-- The pattern is deliberately stable: weekday shuttles and a few
-- weekend airport runs. created_at is back-dated so these rows sit
-- below the live demo rides in "Recent ride requirements".
--
-- WEEKDAY(): 0=Mon ... 4=Fri, 5=Sat, 6=Sun.
-- ------------------------------------------------------------

-- Skyline Travels: morning shuttle, 2 rides Mon/Wed/Fri, 1 on Tue/Thu.
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status, completed_at, created_at)
WITH RECURSIVE seq AS (
    SELECT 1 AS n
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 42
),
days AS (
    SELECT DATE_SUB(CURDATE(), INTERVAL n DAY) AS day FROM seq
),
weekdays AS (
    SELECT day FROM days WHERE WEEKDAY(day) < 5
),
multiples AS (
    SELECT 1 AS k UNION ALL SELECT 2
)
SELECT
    @a1, 'Koramangala', 'Whitefield', w.day, '09:00:00', '08:45:00',
    18.0, 'one_way', 'sedan', 3, 850.00,
    '[DEMO] Historical morning shuttle (forecast history).',
    TIMESTAMP(w.day, '07:00:00'), 'completed',
    TIMESTAMP(w.day, '11:00:00'),
    TIMESTAMP(DATE_SUB(w.day, INTERVAL 1 DAY), '18:00:00')
FROM weekdays w
CROSS JOIN multiples m
WHERE m.k <= CASE WHEN WEEKDAY(w.day) IN (0, 2, 4) THEN 2 ELSE 1 END;

-- Skyline Travels: evening return shuttle, every weekday.
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status, completed_at, created_at)
WITH RECURSIVE seq AS (
    SELECT 1 AS n
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 42
),
days AS (
    SELECT DATE_SUB(CURDATE(), INTERVAL n DAY) AS day FROM seq
)
SELECT
    @a1, 'Whitefield', 'Koramangala', d.day, '18:00:00', '17:45:00',
    18.0, 'one_way', 'sedan', 3, 800.00,
    '[DEMO] Historical evening shuttle (forecast history).',
    TIMESTAMP(d.day, '16:00:00'), 'completed',
    TIMESTAMP(d.day, '20:00:00'),
    TIMESTAMP(DATE_SUB(d.day, INTERVAL 1 DAY), '18:00:00')
FROM days d
WHERE WEEKDAY(d.day) < 5;

-- Skyline Travels: midday SUV run on Tuesdays and Thursdays.
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status, completed_at, created_at)
WITH RECURSIVE seq AS (
    SELECT 1 AS n
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 42
),
days AS (
    SELECT DATE_SUB(CURDATE(), INTERVAL n DAY) AS day FROM seq
)
SELECT
    @a1, 'Indiranagar', 'Electronic City', d.day, '14:00:00', '13:50:00',
    22.0, 'one_way', 'suv', 5, 1200.00,
    '[DEMO] Historical midday run (forecast history).',
    TIMESTAMP(d.day, '12:00:00'), 'completed',
    TIMESTAMP(d.day, '16:00:00'),
    TIMESTAMP(DATE_SUB(d.day, INTERVAL 1 DAY), '18:00:00')
FROM days d
WHERE WEEKDAY(d.day) IN (1, 3);

-- Skyline Travels: weekend airport run, one per weekend day.
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status, completed_at, created_at)
WITH RECURSIVE seq AS (
    SELECT 1 AS n
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 42
),
days AS (
    SELECT DATE_SUB(CURDATE(), INTERVAL n DAY) AS day FROM seq
)
SELECT
    @a1, 'Whitefield', 'Kempegowda Airport', d.day, '22:00:00', '21:40:00',
    45.0, 'one_way', 'van', 4, 1800.00,
    '[DEMO] Historical weekend airport run (forecast history).',
    TIMESTAMP(d.day, '20:00:00'), 'completed',
    TIMESTAMP(DATE_ADD(d.day, INTERVAL 1 DAY), '00:30:00'),
    TIMESTAMP(DATE_SUB(d.day, INTERVAL 1 DAY), '18:00:00')
FROM days d
WHERE WEEKDAY(d.day) >= 5;

-- MetroMove Fleet: a separate, smaller history. Forecasts never pool
-- one agency's rides into another agency's sample.
INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status, completed_at, created_at)
WITH RECURSIVE seq AS (
    SELECT 1 AS n
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 42
),
days AS (
    SELECT DATE_SUB(CURDATE(), INTERVAL n DAY) AS day FROM seq
)
SELECT
    @a2, 'HSR Layout', 'Marathahalli', d.day, '09:30:00', '09:15:00',
    12.0, 'one_way', 'sedan', 2, 450.00,
    '[DEMO] Historical MetroMove shuttle (forecast history).',
    TIMESTAMP(d.day, '07:30:00'), 'completed',
    TIMESTAMP(d.day, '11:30:00'),
    TIMESTAMP(DATE_SUB(d.day, INTERVAL 1 DAY), '18:00:00')
FROM days d
WHERE WEEKDAY(d.day) < 4;

INSERT INTO rides
    (agency_id, pickup_location, destination, pickup_date, pickup_time,
     reporting_time, trip_distance_km, trip_type, vehicle_type_required,
     employee_count, expected_amount, pickup_instructions,
     acceptance_deadline, status, completed_at, created_at)
WITH RECURSIVE seq AS (
    SELECT 1 AS n
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 42
),
days AS (
    SELECT DATE_SUB(CURDATE(), INTERVAL n DAY) AS day FROM seq
)
SELECT
    @a2, 'Electronic City', 'Indiranagar', d.day, '18:30:00', '18:20:00',
    20.0, 'one_way', 'suv', 4, 900.00,
    '[DEMO] Historical MetroMove evening run (forecast history).',
    TIMESTAMP(d.day, '16:30:00'), 'completed',
    TIMESTAMP(d.day, '20:30:00'),
    TIMESTAMP(DATE_SUB(d.day, INTERVAL 1 DAY), '18:00:00')
FROM days d
WHERE WEEKDAY(d.day) IN (0, 3);

-- ------------------------------------------------------------
-- Applications
-- ------------------------------------------------------------

INSERT INTO ride_applications (ride_id, driver_id, vehicle_id, response, responded_at)
VALUES
    (@r3, @d1, @v1, 'accepted', DATE_SUB(NOW(), INTERVAL 3 HOUR)),
    (@r3, @d3, @v3, 'accepted', DATE_SUB(NOW(), INTERVAL 2 HOUR)),
    (@r5, @d1, @v1, 'accepted', TIMESTAMP(@d3ago, '06:30:00')),
    (@r7, @d2, @v2, 'accepted', TIMESTAMP(@d5ago, '15:30:00'));

-- ------------------------------------------------------------
-- Assignments (one active primary per ride)
-- ------------------------------------------------------------

INSERT INTO ride_assignments
    (ride_id, driver_id, vehicle_id, assignment_type, backup_order, status, assigned_at)
VALUES
    (@r3, @d1, @v1, 'primary', NULL, 'confirmed', DATE_SUB(NOW(), INTERVAL 3 HOUR)),
    (@r3, @d3, @v3, 'backup',  1,    'confirmed', DATE_SUB(NOW(), INTERVAL 2 HOUR)),
    (@r5, @d1, @v1, 'primary', NULL, 'completed', TIMESTAMP(@d3ago, '06:30:00')),
    (@r7, @d2, @v2, 'primary', NULL, 'completed', TIMESTAMP(@d5ago, '15:30:00'));

-- ------------------------------------------------------------
-- Payments
-- ------------------------------------------------------------

INSERT INTO payments
    (ride_id, agency_id, driver_id, trip_amount, payment_status, paid_at, notes)
VALUES
    (@r5, @a1, @d1, 500.00, 'pending', NULL,
     'Awaiting bank transfer.'),
    (@r7, @a2, @d2, 900.00, 'paid', TIMESTAMP(@d5ago, '22:00:00'),
     'Settled by UPI.');

-- ------------------------------------------------------------
-- Notifications
-- ------------------------------------------------------------

INSERT INTO notifications (user_id, ride_id, type, title, message)
VALUES
    (@u_d1, @r1, 'ride_match', 'New matching ride',
     'Koramangala to Whitefield matches your morning preference.'),
    (@u_d3, @r1, 'ride_match', 'New matching ride',
     'A new ride is available from Koramangala to Whitefield.'),
    (@u_d2, @r2, 'ride_match', 'New matching ride',
     'Indiranagar to Electronic City matches your saved route.'),
    (@u_d1, @r8, 'ride_match', 'New ride near your saved area',
     'Bidadi, Wonderla to Ramohalli Gate, Kumbalagudu is within 10 km of your Bidadi Town to Kumbalagodu preference.'),
    (@u_d1, @r5, 'payment_update', 'Payment pending',
     'Your trip from Jayanagar to BTM Layout is completed. INR 500 is pending.'),
    (@u_d2, @r7, 'payment_update', 'Payment received',
     'MetroMove Fleet marked INR 900 as paid.'),
    (@u_a1, @r3, 'ride_update', 'Primary driver assigned',
     'Arjun Rao is the primary driver for MG Road to Hebbal.'),
    (@u_a2, @r6, 'ride_update', 'Ride on last-minute board',
     'HSR Layout to Marathahalli is waiting for a replacement driver.');

-- ------------------------------------------------------------
-- Messages on the assigned ride
-- ------------------------------------------------------------

INSERT INTO messages (ride_id, sender_id, receiver_id, content, is_read)
VALUES
    (@r3, @u_a1, @u_d1, 'Please call the transport desk when you reach the gate.', TRUE),
    (@r3, @u_d1, @u_a1, 'Sure, I will call 10 minutes before pickup.', TRUE);

-- ------------------------------------------------------------
-- Audit trail
-- ------------------------------------------------------------

INSERT INTO ride_events (ride_id, actor_user_id, event_type, metadata)
VALUES
    (@r3, @u_a1, 'ride_published', JSON_OBJECT('source', 'seed')),
    (@r3, @u_d1, 'application_accepted', JSON_OBJECT('role', 'primary')),
    (@r3, @u_d3, 'application_accepted', JSON_OBJECT('role', 'backup', 'order', 1)),
    (@r5, @u_a1, 'ride_completed', JSON_OBJECT('amount', 500)),
    (@r5, @u_a1, 'payment_created', JSON_OBJECT('status', 'pending')),
    (@r7, @u_a2, 'ride_completed', JSON_OBJECT('amount', 900)),
    (@r7, @u_a2, 'payment_paid', JSON_OBJECT('status', 'paid'));

-- ------------------------------------------------------------
-- Quick verification
-- ------------------------------------------------------------

SELECT 'agencies' AS entity, COUNT(*) AS total FROM agencies WHERE user_id IN (@u_a1, @u_a2)
UNION ALL SELECT 'drivers', COUNT(*) FROM drivers WHERE user_id IN (@u_d1, @u_d2, @u_d3, @u_d4)
UNION ALL SELECT 'rides', COUNT(*) FROM rides WHERE agency_id IN (@a1, @a2)
UNION ALL SELECT 'assignments', COUNT(*) FROM ride_assignments WHERE ride_id IN (@r3, @r5, @r7)
UNION ALL SELECT 'payments', COUNT(*) FROM payments WHERE ride_id IN (@r5, @r7);
