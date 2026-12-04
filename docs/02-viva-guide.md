# TripLink: An Intelligent AI Platform for Travel Agencies — viva guide

This guide explains the project in the order an examiner is likely to ask about it. Read it with the code open. Every section points to the exact file you should show.

---

## 1. The 60-second explanation

TripLink is a two-sided transport platform:

- A **travel agency** publishes a ride requirement (route, date, time, vehicle type, seats, deadline).
- **Independent drivers** can work for several agencies. Each agency approves a driver separately.
- A driver sees only rides from agencies that approved them, and only if their active vehicle can serve the requirement.
- The **first eligible acceptance becomes primary**. Later acceptances become an ordered **backup queue**.
- If the primary cancels, the next backup is asked to reconfirm within a short deadline. If nobody is left, the ride goes to a **last-minute board** until pickup time.
- The AI service gives an **advisory compatibility score, a demand forecast, and an on-device document OCR** that extracts licence/insurance fields for a human to confirm. It never chooses a driver and never blocks a ride.

The two ideas that make the project different from a simple CRUD app are **per-agency verification** and **live, rule-based matching with no ranking**.

---

## 2. Architecture

```
React (5173)
   │  fetch + JWT
   ▼
Express API (3001) ──► MySQL (3306)
   │  ▲
   │  └── WebSocket /ws (real-time hints; REST stays authoritative)
   │
   ├── node-cron scheduler (every 60 s)
   └── FastAPI AI service (8000, optional)
```

### Layers in the backend

| Layer | Responsibility | Example |
|---|---|---|
| Route | URL + HTTP method + role gate | `routes/ride.routes.js` |
| Controller | Read `req`, call a service, send JSON | `controllers/ride.controller.js` |
| Service | Business rules, SQL, transactions | `services/allocation.service.js` |
| Config / utils | Constants and pure helpers | `config/constants.js`, `utils/rules.js` |

This separation matters in the viva: controllers contain **no business rules**, and services contain **no `req`/`res`**. That is why the rules can be unit-tested without HTTP.

### One request, end to end

Example: a driver accepts a ride.

1. `POST /api/rides/42/respond` with `{ "response": "accepted" }`.
2. `routes/ride.routes.js` runs `authenticate`, then `authorize('driver')`.
3. `ride.controller.js` reads `req.user.profileId` (the driver id from the JWT) and `req.params.id`.
4. `allocation.service.respondToRide()` opens a transaction, locks the ride row, checks the deadline, agency approval, availability, vehicle, duplicate response, and schedule conflict.
5. It inserts into `ride_applications` and either `ride_assignments` (primary) or a backup row.
6. It writes a `ride_events` audit row and notifications.
7. The controller sends `{ success: true, data: { role, backupOrder, ... } }`.

---

## 3. Database model

Open `database/schema.sql`. The important tables:

| Table | Why it exists |
|---|---|
| `users` | Login identity for both roles. `role` decides which profile table is used. |
| `agencies` | Agency profile, one per agency user. |
| `drivers` | Driver profile, central and shared across agencies. |
| `vehicles` | A driver's active vehicle. Rank is derived from `vehicle_type`. |
| `driver_preferences` | Soft-deleted route/shift preferences used only by Matching. Cached coordinates and `match_radius_km` let a preference match by text **or** by GPS area. |
| `documents` | Shared evidence uploaded once by the driver. |
| `agency_driver_verifications` | **One row per (agency, driver)** — each agency's own decision. |
| `rides` | The requirement published by an agency. |
| `ride_applications` | Every accept/pass response, unique per (ride, driver). |
| `ride_assignments` | The active primary and the ordered backups. |
| `payments` | Payment **tracking** only, one row per completed ride/driver. |
| `notifications` | Convenience bell. Never used to decide eligibility. |
| `messages` | Ride-scoped conversation between one agency user and one driver user. |
| `ride_tracking` | Append-only GPS points for one ride (informational only). |
| `ride_events` | Audit trail of state changes. |

### The single-primary guarantee

`ride_assignments` has a generated column:

```sql
active_primary_ride_id BIGINT
  GENERATED ALWAYS AS (
    CASE WHEN assignment_type = 'primary'
          AND status IN ('confirmed', 'reconfirmation_pending')
         THEN ride_id END
  ) VIRTUAL,
UNIQUE KEY uq_one_active_primary (active_primary_ride_id)
```

Because the column is `NULL` for backups and cancelled assignments, the unique index only constrains active primaries. MySQL itself rejects a second active primary for the same ride with `ER_DUP_ENTRY`. This is a **database-level** guarantee, not just an application check.

> Viva question: *Why `VIRTUAL` and not `STORED`?*  
> A stored generated column that references `ride_id` prevents MySQL from creating the foreign key on `ride_id`. A virtual column can still carry a unique index, so it gives the same guarantee without blocking the FK.

### Why per-agency verification is a separate table

