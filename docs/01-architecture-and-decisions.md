# TripLink: An Intelligent AI Platform for Travel Agencies — Architecture & Locked Decisions

**Version:** 1.0
**Date:** 27 November 2026
**Status:** Design baseline for implementation
**Scope:** Finish the existing application (no rebuild)

---

## 0. How to read this document

Every rule below is marked as either:

- **CONFIRMED** — decided by the project owner. Do not change without discussion.
- **PROPOSED** — my recommendation where the rule was still open. Implement unless objected to.
- **OPEN** — still needs a decision.

This document is the single reference for the codebase, the PPT, and the viva.

---

## 1. What TripLink is

TripLink is a coordination platform between **travel agencies** and **independent cab drivers**.

It is **not** a taxi-hailing app and **not** a payment gateway. It replaces fragmented WhatsApp/Telegram coordination with:

1. One central driver profile, reusable across agencies.
2. Structured ride publishing.
3. Simultaneous, preference-based notifications.
4. Deterministic primary + backup allocation.
5. A recovery path when the primary cancels.
6. Payment **tracking** (settlement happens outside the app).
7. Advisory compatibility scoring and demand forecasting.

**Core principle:** a driver is an independent platform member, not an employee of any agency. Agencies compete for driver availability by publishing good opportunities — not by owning drivers.

**Equal-opportunity principle:** eligibility is a yes/no filter. No ranking, no batching, no suppression based on past rejections.

---

## 2. Actors

| Actor | Type | Responsibility |
|---|---|---|
| Company transport manager | External (not a user) | Gives daily employee transport requirements to an agency |
| Travel agency | User (`role = agency`) | Publishes rides, verifies drivers, manages allocations, records payments |
| Cab driver | User (`role = driver`) | Maintains profile, receives opportunities, accepts/rejects, tracks payments |
| Scheduler | System actor | Expires deadlines, escalates reconfirmations, expires last-minute rides |
| AI service | System actor | Computes compatibility score and demand forecast (advisory only) |

---

## 3. Confirmed decisions

| ID | Decision | Consequence |
|---|---|---|
| D1 | Finish the existing application; do not rebuild | Refactor in place, keep the working demo alive |
| D2 | Matching is evaluated **live** | Lists are computed per request; notifications are events, not the source of truth |
| D3 | Driver preferences affect the **Matching** section only | "All Opportunities" ignores preferences |
| D4 | A larger vehicle may serve a smaller requirement (SUV may serve sedan) | Vehicle rank comparison, not equality |
| D5 | Shift windows: 06:00–12:00 morning, 12:00–17:00 afternoon, 17:00–22:00 evening, 22:00–06:00 night | Keep current boundaries |
| D6 | Conflict window applies to primary **and** backup assignments; window is configurable | Default 120 minutes |
| D7 | Reconfirmation deadline = `min(30 min, pickup − 15 min)`, with a 5-minute floor | Scheduler required |
| D8 | **Every agency must approve a driver independently** | Verification becomes per-agency; global flag is display-only |
| D9 | Driver documents are visible only to authenticated agency accounts | No public `/uploads` access |
| D10 | Agency completes the trip and sets the amount; amount is locked once paid | No paid → pending transition |
| D11 | Last-minute rides expire at pickup time | Scheduler required |
| D12 | Build in-app communication (ride-scoped messages) | New module |
| D13 | Google sign-in stays hidden until a real OAuth client ID exists; auto-link by verified email. Every deployed origin must be listed under **Authorized JavaScript origins** | Configuration plus a small UI fallback |
| D14 | `database/schema.sql` is the single source of truth | Rewrite schema; migrations only for existing databases |
| D15 | Add a scheduler for deadline/timeout processing | `node-cron`, every 60 seconds |
| D16 | Keep JWT in `localStorage` for the college build; document the trade-off | No httpOnly-cookie migration now |

---

## 4. The verification model (the biggest change)

### 4.1 Old model (current code)

```
One agency approves → drivers.is_verified = TRUE → driver eligible for every agency
```

This contradicts D8.

### 4.2 New model

**Documents are central. Approval is per agency.**

```
drivers ──< documents                     (files uploaded once)
drivers ──< agency_driver_verifications   (one decision per agency)
agencies ─< agency_driver_verifications
```

A driver is eligible for a ride published by **Agency X** only if:

```
agency_driver_verifications(agency_id = X, driver_id = D).status = 'approved'
```

Rules:

1. Any authenticated agency may open the driver review queue and inspect documents (D9).
2. A decision by Agency X never changes Agency Y's decision.
3. A rejection by Agency X blocks only Agency X.
4. Re-uploading a document changes the evidence, so **all existing approvals become `pending`** and the affected agencies are notified. This is a deliberate safety rule.
5. `drivers.is_verified` remains as a **derived display badge** (`approved by at least one agency`). It is **never** used in eligibility queries.
6. `drivers.verified_by_agency_id` and `drivers.verified_at` become legacy display fields; do not use them for logic.

### 4.3 What this means for the UI

- Driver dashboard shows: "Approved by N agencies" and the agency names.
- Agency review queue shows: this agency's decision, not a global one.
- Driver Matching / All / Last-Minute lists contain **only rides from agencies that approved the driver**.
- If a driver has no approvals, the lists are empty with a clear explanation.

> **PROPOSED:** no "request verification" flow in v1. Agencies review the shared queue proactively. A request button can be added later without schema changes.

---

## 5. System architecture

### 5.1 High-level

