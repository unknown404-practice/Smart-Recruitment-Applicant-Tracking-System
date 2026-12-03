# Production Deployment Guide (Vercel Frontend + Render Backend)

This guide covers deploying the **Smart Recruitment & Applicant Tracking System (ATS)** with:

- **Frontend (React 18 + Vite + TypeScript)** on **Vercel**
- **Backend (Express + TypeScript)** and **PostgreSQL 15** on **Render**

---

## 1. Deploy Backend & PostgreSQL on Render

### Option A — One-Click Blueprint (`render.yaml`) (Recommended)

1. Push this repository to GitHub/GitLab.
2. In the [Render Dashboard](https://dashboard.render.com/), click **New +** -> **Blueprint**.
3. Connect your repository. Render detects [`render.yaml`](render.yaml) at the repository root and provisions:
   - **`smart-ats-db`**: Managed PostgreSQL 15 database.
   - **`smart-ats-backend`**: Node.js web service (`rootDir: backend`) with:
     - **Build command**: `npm ci --include=dev && npm run build`
     - **Start command**: `npm run start:prod` (runs [`backend/scripts/render-entrypoint.js`](backend/scripts/render-entrypoint.js) to wait for PostgreSQL, acquire an advisory lock, apply `database/migrations/001`..`015`, seed demo accounts if `SEED_DEMO_USERS=true`, and start `dist/server.js`)
     - **Health check path**: `/api/health`
     - **Persistent disk**: 1 GB mounted at `/var/data/uploads` (`UPLOAD_DIR=/var/data/uploads`) for private PDF/DOCX resume storage.
     - **Auto-generated secrets**: `JWT_SECRET` and `JWT_REFRESH_SECRET`.
4. When prompted for `FRONTEND_URL`, enter a temporary placeholder (e.g. `https://smart-ats.vercel.app`) and update it after Vercel gives you your live frontend URL.

> **Free-Tier Note:** Persistent disks on Render require the `starter` plan or higher. For a `$0/mo` hobby/demo deployment on the `free` plan, change `plan: free` in `render.yaml`, remove the `disk:` block, and set `UPLOAD_DIR=/tmp/uploads` (uploads will be ephemeral across restarts).

### Option B — Manual Render Web Service Setup

1. Create a **PostgreSQL 15** instance on Render and copy its **Internal Database URL** (or External Database URL).
2. Create a **Web Service** pointing to this repository:
   - **Root Directory**: `backend`
   - **Runtime**: `Node`
   - **Build Command**: `npm ci --include=dev && npm run build`
   - **Start Command**: `npm run start:prod`
   - **Health Check Path**: `/api/health`
3. Add Environment Variables:
   - `NODE_ENV=production`
   - `DATABASE_URL=<your-render-postgres-connection-string>`
   - `DB_SSL=true`
   - `JWT_SECRET=<random-32+-char-string>`
   - `JWT_REFRESH_SECRET=<distinct-random-32+-char-string>`
   - `FRONTEND_URL=https://your-app.vercel.app` (comma-separated for multiple origins; supports wildcard patterns like `https://your-app-*.vercel.app` for Vercel preview deployments)
   - `UPLOAD_DIR=/var/data/uploads` (attach a Render Persistent Disk at `/var/data/uploads`, or use `/tmp/uploads` on Free plan)
   - `MAX_UPLOAD_BYTES=5242880`
   - `ALLOW_PUBLIC_ADMIN_REGISTRATION=true` (set to `false` to restrict admin self-registration)
   - `SEED_DEMO_USERS=true` (set to `false` after initial setup if you do not want demo accounts)
   - `EMAIL_MODE=SIMULATED` (or `LIVE_SMTP` with `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`)

---

## 2. Deploy Frontend on Vercel

1. In the [Vercel Dashboard](https://vercel.com/new), click **Add New... -> Project** and import your repository.
2. Configure the project:
   - **Framework Preset**: `Vite`
   - **Root Directory**: `frontend` (recommended; uses [`frontend/vercel.json`](frontend/vercel.json). If left as `.`, root [`vercel.json`](vercel.json) is used automatically).
3. Add Environment Variable:
   - `VITE_API_URL=https://<your-render-backend>.onrender.com/api`
4. Click **Deploy**.

### SPA Routing & Caching

Both [`frontend/vercel.json`](frontend/vercel.json) and [`vercel.json`](vercel.json) configure:
- SPA rewrites (`/(.*) -> /index.html`) so deep links (`/login`, `/jobs/:id`, `/hr/pipeline`, `/admin`) work on hard refresh.
- Immutable 1-year caching for hashed `/assets/*` bundles and `no-cache, no-store, must-revalidate` for `/index.html`.
- Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`).
- Split vendor chunks (`react-vendor`, `ui-vendor`, `http-vendor`) in [`frontend/vite.config.ts`](frontend/vite.config.ts) for fast initial load.

### Optional: Same-Origin `/api/*` Proxy on Vercel

If you prefer proxying API requests through Vercel instead of calling Render directly via CORS, add a rewrite before the catch-all in `frontend/vercel.json`:

```json
{ "source": "/api/:path*", "destination": "https://<your-render-backend>.onrender.com/api/:path*" }
```

and set `VITE_API_URL=/api` (or leave `VITE_API_URL` unset in production, as [`frontend/src/config/api.ts`](frontend/src/config/api.ts) defaults to `/api` in production).

---

## 3. Connect & Verify Production Deployment

1. Copy your deployed Vercel URL (e.g. `https://smart-ats.vercel.app`) and set it as `FRONTEND_URL` in Render's **Environment** tab (Render will redeploy automatically).
2. Verify backend health:
   ```bash
   curl https://<your-render-backend>.onrender.com/api/health
   ```
   Expected response (`200 OK`):
   ```json
   { "success": true, "message": "Smart ATS Backend is running", "status": "healthy" }
   ```
3. Open your Vercel URL, navigate to `/login`, and test signing in with a demo account (`admin@ats.local` / `AdminPassword123!`) or registering a new account on `/register`.
4. Verify SPA refresh on a nested route (e.g., refresh `/hr/pipeline` or `/jobs`).
