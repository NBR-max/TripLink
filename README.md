# TripLink

TripLink is a college project that connects **travel agencies** with **independent drivers** for employee transport. An agency publishes a ride requirement; eligible drivers accept; the first acceptance becomes the primary driver and later acceptances form an ordered backup queue.

The project deliberately avoids driver ranking. Every eligible driver sees the same ride at the same time, and the AI service is **advisory only** — it never chooses a driver and never blocks a ride.

> **Deploying it?** Read [DEPLOYMENT.md](DEPLOYMENT.md) for the recommended Vercel + Railway setup, environment variables, database seeding, and troubleshooting.

---

## 1. Technology stack

| Layer | Technology | Port |
|---|---|---|
| Frontend | React 19, Vite, Tailwind CSS 4, React Router | 5173 |
| Backend API | Node.js, Express 5, mysql2, JWT, bcryptjs | 3001 |
| Database | MySQL 8 | 3306 |
| AI service | Python, FastAPI | 8000 |
| Scheduler | node-cron (inside the backend) | — |

---

## 2. Running the project

### Database

```bash
# Fresh install (creates schema + demo data)
node database/run-sql.js database/schema.sql
node database/run-sql.js database/seed-demo.sql

# Existing database created before per-agency verification
node database/run-sql.js database/migrations/002_per_agency_verification.sql

# Existing database created before real-time / tracking / payment demands
node database/run-sql.js database/migrations/003_realtime_tracking_payments.sql

# Existing database created before GPS area matching for preferences
node database/run-sql.js database/migrations/004_preference_area_matching.sql
node backend/scripts/backfill-preference-geocodes.js

# Existing database created before advisory document OCR
node database/run-sql.js database/migrations/005_document_ocr.sql

# Existing database created before forgot-password support
node database/run-sql.js database/migrations/006_password_reset.sql
```

`database/schema.sql` is the single source of truth. The demo seed is idempotent and only deletes users whose email ends with `@triplink.demo`.

### Backend

```bash
cd backend
npm install
npm start          # http://localhost:3001
npm test           # 69 pure-rule, distance, area-match, forecast, email, phone, reset and realtime-safety unit tests
```

Required `backend/.env` values:

```env
PORT=3001
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=your_password
DB_NAME=triplink
DB_PORT=3306
JWT_SECRET=change_this
JWT_EXPIRES_IN=7d
AI_SERVICE_URL=http://127.0.0.1:8000
# Optional: AI_SERVICE_API_KEY=...
# Optional: GOOGLE_CLIENT_ID=...
# Optional: DISABLE_SCHEDULER=true
# Forgot password: add SMTP_* and/or TWILIO_* for real delivery.
# Without either, the reset page shows a demo code.
# Optional: PASSWORD_RESET_DEMO=false
```

### Frontend

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
npm run build
node scripts/generate-pwa-icons.cjs   # regenerate PWA icons if needed
```

The PWA service worker and browser geolocation require a secure context: `localhost` or HTTPS. On a phone opened over plain LAN HTTP, use the **Send demo point** button for the map; the app itself still works.

Vite proxies `/api` to `http://localhost:3001`. Override with `VITE_PROXY_TARGET`.

### AI service (optional)

```bash
cd ai-service
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

The backend still works when the AI service is down. The compatibility endpoint returns `503`; the demand forecast falls back to the same explainable baseline running locally in Node. Publishing, matching, allocation, messaging, and payments never depend on the AI service.

### Deploying Google sign-in

Google Identity Services only accepts the JavaScript origins registered for the
OAuth client. Each origin you use must be on that list, including the local
development origin and the production domain.

1. Open **Google Cloud Console → APIs & Services → Credentials**
   (`https://console.cloud.google.com/apis/credentials`), then open the
   **OAuth 2.0 Client ID** of type **Web application**.
2. Under **Authorized JavaScript origins**, add every origin users will open,
   with the scheme and host, no path and no trailing slash:
   - `http://localhost:5173` for development
   - `https://your-frontend.example.com` for production

   Add each preview or alternate domain separately; Google does not accept
   wildcards. `localhost` and `127.0.0.1` are different origins. This project's
   deployed site is `https://triplinktl.netlify.app`.
3. **Authorized redirect URIs** are not required for this button. It returns an
   ID token to the page and the backend verifies it with
   `google-auth-library`.
4. Use the **same** client ID on both sides:
   - backend `.env`: `GOOGLE_CLIENT_ID=...`
   - frontend `.env`: `VITE_GOOGLE_CLIENT_ID=...`

   If development and production use separate clients, list both IDs
   comma-separated in `GOOGLE_CLIENT_ID`; the backend accepts either audience.
   Vite inlines `VITE_GOOGLE_CLIENT_ID` at build time, so rebuild the frontend
   after changing it.