```mermaid
flowchart LR
    subgraph Client["Browser — React SPA (Vite, :5173)"]
        A1["Agency console"]
        A2["Driver console"]
        A3["Auth + route guards"]
    end

    subgraph API["Express API (:3001)"]
        B1["Routes + middleware"]
        B2["Controllers"]
        B3["Services (business rules)"]
        B4["Scheduler (node-cron)"]
        B5["Notification service"]
        B6["AI client (timeout + fallback)"]
        B7["Realtime hub (WebSocket /ws)"]
    end

    DB[("MySQL 8")]
    FS[["File storage (uploads/)"]]
    AI["FastAPI AI service (:8000)"]
    G["Google Identity Services (optional)"]

    A1 -->|"REST + JWT"| B1
    A2 -->|"REST + JWT"| B1
    A1 -.->|"WS hints"| B7
    A2 -.->|"WS hints"| B7
    A3 -.->|"ID token"| G
    B1 --> B2 --> B3
    B3 --> DB
    B3 --> FS
    B4 --> DB
    B5 --> DB
    B6 -->|"HTTP"| AI
    B7 --> DB
```

### 5.2 Responsibilities

| Layer | Owns | Must not do |
|---|---|---|
| React SPA | Rendering, routing, form state, optimistic UI, polling | Business rules, permission decisions |
| Express routes | URL → controller mapping, auth/role guards, validation | SQL |
| Controllers | HTTP parsing, status codes, response shape | Business logic |
| Services | Transactions, invariants, allocation, eligibility, payments | HTTP concerns |
| MySQL | Persistence, uniqueness, foreign keys, indexes | Business policy beyond constraints |
| Scheduler | Time-based transitions (expiry, escalation) | User-triggered actions |
| FastAPI | Stateless scoring and forecasting | Reading the TripLink database, selecting drivers |
| File storage | Driver documents | Public exposure |

### 5.3 Communication

| Path | Mechanism | Why |
|---|---|---|
| Browser → API | REST/JSON + `Authorization: Bearer <JWT>` | Simple, debuggable, PPT-friendly |
| API → MySQL | `mysql2` pool + explicit transactions | Atomic allocation |
| API → AI | HTTP `fetch`, 1.5 s timeout, graceful fallback | AI outage must not block rides |
| API → Browser (updates) | WebSocket hints + polling fallback (15–30 s) | Instant feel without losing REST authority |
| Scheduler → DB | Direct service calls every 60 s | No external queue needed for this scale |

> **Implemented in the extension:** one authenticated `/ws` hub per browser. Events are hints (`notification`, `ride:update`, `message`, `ride:location`, `verification:update`); REST stays the source of truth and every page keeps a poll as a fallback.

---

## 6. End-to-end workflows

### 6.1 Driver onboarding and verification

```
Driver registers
  → adds vehicle + licence number + documents
  → adds route preferences (optional)
  → status: pending review (per agency)

Agency opens review queue
  → inspects driving licence + vehicle registration
  → approves or rejects, with notes
  → decision stored for THAT agency only

Driver becomes eligible for that agency's rides
```

### 6.2 Publish → accept (happy path)

```
Agency publishes ride
  → validate fields and deadline
  → insert ride (status = open)
  → compute live eligible drivers for THIS agency
  → insert one notification per eligible driver (event log)
  → broadcast is simultaneous; no ranking, no batching

Driver opens Matching
  → live query: approval + available + vehicle rank/capacity + preferences
  → optional: request compatibility score (advisory)
  → accepts

Accept transaction
  → SELECT ride FOR UPDATE
  → validate deadline, approval, availability, vehicle, conflict window
  → insert application (unique ride+driver)
  → if no active primary: become primary, ride → assigned
  → else: become backup with next backup_order
  → commit
```

### 6.3 Cancellation → reconfirmation → last-minute

```
Primary cancels
  → assignment → cancelled
  → find lowest backup_order with status = confirmed
  → set status = reconfirmation_pending
  → deadline = max(5 min, min(30 min, pickup − 15 min))
  → notify backup + agency

Backup reconfirms before deadline
  → assignment → primary, status = confirmed
  → ride → assigned, is_last_minute = false

Backup declines, or scheduler detects timeout
  → assignment → cancelled
  → repeat with next backup

No backups left
  → ride → open, is_last_minute = true
  → notify all available drivers approved by THIS agency
  → driver claims → becomes primary in a locked transaction
  → scheduler expires the ride at pickup time if still unclaimed
```

### 6.4 Completion and payment

```
Driver marks trip completed + enters amount
  → service checks the driver is the active primary
  → payment row created/updated: pending, requested_by = driver
  → rides.completion_requested_at set
  → agency dashboard shows a completion banner + demand

Agency confirms the final amount
  → ride → completed, completed_at set
  → primary assignment → completed
  → payment amount confirmed: pending
  → driver notified

Agency settles outside the app
  → marks payment paid, paid_at set
  → amount becomes immutable
  → driver notified

Driver dashboard
  → total / pending / paid
  → agency-wise and trip-wise history
```

### 6.5 Communication

```
Agency or assigned driver opens ride conversation
  → GET messages (participants only)
  → POST message
  → server pushes a `message` hint to both users over /ws
  → 20 s poll remains as a fallback
  → unread count in notification bell
```

### 6.6 Live tracking

```
Driver shares location (browser geolocation)
  → POST /api/rides/:id/location (active assignment checked)
  → insert into ride_tracking
  → push `ride:location` to ride participants
  → agency and driver maps move the marker

Agency opens the ride
  → GET /api/rides/:id/tracking
  → pickup + destination + latest point + trail + remaining km
  → addresses geocoded once (Nominatim, then demo table, cached in MySQL)
  → informational only; never affects allocation or payment
```

---

## 7. Module → API → data map

### Driver modules