If approval lived on `drivers.is_verified`, one agency's decision would affect every agency. The separate table stores `(agency_id, driver_id, status)`. `drivers.is_verified` is now only a **display badge**: true if at least one agency approved.

Re-uploading a document resets **all** rows for that driver to `pending`, because agencies approved the old file, not the new one.

---

## 4. Key flows, line by line

### 4.1 Registration and login

File: `backend/services/auth.service.js`

- `registerDriver` / `registerAgency` use a transaction: the `users` row and the profile row must both succeed.
- Passwords are hashed with `bcrypt.genSalt(10)` + `bcrypt.hash`.
- `login` selects the user by email, compares with `bcrypt.compare`, then signs:

```js
jwt.sign(
  { id: user.id, role: user.role, profileId: profile.id },
  process.env.JWT_SECRET,
  { expiresIn: process.env.JWT_EXPIRES_IN }
);
```

`profileId` is the **driver id or agency id**, not the user id. Every service uses it to scope queries.

- `auth.middleware.js` verifies the token and attaches `req.user = { id, role, profileId }`.
- The middleware re-reads the current profile id from `users → drivers/agencies` on each request. A token keeps the profile id from login time, and that id would be stale if the demo database is re-seeded while a browser still holds the old session. Resolving it from the user id keeps old sessions safe and turns a deleted account into a clean `401` instead of a foreign-key error.
- The frontend clears the stored session on any `401`, so the user is sent back to the login page instead of seeing database messages.
- `authorize('driver')` returns `403` when the role does not match.
- Google sign-in uses Google Identity Services in the browser. The signed ID token is sent to `POST /api/auth/google`, where `google-auth-library` verifies its signature and audience before the email is trusted. Existing accounts are linked by verified email; a first-time Google user supplies the role and profile fields.
- The deployed frontend origin must be registered under **Authorized JavaScript origins** in the Google Cloud console. That is configuration, not code: the same build works on any registered domain. `GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID` must be the same Web client ID.

> Viva question: *Why store the JWT in `localStorage`?*  
> It is simple and survives a refresh. The trade-off is XSS: any script on the page can read it. Production should use an HttpOnly, Secure, SameSite cookie with short-lived access tokens.

### 4.2 Publishing a ride

File: `backend/services/ride.service.js` → `publishRide`

1. Validate the acceptance deadline: it must be in the future and **not later than pickup**.
2. Insert the ride with `status = 'open'`.
3. Geocode the pickup and destination, waiting at most two seconds. The demo
   table is instant; a slow network geocoder never blocks the publish response.
4. Evaluate every approved, available, vehicle-eligible driver with
   `findBestMatch`. Notify the matches once, counting how many matched by GPS
   area. If geocoding finished late, a second pass notifies only the drivers who
   were not already told.
5. Write a `ride_published` audit row.
6. Return `{ rideId, matchingDriverCount, areaMatchedCount, geocoded }`.

The ride stays `open` after the first primary is assigned. That is deliberate: other drivers can keep joining as backups until the acceptance deadline. The scheduler closes the window later.

### 4.3 The matching query

This is the most important SQL in the project. Simplified:

```sql
SELECT r.*, a.company_name, ra.response AS my_response,
       asg.assignment_type AS my_role, ...
FROM rides r
JOIN agencies a ON a.id = r.agency_id
LEFT JOIN agency_driver_verifications adv
  ON adv.agency_id = r.agency_id
 AND adv.driver_id = ?
 AND adv.status = 'approved'
LEFT JOIN ride_applications ra ON ra.ride_id = r.id AND ra.driver_id = ?
LEFT JOIN ride_assignments asg
  ON asg.ride_id = r.id AND asg.driver_id = ?
 AND asg.status IN ('confirmed', 'reconfirmation_pending')
WHERE (
    (r.status = 'open'
     AND r.acceptance_deadline > NOW()
     AND TIMESTAMP(r.pickup_date, r.pickup_time) > NOW()
     AND adv.driver_id IS NOT NULL)
    OR asg.id IS NOT NULL
)
AND (
    asg.id IS NOT NULL
    OR vehicle EXISTS ...
)
ORDER BY r.pickup_date, r.pickup_time;
```

Then the rows are passed to `findBestMatch(preferences, ride)` in
`preference-match.service.js`, which applies the text-or-GPS preference rules.
The All Opportunities query skips that filter and only adds a match badge.

Four rules are visible here:

1. **Agency approval** is a join, not a global flag.
2. **Vehicle eligibility** is an `EXISTS` subquery using `FIELD(...) >= FIELD(...)`.
3. **Preference matching** is evaluated in JavaScript so text and GPS area matching share one tested rule. The All Opportunities query simply skips it.
4. **Own assignments stay visible** even after the ride leaves the open board (`asg.id IS NOT NULL`).

#### Vehicle rank in SQL

```sql
FIELD(v.vehicle_type, 'hatchback', 'sedan', 'suv', 'van', 'mini_bus')
```

`FIELD` returns 1–5 in the listed order. Comparing `driver_rank >= required_rank` lets an SUV serve a sedan, while a sedan cannot serve an SUV. The same rule exists as a pure function, `vehicleCanServe`, for tests and the AI service.