5. Publish the **OAuth consent screen**, or add the Google accounts as **test
   users** while the app is in Testing. Only test users can sign in before the
   app is published.
6. Serve the frontend over **HTTPS** (except `localhost`). When the frontend
   and backend are on different domains, set both:
   - frontend build: `VITE_API_URL=https://your-api.example.com`
   - backend `.env`: `CORS_ORIGINS=https://your-frontend.example.com`

   Rebuild the frontend after changing `VITE_API_URL`. Leave `VITE_API_URL`
   empty and `CORS_ORIGINS` empty for the local Vite proxy.

If the button cannot load, the login page shows a short note and email/password
sign-in still works. The browser console usually reports
`The given origin is not allowed for the given client ID`; that means the
current origin is missing from step 2.

### Deploying the frontend (Vercel or Netlify)

Vercel or Netlify should host the **Vite frontend only**. The Express backend,
WebSocket hub, MySQL database, and scheduler need a long-running host such as
Railway, Render, Fly.io, or a VPS. Serverless functions are not a drop-in
replacement for `backend/server.js`.

This repository is a monorepo: the Vite app is in `frontend/` and the
repository root has no `package.json`. A root deployment without the included
`vercel.json` or `netlify.toml` has nothing to build, which is why the host
returns **“page not found.”** See [DEPLOYMENT.md](DEPLOYMENT.md) for both
configurations.

Recommended setup:

1. In Vercel, open **Project → Settings → General** and set **Root Directory**
   to `frontend`.
2. Keep the **Vite** framework preset. Build command `npm run build`, output
   directory `dist`.
3. Add these environment variables, then redeploy:

   ```env
   VITE_API_URL=https://your-backend.example.com
   VITE_WS_URL=wss://your-backend.example.com/ws
   VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   ```

   `VITE_*` values are compiled into the build, so changing one requires a new
   deployment.
4. Add the frontend domain to the backend `CORS_ORIGINS` and to the Google
   **Authorized JavaScript origins**.
5. Open `/agency` directly or refresh it. The included `vercel.json` and
   `netlify.toml` add the SPA rewrite, so client-side routes return
   `index.html` instead of a 404.

For **Netlify**, leave the Base directory empty; the root `netlify.toml`
builds `frontend/` and publishes `dist`. If you prefer to set the base
directory to `frontend` in the Netlify UI, enter the build settings manually
and do not also use the root config's `base`.

If you prefer to keep the Vercel Root Directory at the repository root, the root
`vercel.json` already builds `frontend/` and publishes `frontend/dist`.

`VITE_API_URL` is required because the deployed shell otherwise calls `/api` on
the frontend domain, where no backend exists. `VITE_WS_URL` is required for live
updates; without it the realtime client tries `wss://<frontend-host>/ws` and
falls back to periodic polling.

---

## 3. Demo logins

All demo passwords are shown below. Run `database/seed-demo.sql` first.

| Role | Email | Password | Profile |
|---|---|---|---|
| Agency | `agency1@triplink.demo` | `Agency@123` | Skyline Travels |
| Agency | `agency2@triplink.demo` | `Agency@123` | MetroMove Fleet |
| Driver | `driver1@triplink.demo` | `Driver@123` | Arjun Rao, sedan, Koramangala→Whitefield plus a Bidadi-area demo preference |
| Driver | `driver2@triplink.demo` | `Driver@123` | Meera Shah, SUV |
| Driver | `driver3@triplink.demo` | `Driver@123` | Farhan Ali, sedan, no preferences |
| Driver | `driver4@triplink.demo` | `Driver@123` | Deepa Nair, van |

The seed intentionally gives **Farhan** no preferences, so preference matching never puts an open ride in his *Matching* tab. He still sees every eligible open ride in *All Opportunities*, and the one ride where he holds a seeded **backup** assignment stays visible in *Matching* through the own-assignment rule. The seed also gives agency 2 a **pending** review for Farhan while agency 1 has approved him, to demonstrate per-agency isolation.

The **Bidadi area** pair is the deliberate area-match demo: Arjun's saved `Bidadi Town → Kumbalagodu` (10 km radius) does not share text with the seeded `Bidadi, Wonderla → Ramohalli Gate, Kumbalagudu` ride, but the places are 4.9 km and 3.06 km apart, so the ride matches by GPS area.