| # | Module | Key endpoints | Tables |
|---|---|---|---|
| D1 | Matching notifications | `GET /api/rides/matching` | rides, vehicles, preferences, agency_driver_verifications |
| D2 | All opportunities | `GET /api/rides/opportunities` | rides, vehicles, agency_driver_verifications |
| D3 | Last-minute | `GET /api/rides/last-minute`, `POST /api/rides/:id/claim-last-minute` | rides, assignments |
| D4 | Payments | `GET /api/payments/driver`, `POST /api/payments/request/:rideId` | payments, rides, agencies |
| D5 | Profile | `GET /api/drivers/profile`, `PATCH /api/drivers/availability`, `POST /api/drivers/vehicle`, `POST /api/drivers/preferences`, `DELETE /api/drivers/preferences/:id`, `POST /api/drivers/documents` | drivers, vehicles, preferences, documents |
| D6 | Live trip | `POST /api/rides/:id/location`, `GET /api/rides/:id/tracking` | ride_tracking, rides |

### Agency modules

| # | Module | Key endpoints | Tables |
|---|---|---|---|
| A1 | Publish ride | `POST /api/rides` | rides, notifications |
| A2 | Ride & driver management | `GET /api/rides/agency`, `GET /api/rides/:id`, `GET /api/rides/:id/assignments` | rides, applications, assignments |
| A3 | Cancellation & last-minute | `POST /api/rides/:id/cancel`, `POST /api/rides/:id/reconfirm` | assignments, rides, notifications |
| A4 | Payments | `POST /api/payments/complete/:rideId`, `GET /api/payments/ride/:rideId`, `PATCH /api/payments/:id/status`, `GET /api/payments/agency` | payments, rides |
| A5 | Communication | `GET/POST /api/rides/:id/messages` | messages |
| A6 | Dashboard & reports | `GET /api/agencies/me/dashboard` | rides, assignments, payments |
| A7 | Live trip | `GET /api/rides/:id/tracking`, `POST /api/rides/:id/geocode` | ride_tracking, rides |