#### Preference matching: text **or** GPS area

File: `backend/services/preference-match.service.js`

A preference matches when:

- pickup matches, **and**
- destination matches, **and**
- shift is `any` or equals the ride's shift, **and**
- the ride distance is unknown or within `max_distance_km`.

A location matches if either rule is true:

1. **Text rule** — one place name contains the other, exactly like the old
   `LIKE` rule.
2. **Area rule** — both the preference and the ride have coordinates, and the
   haversine distance is within `match_radius_km` (default 10 km, range 1–50).

This fixes the real case where the same place has several names:

```
driver preference : "Bidadi Town"      -> "Kumbalagodu"
agency ride       : "Bidadi, Wonderla" -> "Ramohalli Gate, Kumbalagudu"
```

The words do not contain each other, so text matching alone would hide the
ride. The coordinates are 4.9 km and 3.1 km apart, so the area rule matches.
The driver gets the notification, and the Matching card explains the distance:

> Pickup is 4.9 km from your preferred Bidadi Town area; Destination is 3.06 km
> from your preferred Kumbalagodu area.

Coordinates are geocoded once and cached on `driver_preferences` and `rides`.
If an address cannot be located, the app falls back to the text rule; the
driver can press **Refresh area matching** to retry.

This is still only a preference filter. It never ranks drivers, never selects a
driver, and never removes a ride from **All Opportunities**.

Only `is_active = TRUE` preferences are considered. Deleting a preference is a soft delete, so history is kept.

### 4.4 Accepting a ride

File: `backend/services/allocation.service.js` → `respondToRide`

The transaction is the core of the concurrency story:

```js
await connection.beginTransaction();
const [rides] = await connection.query(
  'SELECT * FROM rides WHERE id = ? FOR UPDATE', [rideId]
);
```

`FOR UPDATE` locks the ride row. Two drivers accepting at the same instant are serialized: the first inserts the primary, the second sees the primary and becomes backup #1. The unique index is the final safety net.

Checks in order:

1. Ride exists and is `open`.
2. Acceptance deadline has not passed.
3. Pickup is still in the future.
4. **This agency approved this driver** (`isApprovedByAgency`).
5. Driver is available.
6. Active vehicle can serve the type and seat count.
7. No duplicate response.
8. On accept only: no schedule conflict.

Then:

- **Reject** → insert `ride_applications` with `rejected`. No penalty, no other side effect.
- **Accept** → insert `accepted`; if no active primary, insert `primary`, otherwise compute `MAX(backup_order) + 1` and insert a backup.

Notifications and audit rows are written inside the same transaction, so they commit or roll back with the assignment.

> Viva question: *What stops two primaries?*  
> Three layers: the `FOR UPDATE` lock, the application check for an existing primary, and the unique generated column in MySQL.

### 4.5 Schedule conflicts

File: `allocation.service.js` → `findScheduleConflict`

```sql
SELECT r.id, r.pickup_date, r.pickup_time, ra.assignment_type
FROM ride_assignments ra
JOIN rides r ON ra.ride_id = r.id
WHERE ra.driver_id = ?
  AND ra.ride_id <> ?
  AND ra.status IN ('confirmed', 'reconfirmation_pending')
  AND ABS(TIMESTAMPDIFF(MINUTE,
        TIMESTAMP(r.pickup_date, r.pickup_time),
        TIMESTAMP(?, ?))) < ?
```

`CONFLICT_WINDOW_MINUTES` defaults to 120. The query deliberately includes **backup** assignments, not just primary ones. A driver cannot hold two assignments too close together even if one is only a backup.

### 4.6 Cancellation and reconfirmation

File: `backend/services/cancellation.service.js`

When a driver cancels:

1. The assignment becomes `cancelled` with a reason and timestamp.
2. If it was the **primary**, `promoteNextBackup` runs.
3. If a backup exists, it becomes `reconfirmation_pending` with a deadline.
4. If no backup exists, the ride becomes `open`, `is_last_minute = TRUE`, and `acceptance_deadline = pickup`.

The reconfirmation deadline is a pure function:

```js
deadline = min(now + 30 min, pickup − 15 min)
deadline = max(deadline, now + 5 min)
```

Why the floor? If pickup is 10 minutes away, `pickup − 15` is already in the past. Without a floor the backup would have no chance to respond. Five minutes is the minimum fair window.

When the backup responds:

- **Reconfirm** → assignment becomes `primary`, status `confirmed`, `backup_order = NULL`, ride stays in its current window state.
- **Decline or timeout** → assignment is cancelled and the next backup is contacted. If none remain, the ride goes to the last-minute board.

### 4.7 The scheduler

File: `backend/jobs/scheduler.js`, started from `server.js`.

`node-cron` runs `runOnce` every 60 seconds. It is **idempotent** and guarded by a `running` flag so a slow tick cannot overlap itself. It calls:

| Job | What it fixes |
|---|---|
| `expireOverdueReconfirmations` | A backup that never answered loses its turn and the queue cascades. |
| `expireStaleOpenRides` | At the deadline, a ride with a primary becomes `assigned`; without one it expires. A last-minute ride expires at pickup. |
| `markPickupsInProgress` | An `assigned` ride becomes `in_progress` at pickup. |
| `recoverOrphanedAssignments` | A crash between two statements cannot leave an `assigned` ride with no primary. |

> Viva question: *Why do you need a scheduler at all?*  
> Time-based rules must happen even when nobody opens the app. A request handler only runs when someone makes a request.

### 4.8 Payments

File: `backend/services/payment.service.js`

There is **no payment gateway**. The agency records that it paid externally.

Rules enforced in a transaction:

1. Only the owning agency can complete its ride.
2. The ride must have an active primary driver.
3. Completing creates one payment row per (ride, driver).
4. If the payment is already `paid`, the amount is **locked**: re-completing or reverting returns `400`.
5. Backups are cancelled when the trip completes.

The driver can also **raise a demand** from the trip panel (`POST /api/payments/request/:rideId`). The service checks that the driver is the active primary, records `requested_by = 'driver'`, and sets `rides.completion_requested_at` so the agency dashboard shows a banner. The agency then confirms the amount through the normal complete flow. A paid amount is locked either way.

> Viva question: *Why lock a paid amount?*  
> It is an audit rule. Once money changed hands, the recorded amount must not silently change.

### 4.9 Messaging

Files: `services/message.service.js`, `pages/Messages.jsx`

A conversation is always `(ride, agency user, driver user)`. `assertRideParticipant` checks:

- the agency owns the ride, or
- the driver has an assignment on the ride.

The agency must name the driver (`counterpart_user_id`); the driver's counterpart is always the ride's agency. Opening a conversation marks incoming messages as read.

A new message is pushed over the shared WebSocket to both participants. A 20-second poll remains as a fallback, so the feature still works if the socket is blocked.

> Viva question: *Why keep polling if you have WebSockets?*  
> The socket is a **hint layer**. REST is still the source of truth, and the poll guarantees the page eventually updates if the connection drops. This is more robust than trusting a single transport.

### 4.10 Private documents

Files: `controllers/driver.controller.js`, `server.js`

`/uploads` is **not** served as a public static folder. A document is fetched through:

```
GET /api/drivers/documents/:documentId/file
```

The route is authenticated. An agency may view shared documents; a driver may view only their own. The controller uses `path.basename()` to prevent `../../` path traversal and sets the correct MIME type. `X-Content-Type-Options: nosniff` prevents the browser from guessing a different type.

### 4.11 Document OCR

Files: `ai-service/app/ocr.py`, `ai-service/app/vision_ocr.swift`,
`backend/services/ai.service.js`, `backend/services/driver.service.js`

When a driver uploads a licence, RC, or insurance file:

1. The backend writes the file to the private `backend/uploads` folder.
2. `analyzeDocument` sends the bytes to `POST /documents/ocr` on the AI service.
3. The AI service runs OCR **on-device**. On macOS it compiles a small Swift
   helper once and uses Apple's Vision framework. On other machines it falls
   back to Tesseract if installed. If neither is available, it returns
   `status: "unavailable"`; the upload still succeeds.
4. `ocr.py` parses the text for a document number and an expiry date.
5. `saveDocumentOcr` stores the status, engine, confidence, number, and expiry.
6. The driver sees “detected” fields and can correct them; the agency sees the
   same fields and an expiry warning during review.

The parser is deliberately conservative:

- a driving licence may have a normal validity and a transport validity, so it
  takes the **earliest** expiry across labelled lines,
- a range such as `Valid: 2024 - 2034` uses the end year,
- `Date of Birth` is never treated as an expiry,
- Aadhaar is masked to the last four digits,
- low confidence or a missing field becomes a visible warning, not a silent
  guess.

**Phone uploads.** The browser can use the same page as a PWA. Before upload,
`frontend/src/lib/document-file.js` shrinks an image to a 2000 px maximum edge
and re-encodes it as JPEG. A typical 4 MB camera photo becomes a few hundred
kilobytes, and HEIC photos are converted so the OCR service accepts them. PDFs
are sent unchanged. OCR itself still runs on the server, not on the phone.

OCR never changes `verification_status`. Only an agency's approve/reject
decision does that. If OCR is wrong, the driver presses **Correct** and saves
the right values; the row becomes `confirmed`.

### 4.12 The AI service

Files: `ai-service/app/scoring.py`, `ai-service/app/forecasting.py`

Be precise in the viva: **this is not trained machine learning.**

- Compatibility is a **deterministic, rule-based score**: 25 pickup + 25 destination + 20 shift + 15 distance + 15 vehicle/capacity = 100.
- Demand forecast is an **explainable seasonal baseline**: the average number of comparable rides on the same weekday over the last six weeks, with weeks that had no ride counted as zero.
- Both return `advisory_only: true`.
- The backend never uses the score to select, order, notify, or block drivers.

