# Deploying TripLink

TripLink has four parts. They do **not** all belong on the same host.

| Part | Folder | What it needs | Recommended host |
|---|---|---|---|
| React frontend | `frontend/` | Static files, HTTPS | **Vercel or Netlify** |
| Express API | `backend/` | Long-running Node process, WebSocket, cron scheduler | **Railway** |
| MySQL database | `database/` | MySQL 8, foreign keys | **Railway MySQL** |
| AI service | `ai-service/` | Long-running Python/FastAPI process | **Railway** |

The backend cannot run on Vercel or Netlify as-is: both serve static files and short-lived functions, not a permanent Express server, WebSocket hub, or `node-cron` scheduler.

---

## 1. Recommended hosting

### Best overall for this project: Vercel or Netlify + Railway

- **Vercel or Netlify** hosts the Vite frontend. Both are free for a college project and handle HTTPS, previews, and the SPA rewrite. Pick whichever you prefer.
- **Railway** hosts the backend, MySQL, and AI service in one project. It keeps long-running processes alive, supports WebSockets, and gives you logs and environment variables in one place.
- Approximate cost: **frontend free**, **Railway Hobby $5/month** (includes usage credit).

This is the simplest combination that keeps the scheduler and live updates working during a demo.

### Other options

| Option | Good for | Watch out for |
|---|---|---|
| **Render** | Simple Node/Python hosting, free tier | Free web services sleep after 15 minutes. The scheduler stops and the first request is slow. Paid services start at about $7/month each. Render does not offer managed MySQL; use Aiven. |
| **Fly.io** | Docker deployments, more control, pay-as-you-go | More setup. MySQL must be external or self-managed. |
| **Koyeb** | Long-running services | MySQL is external. |
| **DigitalOcean / Hetzner VPS** | Cheapest long-term, full control | You manage Nginx/Caddy, TLS, MySQL backups, and process supervision. Most work. |
| **Aiven MySQL** | Managed MySQL free plan | Extra platform to configure. Use `DB_SSL=true`. |
| **PlanetScale** | Serverless MySQL | **Avoid:** it does not support foreign keys, which this schema depends on. |
| **Supabase / Neon** | Managed Postgres | Not compatible; this project uses MySQL-specific SQL. |
| **MongoDB Atlas** | Document database | Not compatible. |

---

## 2. Before you start

1. Push the latest code to GitHub:

   ```bash
   cd /Users/macbookair/Documents/triplink
   git status
   git add .
   git commit -m "Prepare deployment"
   git push origin main
   ```