### Shared

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register/agency`, `POST /api/auth/register/driver`, `POST /api/auth/login`, `POST /api/auth/google`, `GET /api/auth/me` |
| Verification | `GET /api/drivers/review`, `GET /api/drivers/review/:driverId`, `POST /api/drivers/review/:driverId` |
| Notifications | `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all` |
| Files | `GET /api/documents/:id/file` (authenticated, replaces public `/uploads`) |
| AI | `GET /api/ai/rides/:id/compatibility`, `GET /api/ai/rides/:id/eta`, `POST /api/ai/demand/forecast` |
| Real-time | `WS /ws?token=<JWT>` (notifications, ride, message, location, verification hints) |

---

## 8. Data model

### 8.1 Relationships

```mermaid
erDiagram
    users ||--o| agencies : "1:1"
    users ||--o| drivers : "1:1"
    drivers ||--o{ vehicles : owns
    drivers ||--o{ driver_preferences : defines
    drivers ||--o{ documents : uploads
    agencies ||--o{ agency_driver_verifications : reviews
    drivers ||--o{ agency_driver_verifications : reviewed_in
    agencies ||--o{ rides : publishes
    rides ||--o{ ride_applications : receives
    drivers ||--o{ ride_applications : submits
    rides ||--o{ ride_assignments : has
    drivers ||--o{ ride_assignments : fulfils
    rides ||--o{ payments : generates
    rides ||--o{ messages : contains
    rides ||--o{ ride_tracking : "tracked by"
    rides ||--o{ ride_events : logs
    users ||--o{ notifications : receives
```

### 8.2 Invariants (must hold in every code path)

1. One `users` row per login identity.
2. One `agencies` or `drivers` profile per user, never both.
3. A driver has at most one active vehicle in v1.
4. One application per `(ride, driver)` — DB unique key.
5. One assignment per `(ride, driver)` — DB unique key.
6. **At most one active primary per ride** — DB-enforced (see 8.4).
7. `backup_order` is unique and contiguous per ride.
8. One payment per `(ride, driver)` — DB unique key.
9. A ride belongs to exactly one agency.
10. A payment belongs to the ride's agency and the assigned driver.
11. A driver can only accept a ride from an agency that approved them.
12. A driver cannot hold active assignments within the conflict window on the same date.

### 8.3 Required schema corrections

| Table | Change | Reason |
|---|---|---|
| `agencies` | Remove `FOREIGN KEY (verified_by_agency_id)` | Column does not exist; fresh install fails |
| `agency_driver_verifications` | Add `pending` to status; add `reviewed_at` | Per-agency lifecycle |
| `rides` | Add `completed_at`, `cancelled_at` | Auditable state transitions |
| `ride_assignments` | Add `cancelled_at`, `cancellation_reason`, `reconfirmation_requested_at` | Cancellation audit |
| `ride_assignments` | Add generated `active_primary_ride_id` + unique index | DB-level single-primary guarantee |
| `payments` | Add `notes`; enforce amount immutability when paid | D10 |
| `messages` | Add index `(ride_id, sent_at)` | Conversation queries |
| `notifications` | Add index `(user_id, created_at)` | Bell queries |
| `ride_events` | New audit table | Trip history + viva traceability |

### 8.4 Single-primary guarantee

MySQL has no partial unique indexes, so use a generated column:

```sql
ALTER TABLE ride_assignments
  ADD COLUMN active_primary_ride_id INT
    GENERATED ALWAYS AS (
      CASE
        WHEN assignment_type = 'primary'
         AND status IN ('confirmed', 'reconfirmation_pending')
        THEN ride_id
        ELSE NULL
      END
    ) VIRTUAL,
  ADD UNIQUE KEY uq_one_active_primary (active_primary_ride_id);
```

Use `VIRTUAL`, not `STORED`: MySQL refuses to add a foreign key on `ride_id` when a **stored** generated column also references `ride_id`. A virtual generated column can still be uniquely indexed.

MySQL allows multiple `NULL`s in a unique index, so backups and cancelled rows are unaffected. This makes duplicate-primary allocation **impossible at the database level**, even if application code has a bug.

### 8.5 Eligibility query (shape)

SQL still owns the hard eligibility rules: per-agency approval, an active
vehicle that can serve the requirement, and an open ride whose deadline has not
passed. Preferences are evaluated in JavaScript by
`services/preference-match.service.js`, so text matching and GPS area matching
share one tested implementation.

```sql
-- Candidate drivers for a published ride (hard rules only)
SELECT DISTINCT d.id, d.user_id
FROM drivers d
JOIN vehicles v
  ON v.driver_id = d.id AND v.is_active = 1
JOIN agency_driver_verifications adv
  ON adv.driver_id = d.id
 AND adv.agency_id = ?          -- the publishing agency
 AND adv.status = 'approved'
WHERE d.is_available = 1
  AND v.seating_capacity >= ?
  AND FIELD(v.vehicle_type, 'hatchback','sedan','suv','van','mini_bus')
      >= FIELD(?, 'hatchback','sedan','suv','van','mini_bus');
```

Then, for each candidate, `findBestMatch(preferences, ride)` applies:

| Check | Rule |
|---|---|
| Pickup | text contains either way **OR** haversine distance ≤ `match_radius_km` |
| Destination | same rule |
| Shift | `any` or equal to the ride's shift |
| Trip distance | unknown, or ≤ `max_distance_km` |

Area matching exists because the same place can have several names:

```
preference : "Bidadi Town"      -> "Kumbalagodu"
ride       : "Bidadi, Wonderla" -> "Ramohalli Gate, Kumbalagudu"
```

The words do not overlap, but the coordinates are 4.9 km and 3.1 km apart, so
the preference matches. The Matching card and the AI score both report the
measured distance. This remains a **preference filter**, never a ranking or an
allocation rule.

For the All Opportunities board, preferences are ignored (the ride is only
annotated with a match badge). For last-minute, add `r.is_last_minute = 1`.

### 8.6 Shift helper

| Pickup time | Shift |
|---|---|
| 06:00–11:59 | morning |
| 12:00–16:59 | afternoon |
| 17:00–21:59 | evening |
| 22:00–05:59 | night |

---

## 9. AI design (honest version)

### 9.1 What it is

| Feature | Method | Honest label |
|---|---|---|
| Compatibility score | Deterministic weighted rule set | **Rule-based advisory score** |
| Demand forecast | Zero-filled same-weekday average over six weeks | **Statistical baseline forecast** |
| Trip ETA | Distance ÷ typical shift speed + buffer | **Transparent speed baseline** |
| Document OCR | On-device Vision/Tesseract text recognition + regex field parsing | **Computer-vision extraction, human-confirmed** |

Neither is trained machine learning. The PPT must not claim otherwise. If a trained model is added later, it needs a labelled dataset and a measured error metric.

### 9.2 Compatibility score

```
25 × pickup match
+ 25 × destination match
+ 20 × shift match
+ 15 × distance match
+ 15 × vehicle match
= 0–100
```

Interpretation: 85–100 excellent, 65–84 good, 40–64 possible, below 40 low preference. Ineligible driver = 0.

The score is **advisory to the driver**. It never ranks drivers for the agency and never affects allocation.

### 9.3 Demand forecast

**Phase 6 upgrade.** The first version averaged only the days that happened to
have a ride. That over-estimates: a week with no demand is evidence, not a
missing row. The current model zero-fills the window.

```
window   = [target_date - 42 days, target_date)
forecast = sum(ride counts on every occurrence of the target weekday)
         / count(every occurrence of the target weekday in the window)
```

Comparable history priority:

1. Same weekday + route + vehicle type + shift
2. Same weekday + route + vehicle type
3. Same weekday
4. All historical rides from the same agency (average on active days, because
   there is no same-weekday sample to zero-fill)

If there is no history at all, the result is `confidence = "insufficient"`, not
a confident zero.

**Why 42 days?** Six occurrences of each weekday: enough for a stable average,
short enough to follow current demand. It is one constant, `LOOKBACK_DAYS`,
in both the Python model and the Node fallback.

**Explainability.** The response returns:

| Field | Purpose |
|---|---|
| `forecasted_ride_count`, `forecast_range`, `variability` | The number and an honest range (`mean ± pstdev`, 0.3 floor) |
| `confidence`, `confidence_reason`, `historical_sample_days` | How much evidence, and how stable |
| `weekday_profile` | Expected demand for all seven weekdays |
| `shift_profile`, `top_routes` | Where the demand sits |
| `comparable_days` | The actual dates behind the average |
| `already_scheduled`, `remaining_expected` | What the agency has already published for that date |
| `recommendation` | `ceil(upper range)` drivers, compared with approved/available/eligible fleet |

The backend adds two pieces of context the pure model cannot know: rides already
scheduled on the target date, and the number of approved drivers whose active
vehicle can serve the requirement. That is why the panel can say “keep 3 drivers
free; only 1 is available”.

**Agency isolation.** The history query is `WHERE agency_id = ?`. One agency's
rides never enter another agency's sample.

**Offline behaviour.** The FastAPI service is primary. If it is unreachable,
`backend/services/demand-forecast.service.js` runs the same rules in Node and
the response is marked `source: "local_fallback"`. The panel says “AI service
offline — built-in baseline”. This mirrors the ETA fallback and keeps the
agency dashboard useful during a demo with no Python service.

### 9.4 Trip ETA

```
minutes = distance_km ÷ typical_shift_speed × 60 × 1.15
range   = minutes ± max(4, 20% of minutes)
```

Typical speeds: morning 22, afternoon 24, evening 19, night 32 km/h. When at least three comparable completed trips exist, their average duration is used instead. The response is labelled `model_type: "transparent_speed_baseline"` and `advisory_only: true`.

### 9.5 Document OCR

**Phase 7.** Uploaded documents are now read automatically. The purpose is to
reduce manual typing for the driver and to surface an expiring licence or
insurance before an agency has to chase it. It is **not** an approval decision.

```
image/PDF → on-device OCR → raw text → regex field extraction → human review
```

| Piece | File |
|---|---|
| OCR engine and parser | `ai-service/app/ocr.py` |
| macOS Vision helper | `ai-service/app/vision_ocr.swift` |
| Internal endpoint | `POST /documents/ocr` in `ai-service/app/main.py` |
| Backend adapter | `analyzeDocument` in `backend/services/ai.service.js` |
| Storage and confirmation | `saveDocumentOcr`, `confirmDocumentOcr` in `driver.service.js` |
| Driver UI | `frontend/src/pages/driver/Verification.jsx` |
| Agency UI | `frontend/src/pages/agency/DriverReview.jsx` |

**Engine choice.** macOS ships with the Vision framework, so the demo needs no
Tesseract install, no API key, and no network call. `vision_ocr.swift` compiles
once into a small cached binary. On other machines the Python module falls back
to Tesseract if `tesseract` and `pytesseract` are present. If neither engine is
available, the upload still succeeds and the UI says “Scan unavailable”.

**What is extracted.**

- document number, by type: driving licence (`KA0120180001234`), RC
  (`KA01AB1234`), insurance policy, PAN, masked Aadhaar,
- expiry date, from lines labelled “valid till”, “valid upto”, “expiry”,
  “expires”, or a year range such as “Valid: 2024 - 2034”,
- OCR confidence and warnings.

A driving licence can print a normal validity and a transport validity. The
parser takes the **earliest** expiry across labelled lines, which is the safer
date to warn about. Inside one line it takes the latest date, so a range uses
its end year.

**Human-in-the-loop.** Every value is shown as “detected”, never as truth. The
driver can correct the number or expiry; the row then becomes `confirmed`. The
agency sees the same fields and a warning when the document is expired or
expires within 30 days. OCR never changes `documents.verification_status`;
only an agency decision does that.

**Mobile uploads.** The frontend prepares a document before it is base64
encoded. A PDF is sent unchanged. A phone photo over 1.5 MB is drawn to a
canvas at a maximum edge of 2000 px and re-encoded as JPEG at 0.85 quality, so
a 4 MB camera photo becomes a few hundred kilobytes and still reads clearly.
HEIC/HEIF photos are converted to JPEG in the same step; if a browser cannot
decode the image, the original file is sent and the server returns a clear
error. This keeps mobile uploads under the 8 MB limit without needing a native
app.

**Failure handling.** OCR runs after the file is written and before the upload
response. A timeout or engine error is caught, stored as `failed` or
`unavailable`, and the upload still returns `201`. The driver can press
“Scan now” / “Re-scan”, which calls `POST /api/drivers/documents/:id/ocr`.

**Privacy.** Recognition is on-device. The raw text is stored only to support
audit/debugging and is not returned in the profile API. The extracted fields
are visible to the owning driver and to agencies that can already review the
document.

### 9.6 Failure handling

- Backend calls FastAPI with a 1.5 s timeout.
- On timeout or error, return `null` for the score and keep the ride fully usable.
- Never block publishing, accepting, or allocation on the AI service.

---

## 10. Access control matrix

| Resource | Driver | Owning agency | Other agency |
|---|---|---|---|
| Own profile | Read/write | — | — |
| Other driver profile | No | Read (review) | Read (review) |
| Driver documents | Own | Read (D9) | Read (D9) |
| Published ride | Read if open / involved | Read/write | No |
| Applications | Own | Read for own rides | No |
| Assignments | Own | Read for own rides | No |
| Payments | Own | Read/write for own | No |
| Messages | If assigned/applied | If owns ride | No |
| Notifications | Own | Own | Own |

Known current gaps: `GET /api/rides/:id`, `GET /api/rides/:id/assignments`, and `/uploads` are too permissive. Fix in Phase 1/4.

---

## 11. Gap analysis — what is actually missing

### Backend

| Gap | Current state | Required |
|---|---|---|
| Per-agency verification | Global `is_verified`; rejection by one agency wipes everyone | Per-agency source of truth |
| Live matching | Matching list reads `notifications` rows | Live eligibility query |
| Vehicle hierarchy | Exact `vehicle_type = ?` | Rank comparison |
| Conflict rule | Primary only, 2 h | Primary + backup, configurable |
| Scheduler | None; timeouts only checked on request | 60 s job |
| Reconfirmation deadline | Hardcoded 30 min | D7 formula |
| Notifications API | Insert-only; no read endpoints | List + mark read |
| Messages API | Table only | Ride-scoped conversation |
| File access | Public `/uploads` | Authenticated streaming |
| Preference delete | Frontend calls it; route missing | Implement |
| Payment lock | Paid can revert to pending | Enforce D10 |
| Input validation | Ad hoc | Central schema validation |
| Tests | AI only | Service + integration tests |

### Frontend

| Gap | Current state | Required |
|---|---|---|
| Routing | None; role switch in one component | React Router + route guards |
| Page structure | `pages/` exists but unused; `App.jsx` is a monolith | Use the pages, split components |
| Last-minute UI | API exists; no screen | Driver tab + claim |
| Cancel / reconfirm UI | API exists; no screen | Driver actions |
| Notifications | No bell or list | Bell + unread count |
| Messages | No UI | Ride conversation |
| Agency ride detail | Page exists but unused | Primary/backup management |
| Reports | Basic metrics only | Module 6 report view |
| Verification UI | Global status language | Per-agency status |

### Operations

- No seed script.
- No `.env.example` verification for all three services.
- No deployment notes.
- No screenshots/test evidence for the PPT.

---

## 12. Roadmap to finish

Each phase ends with a working demo and a short review.

| Phase | Goal | Main work | Demo checkpoint | Status |
|---|---|---|---|---|
| 0 | Database foundation | Rewrite `schema.sql`, write `002` migration, seed script, fix broken FK | Fresh DB installs cleanly | DONE |
| 1 | Per-agency verification | Schema + service + API + review UI + eligibility gating | Agency A approves; Agency B still sees pending | DONE |
| 2 | Live matching + vehicle rules | Rewrite matching queries, rank comparison, conflict rule | Driver edits preference and immediately sees/hides rides | DONE |
| 3 | Time-based recovery | Scheduler, reconfirmation deadline, expiry, last-minute | Primary cancels → backup prompted → timeout cascades | DONE |
| 4 | Communication + notifications | Messages API/UI, notifications API/UI, authenticated files | Two-way ride chat + bell | DONE |
| 5 | Frontend restructure | Router, layouts, page split, API client, guards | Every module reachable by URL | DONE |
| 6 | Payments + reports | Completion flow, immutability, agency reports | Pending → paid, locked | DONE |
| 7 | AI + testing | Fallback, forecast sample size, service tests, integration tests | AI down → rides still work | DONE (unit + live API) |
| 8 | Demo pack | PPT diagrams, screenshots, seed demo data, deployment | End-to-end scripted demo | Pending PPT/screenshots |

---

## 13. Open items

| # | Item | Status |
|---|---|---|
| O1 | Exact demo/evaluation date | Still unknown; demo script is ready |
| O2 | Matching/All lists show only rides from approved agencies | CONFIRMED and implemented |
| O3 | Vehicle rank allows any larger type, including van/mini-bus for sedan | CONFIRMED and implemented |
| O4 | Chat polling (10 s) instead of WebSocket | CONFIRMED and implemented |
| O5 | Backend test depth | 19 `node:test` rule tests + live API lifecycle checks |

---

## 14. Non-negotiable rules for the implementation

1. Never change allocation logic without a written decision here.
2. Never introduce driver ranking, scoring-based ordering, or rejection penalties.
3. Never let the AI service block a ride operation.
4. Never expose driver documents publicly.
5. Never mark a backup as confirmed without explicit reconfirmation.
6. Every state transition that can race must run inside a transaction with row locks.
7. Every new rule gets a test and a line in this document.

---

## 15. Implementation log

### Phase 0 — 27 November 2026 — Database foundation (DONE)

**Artifacts**

| File | Purpose |
|---|---|
| `database/schema.sql` | Full fresh-install schema, 15 tables, indexes, constraints |
| `database/migrations/002_per_agency_verification.sql` | Incremental migration for the existing database |
| `database/seed-demo.sql` | Idempotent demo dataset (2 agencies, 4 drivers, 7 rides) |
| `database/run-sql.js` | SQL runner for machines without the `mysql` CLI |
| `backend/uploads/demo-*.pdf` | Clearly marked demo documents |

**Validated**

- Fresh schema + seed executed on a temporary database: 15 tables, 7 rides, 4 assignments, 2 payments, 6 per-agency approvals.
- Duplicate primary insertion rejected by MySQL with `ER_DUP_ENTRY`.
- Migration 002 executed on a structural copy of the live schema.
- Migration 002 applied to the live database.
- Pre-migration backup: database `triplink_backup_20261127_phase0`.
- API smoke test: health, agency register/login, driver register/login, profile, preferences, availability, review list, payments — all passed.

**Two MySQL lessons from this phase**

1. A `STORED` generated column that references `ride_id` prevents MySQL from creating a foreign key on `ride_id`. The fix is `VIRTUAL`; a virtual generated column can still carry a unique index.
2. `NULL > 0` evaluates to `NULL`, not `FALSE`. Assigning that to a `NOT NULL` column fails. Always use `COALESCE(expr, FALSE)` when deriving a boolean from an aggregate that may be empty.

**Data note**

`Rahul Kumar` (driver 1) had the legacy global `is_verified = 1` but no recorded approving agency. Under the per-agency model his badge is now `0`; one agency must approve him. This is expected, not data loss.

### Phase 1–4 — 28 November 2026 — Rules, scheduler, messaging, UI (DONE)

**Backend**

| File | Change |
|---|---|
| `config/constants.js` | Vehicle ranks, shifts, required documents, conflict window, reconfirmation constants, upload limits |
| `utils/rules.js` | Pure `getShiftFromTime`, `vehicleCanServe`, `vehicleRankSql`, `computeReconfirmationDeadline`, `isPastPickup` |
| `utils/audit.js` | `logRideEvent` inside the caller's transaction |
| `utils/notify.js` | `notifyUser`, `notifyUsers`, user-id lookups |
| `services/driver.service.js` | Per-agency verification, re-upload resets all agencies, badge recomputation, soft-deleted preferences, secure document lookup |
| `services/ride.service.js` | Live matching (no notification rows), agency-approval join, vehicle rank, preferences only for Matching, own assignments stay visible |
| `services/allocation.service.js` | Row lock, approval + vehicle + availability checks, conflict window across primary and backup, primary/backup allocation |
| `services/cancellation.service.js` | Reconfirmation formula, cascade promotion, last-minute board scoped to approved drivers, expiry jobs |
| `services/payment.service.js` | Completion timestamp, paid-amount lock, no paid→pending, metric aliases, backups cancelled on completion |
| `services/message.service.js` | Ride-scoped threads, participant checks, unread counts, 10-second polling compatible |
| `services/notification.service.js` | Bell list, unread count, mark read |
| `jobs/scheduler.js` | `node-cron` every 60 s, overlap guard, four idempotent jobs |
| `server.js` | Scheduler wiring, public `/uploads` removed, JSON 404 and central error handler |

**API additions**

- `DELETE /api/drivers/preferences/:preferenceId`
- `GET /api/drivers/documents/:documentId/file` (authenticated stream)
- `GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`
- `GET /api/messages/threads`, `GET /api/messages/unread-count`, `GET /api/messages/ride/:rideId`, `POST /api/messages/ride/:rideId`

**Frontend**

- `lib/auth.jsx`: `AuthProvider` + `useAuth`, JWT in `localStorage` with documented trade-off.
- `App.jsx`: `BrowserRouter`, role-protected routes, shared `Layout`.
- `pages/Messages.jsx`: ride-scoped chat with 10-second polling.
- `components/NotificationBell.jsx`: 20-second unread polling, mark read, deep links.
- `pages/driver/Verification.jsx`: vehicle, document upload, per-agency decision list.
- Existing pages aligned to real API shapes (`my_response`, `my_role`, `registration_number`, `trip_amount`, `paymentHistory`, `primaryDriver`).
- Paid payments are locked in the agency UI.

**Validated**

- `npm test`: 19 pure-rule tests pass.
- `npm run build`: frontend production build passes.
- Live API lifecycle: publish → Matching vs All Opportunities → primary → backup #1 → backup #2 → duplicate response rejected → primary cancel → backup reconfirmation → promotion → backup cancel → completion → payment paid → amount locked.
- Per-agency isolation: Arjun approved by agency 1, `not_reviewed` for agency 2; agency 2 rides absent from his Matching list.
- Document security: no token `401`, other driver `403`, owning driver `200`, agency `200`, public `/uploads` `404`.
- Scheduler integration: expired open ride without primary, closed window with primary, expired reconfirmation cascade, orphan recovery.

**Design refinement discovered during testing**

A ride must remain `open` after the first primary is assigned, otherwise no later driver can join as a backup. The scheduler now closes the window at the acceptance deadline: a ride with a primary becomes `assigned`, a ride without one expires. Own assignments remain visible through `asg.id IS NOT NULL` even after the ride leaves the open boards.

**AI service alignment**

- `ai-service/app/scoring.py` now uses per-agency approval (`agency_approved`) and the same vehicle-rank rule (SUV may serve sedan).
- `backend/services/ai.service.js` checks agency approval before scoring and only sends active preferences.
- Scoring remains deterministic and advisory; it is not trained ML.

### Phase 5 — 29 November 2026 — GPS area matching for preferences (DONE)

**Problem**

The old preference filter was pure SQL `LIKE`. A driver who saved
`Bidadi Town → Kumbalagodu` was silently skipped for an agency ride written as
`Bidadi, Wonderla → Ramohalli Gate, Kumbalagudu`, even though the places are a
few kilometres apart. The driver saw no Matching ride and received no bell
notification.

**Change**

| File | Change |
|---|---|
| `services/preference-match.service.js` | New pure evaluator: text match **or** haversine distance ≤ `match_radius_km`; shift and trip-distance checks; explainable reasons and `toPublicMatch` |
| `services/geocode.service.js` | `geocodePreference`, `geocodePreferencesForDriver`; expanded Bengaluru fallback table (Bidadi, Wonderla, Kumbalagodu, Ramohalli, Kengeri, …) |
| `services/ride.service.js` | Publish-time notification now runs after a bounded geocode wait; late area pass notifies only new drivers; Matching/All boards annotate `preference_match` and filter with the shared evaluator |
| `services/driver.service.js` | Preferences store `match_radius_km` and geocode immediately; `refreshPreferenceGeocodes` retries failures |
| `services/ai.service.js`, `ai-service/app/scoring.py` | Compatibility score receives coordinates and reports the measured distance; still advisory |
| `controllers/driver.controller.js`, `routes/driver.routes.js` | `POST /api/drivers/preferences/geocode` |
| `database/schema.sql`, `migrations/004_preference_area_matching.sql` | Preference coordinates, `match_radius_km` (1–50, default 10), `geocoded_at` |
| `backend/scripts/backfill-preference-geocodes.js` | One-off backfill for existing rows |
| `frontend/src/pages/driver/Preferences.jsx` | Radius input, area status badge, retry button |
| `frontend/src/pages/driver/Dashboard.jsx` | “Pickup 4.9 km from your saved area” badge |
| `frontend/src/pages/agency/Dashboard.jsx` | Publish notice includes area-matched count |

**Guarantees**

- Area matching is a preference filter only. It never ranks, selects, or blocks
  a driver. The ride remains in **All Opportunities** for every approved driver
  with a suitable vehicle.
- Notifications are still a convenience layer. If geocoding fails, text
  matching still works, and the driver can retry from Preferences.
- The same rules are implemented in Node and in the AI service, and both are
  unit-tested.

### Phase 6 — 29 November 2026 — Explainable agency demand forecasting (DONE)

**Problem**

The forecast was a bare average over the days that happened to have a ride. With
the demo data it fell back to "all historical rides" and returned a number with
no visible evidence. The agency could not tell whether to trust it, and the
panel showed only one line of text.

**Change**

| File | Change |
|---|---|
| `ai-service/app/forecasting.py` | Six-week zero-filled weekday baseline, confidence by variation, weekday/shift/route breakdowns, comparable dates, already-scheduled and fleet recommendation |
| `ai-service/app/main.py` | Accepts a `context` object and returns a clear `422` on an invalid target |
| `backend/services/ai.service.js` | Queries the agency's history, the target date's scheduled rides, and the approved/available/eligible fleet; passes them as context |
| `backend/services/demand-forecast.service.js` | Node mirror of the same baseline, used when the AI service is down |
| `backend/controllers/ai.controller.js` | Validates `pickup_date`, `pickup_time`, and `vehicle_type_required` before calling the service |
| `frontend/src/pages/agency/Dashboard.jsx` | Forecast panel: confidence chip, range, weekday chart, already-scheduled line, driver recommendation, busiest routes, comparable-day chips, offline note, honest empty state |
| `database/seed-demo.sql` | Six weeks of back-dated completed rides for both agencies, so the forecast has a real sample without flooding the recent-rides table |

**Guarantees**

- Forecasts use only the authenticated agency's rides.
- The model is a statistical baseline, not trained ML; the UI and docs say so.
- A missing sample is `insufficient`, never a confident zero.
- The recommendation is advisory. It never allocates, ranks, or blocks a driver.
- If the AI service is down, the Node fallback returns the same rules and the
  panel labels the result.

**Demo numbers** (Skyline Travels, Monday 30 Nov 2026, `Koramangala → Whitefield`,
09:00, sedan):

- expected 2 rides, likely range 1.7–2.3, high confidence (6 stable Mondays),
- 4 rides already scheduled that day, 1 on this route, 1 in this slot,
- 3 eligible drivers free, so no shortfall,
- busiest route `Koramangala → Whitefield` with 48 rides over 30 active days.

### Phase 7 — 3 December 2026 — Advisory document OCR (DONE)

**Problem**

Drivers and agencies read licence, RC, and insurance files by eye. Expiry dates
were easy to miss, and a driver had to type the same numbers into the profile.

**Change**

| File | Change |
|---|---|
| `ai-service/app/ocr.py` | On-device OCR, document-number and expiry parsing, confidence, warnings, graceful “unavailable” result |
| `ai-service/app/vision_ocr.swift` | macOS Vision helper for images and PDFs, compiled once into a cache |
| `ai-service/app/main.py` | `POST /documents/ocr` with base64 input and size/type validation |
| `backend/services/ai.service.js` | `analyzeDocument` adapter; OCR failure never blocks an upload |
| `backend/services/driver.service.js` | Stores OCR status, engine, confidence, number, expiry; `confirmDocumentOcr` for driver corrections |
| `backend/controllers/driver.controller.js` | Runs OCR on upload, plus `POST`/`PATCH /api/drivers/documents/:id/ocr` |
| `database/schema.sql`, `migrations/005_document_ocr.sql` | OCR columns and an expiry index |
| `frontend/src/pages/driver/Verification.jsx` | Scan result, expiry badge, “Scan now”, correction form, expiring-document banner |
| `frontend/src/pages/agency/DriverReview.jsx` | Detected number/expiry/confidence and an expiry warning during review |
| `database/seed-demo.sql` | Demo documents carry pre-computed OCR fields so the panel is populated on a fresh seed |

**Guarantees**

- OCR is advisory. It never changes `documents.verification_status`.
- A human can correct every field; corrected rows are marked `confirmed`.
- An OCR failure is stored as `unavailable`/`failed`; the document upload still
  succeeds and the driver can retry.
- Recognition is on-device; no document is sent to a third party.
- The agency still makes the approval decision. Expiry warnings are prompts,
  not automatic rejections.

**Demo result** (the seeded demo driving licence PDF):

- engine `macos_vision`, confidence 100%,
- number `KA0120180001234`,
- expiry `2034-12-31`, status `valid`.

### Phase 8 — 3 December 2026 — Light/dark interface refresh (DONE)

**Problem**

The screens were light-only, the header was dense, and the login page carried
a large explanatory block that made the first screen feel heavier than the
product.

**Change**

| File | Change |
|---|---|
| `frontend/src/lib/theme.jsx` | Theme state, saved preference, system default, `color-scheme` |
| `frontend/src/components/ThemeToggle.jsx` | Accessible sun/moon toggle |
| `frontend/index.html` | Pre-paint theme script, so there is no white flash |
| `frontend/src/index.css` | Surface/border/text variables, dark palette mapping, shared field and button styles |
| `frontend/src/components/Layout.jsx` | Sticky header, brand mark, pill navigation, avatar, icon bell, theme toggle, skip link |
| `frontend/src/pages/Login.jsx` | Simpler split login, segmented sign-in/create mode, role choice, theme toggle |
| `frontend/src/components/NotificationBell.jsx` | Icon button, accessible expanded state |
| `frontend/src/components/StatusBadge.jsx`, `InstallAppButton.jsx` | Consistent small controls |

**Guarantees**

- The theme affects only presentation. No API, rule, or data path changed.
- The choice is stored per browser; the app follows the OS when no choice exists.
- The login screen and every console page use the same palette and controls.
- Existing page logic and demo data are untouched.
- No additional dependency was added for icons or theming.

### Phase 9 — 3 December 2026 — Google sign-in beyond localhost (DONE)

**Problem**

The Google button is issued by Google Identity Services for a fixed list of
JavaScript origins. It worked on the development origin, but a deployed domain
was rejected with *“The given origin is not allowed for the given client ID.”*

**Change**

| File | Change |
|---|---|
| `README.md` | Deployment checklist for the Google Cloud console, HTTPS, matching client IDs, consent-screen publishing, and CORS |
| `backend/.env.example`, `frontend/.env.example` | Document `CORS_ORIGINS` and the build-time Google client ID |
| `backend/server.js` | `CORS_ORIGINS` allow-list instead of an unconditional open policy |
| `backend/services/auth.service.js` | Link `google_subject` on the first Google login of an existing email account; `REGISTRATION_REQUIRED` code for first-time users |
| `backend/controllers/auth.controller.js` | Return the error code with the message |
| `frontend/src/lib/api.js` | Preserve the backend error code |
| `frontend/src/pages/Login.jsx` | Responsive Google button, no re-render on each keystroke, script/origin fallback note, automatic switch to the registration form for a first-time Google user |

**Guarantees**

- The backend still verifies the Google ID token signature, audience, and
  verified email; the new origin does not weaken that check.
- A first Google login for an existing password account is linked by verified
  email, and an already-linked subject is never overwritten.
- Email/password login is unaffected when the Google script is blocked or the
  origin is not yet registered.