#### Demand forecast in detail

File: `ai-service/app/forecasting.py` (mirrored by `backend/services/demand-forecast.service.js`)

The endpoint is `POST /api/ai/demand/forecast`, agency-only. The backend sends
only that agency's rides, plus context the model cannot know: rides already
scheduled on the target date and the current eligible fleet.

1. **Lookback window** — the last 42 days before the target date. Older rides
   are ignored so the model follows current demand, not last year's.
2. **Comparable set** — strongest first:
   same weekday + route + vehicle + shift → same weekday + route + vehicle →
   same weekday across the agency → all history.
3. **Zero-fill** — the denominator is every occurrence of that weekday in the
   window, not just the days that had rides. A week with no ride is evidence,
   not a missing row. This stops the forecast from over-estimating.
4. **Range** — the forecast plus/minus the population standard deviation, with
   a 0.3-ride floor. A small sample gets a wide range.
5. **Confidence** — high when there are at least 6 comparable days and the
   coefficient of variation is ≤ 0.6; medium from 3 days; otherwise low.
   No comparable history is reported as `insufficient`, never as a confident 0.
6. **Explainability** — the response includes the weekday profile, shift
   profile, busiest routes, the actual comparable dates, what is already
   scheduled, and a fleet recommendation.

The recommendation is `ceil(upper range)` drivers, compared with the number of
approved and available drivers whose active vehicle can serve the requirement.
That is how the panel can say “keep 3 drivers free; only 1 is available”.

If the FastAPI service is down, the Node fallback runs the same rules and the
panel marks the result `AI service offline — built-in baseline`. Forecasting is
a planning aid: it never allocates, ranks, or blocks a driver.

The AI service also exposes `POST /eta/estimate`, a **transparent speed baseline**. It divides distance by a typical shift speed and adds a city buffer, or uses the average of comparable completed trips when at least three exist. The result includes a range and `advisory_only: true`. If the FastAPI service is down, the backend runs the same formula locally.

> Viva question: *Where is the AI used?*  
> Only as decision support shown to a human. The allocation rules are independent of it.

### 4.13 Real-time updates (WebSocket)

Files: `backend/realtime/hub.js`, `frontend/src/lib/realtime.jsx`

The HTTP server is wrapped with `ws`. A client connects to `/ws?token=<JWT>`; the hub verifies the token, maps the socket to a user and role, and joins ride rooms on demand.

Events are **hints only**:

| Event | Receiver | Frontend reaction |
|---|---|---|
| `notification` | one user | refresh the bell and dashboard |
| `ride:update` | ride participants | refetch the ride, assignments, payment |
| `message` | both conversation users | refetch the thread |
| `ride:location` | ride participants | move the map marker |
| `verification:update` | agencies | refresh the review queue |

REST remains authoritative. Each page also keeps a poll (15–30 s), so a dropped socket degrades to the old behaviour instead of breaking.

> Viva question: *Why not send full state over the socket?*  
> Because authorization and consistency already live in REST. Sending a small hint avoids duplicating permission logic and avoids trusting stale socket payloads.

### 4.14 GPS tracking

Files: `backend/services/tracking.service.js`, `backend/services/geocode.service.js`, `frontend/src/components/TripMap.jsx`

- The driver calls `POST /api/rides/:id/location` with latitude/longitude. The service checks that the driver holds an active assignment on that ride.
- Points are stored in `ride_tracking` (append-only) with accuracy, speed, heading, and a timestamp.
- `GET /api/rides/:id/tracking` returns the pickup/destination coordinates, the latest point, the trail, and the remaining distance.
- Addresses are geocoded once through Nominatim, cached in MySQL, with a built-in Bengaluru fallback table so the demo works offline.
- `haversineKm` is a pure function and is unit-tested.

Tracking is **informational**. It never changes allocation, deadlines, or payment.

The same geocoder and haversine helper power **preference area matching**:
`driver_preferences` and `rides` cache coordinates, and
`preference-match.service.js` accepts a location when the text matches **or**
when the distance is within `match_radius_km`. This is why a driver who saved
“Bidadi Town → Kumbalagodu” is still notified for an agency ride written as
“Bidadi, Wonderla → Ramohalli Gate, Kumbalagudu”. The Matching card shows the
measured distance, and the AI compatibility score repeats the same explanation.
Area matching is a preference filter only; it never ranks or selects drivers.

### 4.15 PWA

Files: `frontend/public/manifest.webmanifest`, `frontend/public/sw.js`, `frontend/src/main.jsx`

- The manifest gives the app a name, theme colour, and 192/512/maskable icons (generated by `scripts/generate-pwa-icons.cjs`, no image dependency).
- The service worker caches the **app shell** and hashed `/assets/`. It deliberately bypasses `/api`, `/ws`, `/src`, and Vite hot updates, so data and authorization are never cached.
- Navigation is network-first, so a new deploy is picked up when online.
- `InstallAppButton` uses `beforeinstallprompt` and stays hidden when the browser does not offer it.