The seed also adds **six weeks of back-dated completed rides** for both agencies, with stable weekday patterns. That gives the demand outlook a real sample: Skyline's `Koramangala → Whitefield` morning shuttle averages 2 rides on a Monday, with six comparable Mondays and a high-confidence range. The rows are back-dated so the live demo rides stay at the top of the agency table.

---

## 4. What the app does

### Agency

- Register / sign in.
- Publish a ride requirement: route, date, time, vehicle type, employee count, expected amount, acceptance deadline.
- See all its rides and each ride's primary driver and backups.
- Review drivers: view their shared documents, approve or reject **for this agency only**.
- Complete a trip, record the amount, and mark the payment paid (tracking only, no gateway).
- See a driver's **payment demand** when the driver marks a trip complete, confirm the amount, then settle it.
- Watch the assigned driver move on a live map (Leaflet + OpenStreetMap) with the pickup, destination, and GPS trail.
- See a **verification queue** of drivers who uploaded documents while approval is still pending, and preview those files inline. Each document shows OCR-detected number, expiry, confidence, and a warning when it is expired or expiring soon.
- Forecast demand for a route, weekday, shift, and vehicle from its **own** historical rides. The panel explains the number: a likely range, confidence and reason, a weekday chart, the busiest routes, the comparable days behind the average, what is already scheduled on that date, and how many eligible drivers to keep free. If the AI service is offline, the same baseline runs in Node.
- Message an assigned driver inside the ride. New messages and updates arrive over WebSocket.

### Driver

- Register / sign in, set availability, save a vehicle, upload documents. Each document type has its own upload block, and the driving licence and vehicle registration are shown as compulsory so both can be added in one visit.
- See OCR-detected document number and expiry after upload, correct them if needed, and get an expiry warning before a licence or insurance lapses. A photo taken on a phone is resized automatically, so it uploads and scans without a separate app.
- See three boards:
  - **Matching** — open rides from agencies that approved the driver, matching at least one active preference and the vehicle rule. A preference matches by **place name or GPS distance**, so “Bidadi Town → Kumbalagodu” also finds “Bidadi, Wonderla → Ramohalli Gate, Kumbalagudu”.
  - **All Opportunities** — the same eligibility rules **without** preferences.
  - **Last minute** — urgent rides that lost their primary and all backups, plus unassigned rides with pickup in the next 30 minutes, claimable until pickup.
- Each board shows an unread count when a ride is newly published or becomes urgent, and the count clears when that board is opened. The state is remembered per driver, so a refresh does not mark new work as read.
- Accept (become primary or backup) or pass. Passing has no penalty.
- Cancel an assignment. If the primary cancels, the next backup is asked to reconfirm.
- Share live GPS location for an assigned trip, and see the pickup and destination on the same map.
- Press **Trip completed**, enter the amount, and raise a payment demand for the agency to confirm.
- Track earnings and payment status. Changes made by the agency appear without a reload.
- Message the agency inside the ride, live over WebSocket.
- Install the app to the home screen (PWA) on a phone or desktop.

### Both roles

- Switch between **light and dark themes** from the header or the login screen. Light is the default; an explicit choice is saved on the device.
- Use the same responsive layout on a laptop, tablet, or phone.
- Recover a forgotten password by email or phone: request a 6-digit code, verify it, then choose a new password. Every password box has a show/hide eye button.

---

## 5. Business rules that matter in the viva

| Rule | Where it lives |
|---|---|
| Shift windows: 06–12 morning, 12–17 afternoon, 17–22 evening, 22–06 night | `backend/utils/rules.js` |
| A larger vehicle may serve a smaller requirement | `vehicleCanServe`, `vehicleRankSql` |
| Each agency approves a driver independently | `backend/services/driver.service.js` |
| Re-uploading a document resets **all** agency approvals to pending | `addDocument` |
| Matching ignores preferences in All Opportunities | `ride.service.js` |
| A preference matches by text **or** by haversine distance within `match_radius_km` | `preference-match.service.js` |
| Area matching never ranks drivers or changes allocation | `preference-match.service.js` |
| Conflict window covers primary **and** backup | `allocation.service.js` |
| Reconfirmation deadline = `min(now+30, pickup−15)`, floor `now+5` | `computeReconfirmationDeadline` |
| A last-minute ride expires at pickup | `isPastPickup`, scheduler |
| The last-minute board also shows unassigned rides with pickup within 30 minutes | `cancellation.service.js`, `URGENT_PICKUP_WINDOW_MINUTES` |
| Ride wall-clock times use IST in both Node and the MySQL session | `server.js`, `config/db.js` |
| Password reset codes are hashed, expire in 10 minutes, allow 5 attempts, and work once | `password-reset.service.js` |
| A phone number linked to more than one account must reset by email | `password-reset.service.js` |
| A new account needs a real email domain; provider typos get a correction | `utils/email.js` |
| A mobile number is exactly 10 digits starting 6–9; +91 and a leading 0 are normalised | `utils/phone.js` |
| Paid amount is locked | `payment.service.js` |
| A driver can only raise a demand for their own assigned trip | `requestTripCompletion` |
| GPS is informational; it never changes allocation or payment | `tracking.service.js` |
| WebSocket events are hints only; REST + polling stay authoritative | `realtime/hub.js`, `lib/realtime.jsx` |
| ETA is a transparent speed baseline, not a trained model | `ai-service/app/eta.py` |
| Demand forecast = same-weekday average over a 6-week window, zero-filled | `ai-service/app/forecasting.py` |
| Forecasts never pool another agency's rides, and never allocate drivers | `ai.service.js`, `forecasting.py` |
| Documents are private | `GET /api/drivers/documents/:id/file` |
| OCR is advisory; it extracts fields but never approves or rejects | `ai-service/app/ocr.py`, `driver.service.js` |