2. Create free accounts at [vercel.com](https://vercel.com) and [railway.com](https://railway.com).
3. Keep these values ready:
   - Google OAuth **Web client ID** (optional, for Google sign-in).
   - A long random `JWT_SECRET`.
   - A long random `AI_SERVICE_API_KEY`.

Generate secrets:

```bash
openssl rand -hex 32
```

Use a different value for each secret.

---

## 3. Create the MySQL database on Railway

1. In Railway, click **New Project → Deploy from GitHub repo** and select your TripLink repository.
2. In the project canvas, click **+ New → Database → MySQL**.
3. Open the MySQL service and copy:
   - `MYSQLHOST`
   - `MYSQLPORT`
   - `MYSQLUSER`
   - `MYSQLPASSWORD`
4. Open **Settings → Networking** on the MySQL service and enable **Public Networking** (TCP Proxy). Railway gives you a public host and port for seeding from your laptop.
5. Load the schema and demo data from your machine:

   ```bash
   cd /Users/macbookair/Documents/triplink

   DB_HOST=<public-host> \
   DB_PORT=<public-port> \
   DB_USER=root \
   DB_PASSWORD=<password> \
   node database/run-sql.js database/schema.sql

   DB_HOST=<public-host> \
   DB_PORT=<public-port> \
   DB_USER=root \
   DB_PASSWORD=<password> \
   node database/run-sql.js database/seed-demo.sql
   ```

   `schema.sql` creates a database named `triplink` and selects it. The backend will use `DB_NAME=triplink`.

6. If your MySQL user cannot create databases, create a copy of `schema.sql` without the `CREATE DATABASE` and `USE triplink` lines, run it against the database Railway created (usually `railway`), and set `DB_NAME` to that database name.

The demo seed deletes only accounts ending in `@triplink.demo`. Do not run it on a database that contains real users.

---

## 4. Deploy the backend on Railway

1. In the same Railway project, click **+ New → GitHub Repo** and choose the same repository.
2. Open the service → **Settings → Source** and set **Root Directory** to `backend`.
3. Railway reads `backend/railway.json`; the start command is `npm start`.
4. Add these variables under **Variables**:

   ```env
   NODE_ENV=production
   DB_HOST=${{MySQL.MYSQLHOST}}
   DB_PORT=${{MySQL.MYSQLPORT}}
   DB_USER=${{MySQL.MYSQLUSER}}
   DB_PASSWORD=${{MySQL.MYSQLPASSWORD}}
   DB_NAME=triplink
   JWT_SECRET=<long-random-value>
   JWT_EXPIRES_IN=7d
   CORS_ORIGINS=https://your-frontend.vercel.app
   AI_SERVICE_URL=https://your-ai-service.up.railway.app
   AI_SERVICE_API_KEY=<same-value-as-the-ai-service>
   GOOGLE_CLIENT_ID=<your-google-web-client-id>
   DISABLE_SCHEDULER=false
   TZ=Asia/Kolkata
   DB_TIME_ZONE=+05:30
   # Forgot password: configure SMTP and/or Twilio for real delivery.
   # Without either, the reset page shows a demo code. Set this to false
   # in production to disable the demo fallback.
   SMTP_HOST=
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=
   SMTP_PASS=
   SMTP_FROM=
   TWILIO_ACCOUNT_SID=
   TWILIO_AUTH_TOKEN=
   TWILIO_FROM_NUMBER=
   PASSWORD_RESET_DEMO=
   ```

   `PORT` is provided by Railway. Do not set it manually. Ride times are stored as IST wall-clock values; `TZ` keeps Node in the same zone and `DB_TIME_ZONE` sets the MySQL session zone, so pickup and deadline comparisons use the same clock.

5. Open **Settings → Networking → Generate Domain**. You will get a URL such as:

   ```text
   https://triplink-api.up.railway.app
   ```

6. Test it:

   ```bash
   curl https://triplink-api.up.railway.app/api/health
   ```

   Expected:

   ```json
   {"status":"ok","message":"TripLink: An Intelligent AI Platform for Travel Agencies"}
   ```

7. If the backend cannot reach MySQL, confirm you are using the MySQL **private** host and port from the Railway variables, not the public TCP proxy.

---

## 5. Deploy the AI service on Railway

The app works without the AI service, but compatibility scores, demand forecasts, and OCR are better with it.

1. Click **+ New → GitHub Repo** again and select the same repository.
2. Set **Root Directory** to `ai-service`.
3. Railway reads `ai-service/railway.json` and starts:

   ```text
   uvicorn app.main:app --host 0.0.0.0 --port $PORT
   ```

4. Add the shared key:

   ```env
   AI_SERVICE_API_KEY=<same-value-as-the-backend>
   ```

5. Generate a public domain, for example:

   ```text
   https://triplink-ai.up.railway.app
   ```

6. Test it:

   ```bash
   curl https://triplink-ai.up.railway.app/health
   ```

   Expected:

   ```json
   {"status":"ok","service":"triplink-ai"}
   ```

7. Set `AI_SERVICE_URL` on the backend to this URL and redeploy the backend.

**OCR on Linux:** the macOS Vision engine is unavailable in the cloud. `railpack.json` installs Tesseract (`nixpacks.toml` covers older Nixpacks builds) so image OCR still works. PDF OCR is only supported by the macOS engine; on Railway, a PDF upload returns an advisory `unavailable` result and the driver can enter the fields manually. Nothing is blocked.

---

## 6. Deploy the frontend on Vercel or Netlify

Both hosts serve the same `frontend/` build. Pick one; you do not need both.

Use these environment variables on whichever host you choose:

```env
VITE_API_URL=https://triplink-api.up.railway.app
VITE_WS_URL=wss://triplink-api.up.railway.app/ws
VITE_GOOGLE_CLIENT_ID=<your-google-web-client-id>
```

`VITE_*` values are compiled into the build. Changing one requires a redeploy.

### Option A — Vercel

1. In Vercel, click **Add New → Project** and import the GitHub repository.
2. Set **Root Directory** to `frontend`.
3. Keep the **Vite** preset:
   - Build command: `npm run build`
   - Output directory: `dist`
   - Install command: `npm ci`
4. Add the environment variables above for **Production**.
5. Click **Deploy**. You will get a URL such as `https://triplink.vercel.app`.
6. Go back to the Railway backend and set:

   ```env
   CORS_ORIGINS=https://triplink.vercel.app
   ```

   Use the exact origin: `https://`, no trailing slash.

7. Redeploy the backend.

`frontend/vercel.json` and the root `vercel.json` add the SPA rewrite, so refreshing `/agency` or `/driver` returns `index.html` instead of a 404.

### Option B — Netlify

1. In Netlify, click **Add new site → Import an existing project**, then choose GitHub and the repository.
2. Leave the **Base directory** field empty. The root `netlify.toml` sets:
   - Base directory: `frontend`
   - Build command: `npm run build`
   - Publish directory: `dist`
   - Node version: `22`
   - SPA redirect: `/*` → `/index.html` (status 200)
3. Add the environment variables above under **Site configuration → Environment variables**.
4. Click **Deploy**. You will get a URL such as `https://triplink.netlify.app`.
5. Go back to the Railway backend and set:

   ```env
   CORS_ORIGINS=https://triplink.netlify.app
   ```

6. Redeploy the backend.

If Netlify ignores the config file and asks for build settings, enter them manually: Base `frontend`, Build `npm run build`, Publish `dist`. Do not set the base directory in both the UI and `netlify.toml`, or Netlify will look in `frontend/frontend`.

---

## 7. Google sign-in

1. In Google Cloud Console → **APIs & Services → Credentials**, open the OAuth **Web application** client.
2. Under **Authorized JavaScript origins**, add:

   ```text
   http://localhost:5173
   https://triplinktl.netlify.app
   https://your-frontend.example.com
   ```

   Use your Netlify or Vercel URL here. The deployed TripLink site uses
   `https://triplinktl.netlify.app`. Add each origin separately; Google does
   not accept wildcards or paths.

3. Keep the same client ID in:
   - Railway backend: `GOOGLE_CLIENT_ID`
   - Frontend host: `VITE_GOOGLE_CLIENT_ID`
4. Publish the OAuth consent screen, or add the accounts as **test users** while it is in Testing.
5. Use HTTPS. Google sign-in does not work on plain HTTP except localhost.

No redirect URI is needed for the current button; it returns an ID token to the page and the backend verifies it.

A first-time Google user is created automatically. On the **Create account** tab, the selected agency/driver fields are sent with the verified Google ID token, so no TripLink password is needed. Choosing Google on the sign-in tab for a new email switches to the registration form and prefills the verified name and email.

---

## 8. Forgot password

The login page links to **Forgot password?**. The flow is:

1. Enter the account email or the phone number on the agency/driver profile.
2. Receive a 6-digit code.
3. Enter the code, then choose a new password.

Codes are stored as bcrypt hashes, expire after 10 minutes, allow five attempts, and are consumed after the password changes.

### Delivery options

- **Email:** set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`.
- **SMS:** set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER`.
- **Demo:** if neither is configured, the backend returns the code and the reset page shows it in a labelled “Demo delivery” box. This keeps the college demo working without third-party accounts.

For a real deployment, configure at least one delivery channel and set `PASSWORD_RESET_DEMO=false` so the code is never returned to the browser.

A phone number that belongs to more than one account is rejected; the person must use the account email instead.

---

## 9. Verify the deployment

Run through this list before a demo:

- [ ] `GET https://<backend>/api/health` returns `status: ok`.
- [ ] `GET https://<ai-service>/health` returns `status: ok`.
- [ ] The frontend loads at the Netlify or Vercel URL.
- [ ] `agency1@triplink.demo` / `Agency@123` can sign in.
- [ ] `driver1@triplink.demo` / `Driver@123` can sign in.
- [ ] The header badge shows **Live** (WebSocket connected) or **Polling** (fallback).
- [ ] The agency can publish a ride.
- [ ] A driver can accept it.
- [ ] The driver can share live location and the agency sees the map.
- [ ] Messages arrive without a refresh.
- [ ] The demand forecast returns a result.
- [ ] An image document upload returns OCR fields (Tesseract on Railway).
- [ ] Forgot password shows a code for a demo account, accepts it, and the new password works.
- [ ] The eye button reveals and hides every password field.
- [ ] Registering with `sha1@gmailcom.com` is rejected and suggests `sha1@gmail.com`.
- [ ] Registering with an 11+ digit phone number is rejected with a 10-digit message.
- [ ] Refreshing `/agency` does not return a 404.

---

## 10. Troubleshooting

### Vercel or Netlify shows `404 NOT_FOUND`

- **Vercel:** Root Directory must be `frontend`, or remain `./` with the root `vercel.json`.
- **Netlify:** leave the Base directory empty so `netlify.toml` can set it to `frontend`, or set the base to `frontend` and enter the build settings manually. Do not set the base in both places.
- The build must finish successfully and produce `dist/index.html`.
- The domain must point at the latest **Production** deployment, not an old preview.
- If Vercel Deployment Protection is on, disable Vercel Authentication for the production domain or use the deployment's share link.

### The app loads but every API call fails

- `VITE_API_URL` is missing or wrong.
- The backend is asleep or crashed.
- `CORS_ORIGINS` does not exactly match the frontend origin.

### Header says `Polling` instead of `Live`

- `VITE_WS_URL` is missing or uses `ws://` instead of `wss://`.
- The backend service is not running or the domain is wrong.
- Some corporate networks block WebSockets; polling still works.

### Database connection errors

- Inside Railway, use the private MySQL host and port.
- From your laptop, use the public TCP proxy.
- For Aiven or another managed MySQL, set `DB_SSL=true`.

### Free-tier sleeps

Render free services sleep after about 15 minutes. The scheduler stops while asleep. If you use Render, open the backend and AI URLs a minute before the demo to wake them, or use Railway.

### The scheduler does not run

- `DISABLE_SCHEDULER` must not be `true`.
- The service must stay running; sleeping free tiers pause it.
- Check the Railway logs for `[scheduler] started`.

---

## 11. Security checklist for a public demo

- Change `JWT_SECRET` from the example value.
- Use a strong `AI_SERVICE_API_KEY` and keep it only on the backend and AI service.
- Set `CORS_ORIGINS` to your real frontend origin; do not leave it open.
- Keep `backend/.env`, `.env.local`, and database passwords out of Git.
- The demo accounts and passwords are public in the README; change them or remove the seed data before using real information.
- Driver documents are streamed through an authenticated endpoint, not served from a public folder.
- The app stores JWTs in `localStorage`; this is a documented college-project trade-off. A production system should use HttpOnly cookies with refresh rotation.
- Set `PASSWORD_RESET_DEMO=false` and configure SMTP or Twilio before using real accounts, so reset codes are not returned to the browser.