> Demo note: browsers only allow service workers and precise geolocation on `localhost` or HTTPS. On a phone opened over a plain `http://192.168.x.x` address, the map still works and **Send demo point** still records a location, but the PWA install prompt and real GPS are blocked by the browser. Use `localhost` on the demo laptop, or put the app behind HTTPS for a phone demo.

> Viva question: *Why not cache API responses for offline use?*  
> Because they are user-specific and time-sensitive. A cached ride list could leak data between accounts or show a stale assignment.

### 4.16 Light and dark interface

Files: `frontend/src/lib/theme.jsx`, `frontend/src/components/ThemeToggle.jsx`,
`frontend/src/index.css`, `frontend/index.html`

- The theme is a `dark` class on `<html>`. `ThemeProvider` owns the state and
  writes the choice to `localStorage` under `triplink_theme`.
- Until the person presses the toggle, the app follows
  `prefers-color-scheme`. The toggle is in the header on every screen and on
  the login page.
- A short inline script in `index.html` applies the saved theme **before**
  React renders, so a dark-mode user does not see a white flash.
- `index.css` defines colour variables for surfaces, borders, and text, then
  maps the existing light utility classes onto the dark palette. That keeps
  every page consistent without duplicating a `dark:` class on every element.
- Native date/time pickers follow the theme through `color-scheme`, and the
  PWA theme colour is updated when the theme changes.
- The header is now sticky with a compact brand mark, pill navigation, a live
  status chip, an icon-only notification button, and a sign-out control. The
  login screen uses the same card and field styles in both themes.

---

## 5. Equal opportunity guarantees

The project forbids:

- ranking drivers by rating, acceptance rate, or past rejections,
- hiding rides based on a rejection,
- batching or delaying notifications,
- letting AI choose a driver.

How the code enforces it:

- Matching code has no `ORDER BY score`; rides are ordered only by pickup time. The area rule is a yes/no preference filter, not a ranking.
- `ride_applications` records rejections but no rule reads them for eligibility.
- Publishing notifies every matching driver at once.
- `respondToRide` has no score input.

A rejection affects only that one ride. It does not affect future rides or other agencies.

---

## 6. Tests

Run:

```bash
cd backend && npm test
```

The 51 tests cover:

- shift boundaries (05:59, 06:00, 11:59, 12:00, 16:59, 17:00, 21:59, 22:00),
- vehicle rank (larger serves smaller, smaller cannot serve larger, unknown types),
- time helpers,
- reconfirmation deadline (30-minute window, pickup − 15, 5-minute floor, never above 30),
- last-minute expiry exactly at pickup,
- haversine distance (symmetry, missing points, realistic Bengaluru distances),
- text-or-GPS preference matching (Bidadi/Wonderla case, radius limit, shift,
  trip distance, missing coordinates, best-preference selection),
- demo geocoder coordinates for the Bidadi and Kumbalagodu area,
- demand forecast (zero-filled weekdays, seven-day profile, route fallback,
  already-scheduled rides, fleet shortfall, empty history, 42-day window),
- realtime hub safety when no socket is connected.

The AI suite (45 tests) adds text and GPS compatibility scoring, the same
demand-forecast rules, the ETA estimate, and document-OCR parsing: licence/RC/
insurance/PAN/Aadhaar numbers, expiry formats (DMY, YMD, month name, MM/YYYY,
year ranges), the licence “earliest validity” rule, and expiry warnings.

### Small exercises

1. Add a test for a pickup at exactly `now + 30 minutes`. What should the deadline be?
2. Change `CONFLICT_WINDOW_MINUTES` to 90 and explain which existing test data would now conflict.
3. Add a `hatchback` driver to the seed and predict which boards they appear on.
4. Write a query that lists every agency that approved driver 1.
5. Explain why `LEFT JOIN agency_driver_verifications` is used in the matching query instead of `JOIN`.

---

## 7. Likely viva questions

**Q: Why did you replace `drivers.is_verified`?**  
Because one global flag cannot represent several agencies approving the same independent driver. Approval is now a row in `agency_driver_verifications`. The old column remains only as a derived display badge.

**Q: What happens when a driver re-uploads a document?**  
All agency decisions for that driver reset to `pending` and the badge becomes false. Agencies approved the old evidence, so they must look again.

**Q: Why does Google sign-in work on localhost but not on the deployed domain?**  
Google only issues an ID token to JavaScript origins registered for the OAuth client. Add the deployment origin under **Authorized JavaScript origins**, keep `GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID` identical, rebuild the frontend, and serve it over HTTPS. The backend verifies the token audience, so the ID-token button needs no redirect URI.

**Q: How do you stop two drivers becoming primary?**  
`SELECT ... FOR UPDATE` serializes acceptances, the service checks for an existing primary, and a unique index on the generated `active_primary_ride_id` is the final database guarantee.