---

## 6. Project layout

```
backend/
  config/         database + constants
  controllers/    HTTP request/response only
  services/       business logic and SQL
                  (preference-match.service.js = text-or-GPS preference filter)
  routes/         URL mapping + role gates
  middleware/     JWT authentication and role authorization
  jobs/           node-cron maintenance scheduler
  realtime/       WebSocket hub (JWT-authenticated /ws)
  utils/          pure rules, notifications, audit
  tests/          node:test unit tests
database/
  schema.sql      single source of truth
  migrations/     incremental changes (005 = document OCR, 006 = forgot password)
  seed-demo.sql   demo data
frontend/src/
  lib/api.js      single API client
  lib/auth.jsx    AuthProvider + useAuth
  lib/theme.jsx   light/dark theme, light default, saved preference
  lib/document-file.js  resizes mobile photos / converts HEIC before upload
  lib/realtime.jsx  shared WebSocket provider (auto-reconnect, polling fallback)
  components/     Layout, NotificationBell, ThemeToggle, TripMap, InstallAppButton, small UI pieces
  pages/          agency/*, driver/*, Login, Messages
  public/         manifest.webmanifest, sw.js, generated PWA icons
ai-service/
  app/scoring.py      deterministic, explainable compatibility score
  app/forecasting.py  explainable seasonal baseline (6-week window)
  app/ocr.py          on-device document OCR + field extraction
  app/vision_ocr.swift  macOS Vision helper for images and PDFs
  # backend/services/demand-forecast.service.js mirrors it for offline fallback
docs/
  01-architecture-and-decisions.md
  02-viva-guide.md
```

---

## 7. Security notes

- Passwords are hashed with bcrypt (10 rounds).
- JWT contains `{ id, role, profileId }`; the role is checked on every protected route.
- The JWT is stored in `localStorage`. This is simple and survives refresh, but it is readable by any script on the page (XSS risk). A production system should use an HttpOnly, Secure, SameSite cookie with short-lived access tokens and refresh rotation. This trade-off is intentional for the project.
- Driver documents are never served from a public `/uploads` folder. They are streamed by an authenticated route after an ownership or agency check.
- Google sign-in stays hidden until `VITE_GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_ID` are configured. The deployed frontend origin must also be added under **Authorized JavaScript origins** in the Google Cloud console. Existing accounts are linked by verified email.
- CORS is open in the local demo. Set `CORS_ORIGINS` to a comma-separated allow-list before exposing the backend on the internet.

---

## 8. Tests

```bash
cd backend && npm test
cd ai-service && python -m unittest discover -s tests
```

Backend tests cover shift boundaries, vehicle rank, time helpers, the reconfirmation formula, last-minute expiry, the 30-minute urgent-pickup window, the haversine distance used by tracking/ETA/area matching, the text-or-area preference evaluator, the explainable demand-forecast fallback (zero-filled weekdays, route fallback, fleet shortfall, empty history), and realtime hub safety. AI tests cover text and GPS compatibility scoring, the same demand-forecast rules, the advisory trip-time estimate, and document OCR field parsing (licence, RC, insurance, PAN/Aadhaar, expiry formats, and expiry warnings).

The service worker and WebSocket are deliberately **not** unit-tested; they are thin layers over REST, and the app still works with polling when the socket is unavailable. Smoke-test them in the browser as described in `docs/02-viva-guide.md`.

For a manual demo script and likely viva questions, read `docs/02-viva-guide.md`.