**Q: Why does the ride stay `open` after a primary is assigned?**  
So other drivers can still join as backups until the acceptance deadline. The scheduler changes it to `assigned` when the window closes.

**Q: What is the reconfirmation formula?**  
`min(now + 30 min, pickup − 15 min)`, with a floor of `now + 5 min`.

**Q: What happens if a backup never answers?**  
The scheduler expires the reconfirmation, cancels that assignment, and promotes the next backup. If none remain, the ride goes to the last-minute board.

**Q: When does a last-minute ride disappear?**  
At its pickup time. `isPastPickup` and the scheduler enforce it.

**Q: Does a rejection hurt the driver?**  
No. It is recorded for that ride only. No eligibility or ordering rule reads it.

**Q: Can an SUV accept a sedan ride?**  
Yes, if it has enough seats. `vehicleCanServe` compares ranks. A sedan cannot accept an SUV ride.

**Q: Why is there no payment gateway?**  
Payments are tracking only. The agency marks a record paid after an external settlement. The amount locks once paid.

**Q: Why not WebSockets for chat?**  
Chat *does* use the shared WebSocket now, but REST and a 20-second poll remain. The socket is a latency improvement, not a dependency. If it is blocked, the app still works.

**Q: What is the AI actually doing?**  
A deterministic compatibility score, an explainable seasonal demand forecast, and a transparent speed-baseline ETA. All are advisory and never participate in allocation.

**Q: How does the demand forecast work?**  
It averages the number of comparable rides on the same weekday over the last six weeks. “Comparable” is the strongest available tier: same route, vehicle, and shift; then same route and vehicle; then the whole weekday; then all history. Weeks with no ride count as zero, so the model does not over-estimate. The response also explains the sample: a weekday chart, busiest routes, the actual comparable dates, what is already scheduled, and how many eligible drivers to keep free.

**Q: Is the forecast machine learning?**  
No. It is an explainable statistical baseline, chosen so every number can be defended in the viva. The API contract is stable, so a trained model could replace the Python function later without changing the Node API or the React panel.

**Q: How does document OCR work?**  
The AI service reads the uploaded image or PDF on-device, extracts the text, then applies deterministic patterns to find the document number and expiry date. On macOS it uses Apple's Vision framework; on other machines it falls back to Tesseract if installed. The result is stored with a confidence score and warnings.

**Q: Does OCR approve or reject a driver?**  
No. OCR only fills advisory fields. `documents.verification_status` changes only when an agency presses Approve or Reject. The driver can correct a detected field, which marks the row `confirmed`, but that is still not an approval.

**Q: What if OCR reads the wrong expiry?**  
The driver sees the detected value and can correct it. The agency also sees it and is told to check the file before approving. Expired or expiring documents get a warning, never an automatic rejection.

**Q: Is OCR machine learning?**  
The recognition step is a pre-trained computer-vision model (Apple Vision or Tesseract). The field extraction is rule-based pattern matching. It is not trained on TripLink data, and it never makes a decision.

**Q: Does OCR need an internet connection or an API key?**  
No. Recognition runs locally. The demo machine uses the built-in macOS Vision framework, so there is no cloud call, no key, and no per-document cost.

**Q: Why six weeks?**  
It is long enough to see six occurrences of each weekday and short enough to follow current demand. The window is a single constant, `LOOKBACK_DAYS`, in both the Python model and the Node fallback.

**Q: What happens to the forecast when the AI service is down?**  
The Node fallback runs the same rules and the panel labels the result “AI service offline — built-in baseline”. Publishing, matching, allocation, and payments are unaffected.

**Q: Can the forecast favour one agency over another?**  
No. The backend sends only the authenticated agency's rides, and the response is scoped to that agency. It is a planning aid; it never ranks drivers or changes a ride.

**Q: Does GPS affect which driver gets the ride?**  
No. Tracking is informational. It is checked for assignment ownership and stored for the map only. Separately, **saved preference coordinates** are used to decide whether a ride belongs in the driver's Matching list and bell. That is a preference filter, not a ranking or allocation rule.

**Q: A driver saved “Bidadi” but the agency wrote “Bidadi, Wonderla”. Why does the driver get notified now?**  
Because matching is text **or** GPS area. Both places are geocoded once, and a haversine distance within `match_radius_km` (default 10 km) counts as a match. The same rule handles spelling variants such as “Kumbalagodu” and “Kumbalagudu”. The Matching card shows the measured distance so the reason is visible.

**Q: Does area matching break the equal-opportunity rule?**  
No. It only decides whether a ride appears in a driver's **Matching** tab and triggers a convenience notification. It never orders drivers, never blocks a ride, and the ride always remains in **All Opportunities** for every approved driver with a suitable vehicle.

**Q: Can a driver change the amount after the agency pays?**  
No. A paid payment is locked in the service and the API returns `400`.

**Q: How are documents protected?**  
No public `/uploads` route. An authenticated endpoint checks role and ownership, uses `path.basename`, sets a safe MIME type and `nosniff`.

**Q: What happens if the server crashes mid-assignment?**  
Assignments and notifications run in one transaction. The scheduler's `recoverOrphanedAssignments` repairs any ride left `assigned` without a primary.

---

## 8. Ten-minute demo script

1. Sign in as `agency1@triplink.demo`.
2. Show the dashboard and publish a ride for tomorrow morning, sedan, 3 employees, Koramangala → Whitefield.
3. Sign in as `driver1` in a second browser. Show the ride in **Matching** (preference match) and **All Opportunities**.
4. Sign in as `driver2` (SUV, different preference). Show that the ride appears in **All Opportunities** but not **Matching**.
4b. Open driver 1 → **Preferences**. Show the seeded **Bidadi Town → Kumbalagodu** preference with **Area matching · within 10 km**. Open **Matching** and point to the seeded **Bidadi, Wonderla → Ramohalli Gate, Kumbalagudu** ride with the **Pickup 4.9 km** and **Drop 3.06 km** badges. Say that the words do not overlap, so text matching alone would have hidden the ride. Open the AI compatibility panel and show the same distance reasons.
5. As driver 1, accept → primary. As driver 2, accept → backup #1.
6. Back as the agency, open the ride: show primary and backup.
7. As driver 1, cancel. Show the backup receives a reconfirmation request.
8. As driver 2, reconfirm → promoted to primary.
9. As driver 2, open the trip panel, press **Share live location** (or **Send demo point** on a laptop) and show the marker on both the driver and agency maps. Point out that tracking is informational.
10. As driver 2, press **Trip completed**, enter an amount, and send the demand.
11. Back as the agency, open the ride: show the completion banner and the driver's demand. Confirm the amount, then mark it paid in **Payments**. Try to change it: the API refuses.
12. Open **Messages** on the ride and send a message both ways. It arrives live. Point at the **Live** badge in the header.
13. As the agency, open **Driver verification**: show a pending driver's documents in the inline preview. Upload a new file as that driver and watch the queue refresh.
13b. As the driver, open **Verification** and upload `backend/uploads/demo-driving-licence.pdf`. Show the scan result: detected licence number `KA0120180001234`, expiry `2034-12-31`, and confidence. Open the same driver as the agency and point to the detected fields and the “check before approving” note. Say that OCR never approves anyone.
14. As the agency, open **Demand outlook**. Pick tomorrow, `09:00`, `Koramangala → Whitefield`, sedan. Show the expected count, the likely range, high confidence and its reason, the weekday chart, the busiest routes, and the six comparable Mondays behind the average. Point out “Already scheduled on this date”, “1 more expected”, and the driver recommendation. Change the route to something new: the basis falls back to same-weekday demand. Stop the AI service and generate again: the panel says “AI service offline — built-in baseline” with the same number. State that it is a statistical baseline, not trained ML, and that it never allocates a driver.
14b. Show the **advisory ETA** on a ride and state that it is a transparent speed baseline, not trained ML.
15. Show **Install app** in the header (PWA) and the service worker in DevTools → Application.
16. Show `npm test` passing and one row of `ride_events`.

---

## 9. File map for quick navigation

| Question | File |
|---|---|
| How is the token created? | `backend/services/auth.service.js` |
| How is a route protected? | `backend/middleware/auth.middleware.js` |
| Where are business constants? | `backend/config/constants.js` |
| Where are the pure rules? | `backend/utils/rules.js` |
| How does matching work? | `backend/services/ride.service.js` |
| How does accept/backup work? | `backend/services/allocation.service.js` |
| How does cancellation work? | `backend/services/cancellation.service.js` |
| What runs every minute? | `backend/jobs/scheduler.js` |
| How is approval per agency? | `backend/services/driver.service.js` |
| How are payments locked? | `backend/services/payment.service.js` |
| How does chat work? | `backend/services/message.service.js` |
| How do live updates work? | `backend/realtime/hub.js`, `frontend/src/lib/realtime.jsx` |
| How is GPS stored? | `backend/services/tracking.service.js` |
| How is an address geocoded? | `backend/services/geocode.service.js` |
| How does the map render? | `frontend/src/components/TripMap.jsx` |
| How does the PWA work? | `frontend/public/manifest.webmanifest`, `frontend/public/sw.js` |
| How is the ETA estimated? | `ai-service/app/eta.py` |
| How is demand forecast? | `ai-service/app/forecasting.py` |
| How is document OCR done? | `ai-service/app/ocr.py`, `ai-service/app/vision_ocr.swift` |
| Where is OCR stored? | `backend/services/driver.service.js` (`saveDocumentOcr`) |
| What if the AI service is down? | `backend/services/demand-forecast.service.js` |
| How does the UI call the API? | `frontend/src/lib/api.js` |
| How does login state work? | `frontend/src/lib/auth.jsx` |
| How does the light/dark theme work? | `frontend/src/lib/theme.jsx`, `frontend/src/components/ThemeToggle.jsx` |
| How are pages protected? | `frontend/src/App.jsx` |
