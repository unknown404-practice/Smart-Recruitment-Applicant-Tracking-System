<div align="center">
  <img src="docs/images/smart-employee-logo.jpg" alt="Smart Employee Application" width="320" />

  <h1>Smart Employee Application — Enterprise Recruitment &amp; Applicant Tracking System</h1>

  <p>
    <strong>An end-to-end, containerized HR Tech &amp; Applicant Tracking platform unifying Candidate Self-Service, HR Pipeline Operations, and Admin Governance with native HS256 JWT authentication and PostgreSQL row-level concurrency locking.</strong>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Node.js-20.18_LTS-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 20" />
    <img src="https://img.shields.io/badge/TypeScript-5.4-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript 5.4" />
    <img src="https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React 18" />
    <img src="https://img.shields.io/badge/PostgreSQL-15.10-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL 15" />
    <img src="https://img.shields.io/badge/Docker-Compose_Ready-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker Ready" />
    <img src="https://img.shields.io/badge/Auth-HS256_JWT_+_scrypt-6366F1?style=for-the-badge&logo=jsonwebtokens&logoColor=white" alt="JWT Auth" />
    <img src="https://img.shields.io/badge/License-MIT-F59E0B?style=for-the-badge" alt="MIT License" />
  </p>
</div>

---

## Live Cloud Deployment

| Service | Platform | Live Endpoint | Status |
| :--- | :--- | :--- | :--- |
| **Frontend Application (React + Vite)** | Vercel | [https://smart-recruitment-applicant-trackin.vercel.app](https://smart-recruitment-applicant-trackin.vercel.app) | Live |
| **Backend REST API (Express + TypeScript)** | Render | [https://smart-recruitment-applicant-tracking.onrender.com](https://smart-recruitment-applicant-tracking.onrender.com) | Live |
| **API Health & DB Probe** | Render + Neon | [https://smart-recruitment-applicant-tracking.onrender.com/api/health](https://smart-recruitment-applicant-tracking.onrender.com/api/health) | Healthy |
| **Managed Database (PostgreSQL 15)** | Neon | Serverless Cloud PostgreSQL (`AWS US East 2`) | Connected |

> **Note:** The backend runs on Render's free tier; the very first request after 15 minutes of inactivity may take ~20–30 seconds while the instance wakes up.

---

## Table of Contents

1. [Overview](#1-overview)
2. [Platform Consoles](#2-platform-consoles)
3. [System Architecture & Diagrams](#3-system-architecture--diagrams)
4. [Key Enterprise Capabilities](#4-key-enterprise-capabilities)
5. [Repository Structure](#5-repository-structure)
6. [Requirements](#6-requirements)
7. [Single Master Commands (One-Step Launch)](#7-single-master-commands-one-step-launch)
8. [Complete Installation & Manual Setup](#8-complete-installation--manual-setup)
9. [Default Credentials & Role Access](#9-default-credentials--role-access)
10. [Verification & Test Suite](#10-verification--test-suite)
11. [Production Deployment (Vercel + Render)](#production-deployment-vercel--render)

---

## 1. Overview

**Smart Employee** is a full-stack Recruitment & Applicant Tracking System (ATS) engineered for multi-tenant corporate hiring. Every person can register or sign in seamlessly as a **Candidate**, **HR / Recruiter**, or **Admin** using native **HS256 JWT + `scrypt`** authentication—with zero third-party auth vendor lock-in.

The platform synchronizes three dedicated workspaces in real time against a single PostgreSQL source of truth:

* **Candidate Portal:** Self-service profile management, validated PDF/DOCX resume uploads (5 MB quota, magic-byte inspection, SHA-256 checksums), one-click job applications, live interview tracking, and digital offer acceptance with automated onboarding checklists.
* **HR Console:** Job requisition publishing, interactive 6-stage Kanban pipeline with `SELECT ... FOR UPDATE` row-level locking, multi-filter candidate search, conflict-aware interview scheduling, structured evaluator scorecards, HTML offer generation, and funnel analytics.
* **Admin Console:** Organization and multi-tenant workspace governance, RBAC role management with instant `token_version` session revocation, user activation/deactivation, notification telemetry, and an immutable unified system activity feed.

---

## 2. Platform Consoles

### Admin Console
Centralized RBAC governance, user lifecycle management, workspace configuration, and live multi-tenant activity telemetry.

<p align="center">
  <img src="docs/images/admin-console.jpg" alt="Admin Console" width="100%" />
</p>

### HR Console
Interactive 6-stage Kanban recruitment board with real-time search, candidate dossiers, atomic stage transitions, and interview/offer workflows.

<p align="center">
  <img src="docs/images/hr-console.jpg" alt="HR Console" width="100%" />
</p>

### Candidate Portal
Unified applicant hub for verified resume management, application stage tracking, interview schedules, and digital offer responses.

<p align="center">
  <img src="docs/images/candidate-portal.png" alt="Candidate Portal" width="100%" />
</p>

---

## 3. System Architecture & Diagrams

### Container & Request Architecture

```mermaid
flowchart LR
    Browser["User Browser<br/>(Admin / HR / Candidate)"] -->|"HTTP :5173"| Nginx["Frontend Container<br/>Nginx 1.27 + React 18 SPA"]
    Nginx -->|"Static Assets / SPA Routes"| Browser
    Nginx -->|"Reverse Proxy /api/*"| Backend["Backend Container<br/>Express + TypeScript :5000"]
    Backend -->|"HS256 JWT + scrypt Auth<br/>RBAC & Zod Validation"| Backend
    Backend -->|"SQL Pool & Row Locks<br/>SELECT ... FOR UPDATE"| Postgres[("PostgreSQL 15.10<br/>smart_ats_db :5432")]
    Backend -->|"Private Magic-Byte Verified<br/>PDF / DOCX Streams"| Uploads[("Docker Volume<br/>uploads_data")]
```

### Atomic 6-Stage Hiring State Machine

```mermaid
stateDiagram-v2
    [*] --> APPLIED : Candidate Submits Application
    APPLIED --> SCREENING : HR Review (Row-Locked)
    SCREENING --> INTERVIEW : Schedule Panel / Technical Loop
    INTERVIEW --> SELECTED : Scorecard Evaluation Passed
    SELECTED --> OFFERED : Issue Cryptographic Offer Snapshot
    OFFERED --> HIRED : Candidate Accepts Offer + Auto-Spawn Onboarding

    APPLIED --> REJECTED : HR Rejects (Reason Required)
    SCREENING --> REJECTED : HR Rejects (Reason Required)
    INTERVIEW --> REJECTED : HR Rejects (Reason Required)
    SELECTED --> REJECTED : HR Rejects (Reason Required)
    OFFERED --> REJECTED : Candidate Declines / Offer Withdrawn
    HIRED --> [*]
    REJECTED --> [*]
```

### Native JWT Authentication & Silent Refresh Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as Candidate / HR / Admin
    participant SPA as React Frontend (Axios)
    participant API as Express Backend (/api/auth)
    participant DB as PostgreSQL (users)

    User->>SPA: Register or Sign In (email, password, role)
    SPA->>API: POST /api/auth/login or /register
    API->>DB: Verify scrypt hash & is_active (SEC-03)
    DB-->>API: User Record + token_version + company_id
    API-->>SPA: accessToken (HS256, 1h) + refreshToken (7d)
    SPA->>API: Protected API Call (Authorization: Bearer <accessToken>)
    alt Access Token Expired (401)
        SPA->>API: POST /api/auth/refresh { refreshToken }
        API->>DB: Validate token_version & is_active
        DB-->>API: Active User
        API-->>SPA: Fresh accessToken + refreshToken
        SPA->>API: Replay Original Request Seamlessly
    end
```

---

## 4. Key Enterprise Capabilities

| Domain | Implementation Highlights |
| :--- | :--- |
| **Authentication & RBAC** | Zero-dependency HS256 JWT (`access` + `refresh` token type separation), `crypto.scrypt` salted password hashing with `timingSafeEqual`, database `token_version` revocation, and 3-tier role hierarchy (`ADMIN` &gt; `HR` &gt; `CANDIDATE`). |
| **Pipeline Engine** | PostgreSQL row-level locking (`SELECT ... FOR UPDATE`) across 6 controlled stages with mandatory justification audit logs preventing concurrent race conditions. |
| **Resume Security** | Direct filesystem storage outside web root, UUID filename obfuscation, PDF/DOCX magic-byte & ZIP-bomb validation, SHA-256 integrity hashing, and strict IDOR-protected download streams. |
| **Interview Operations** | Multi-interviewer scheduling, automated time-slot conflict detection, reschedule audit history, and structured rubric scorecards. |
| **Offer & Onboarding** | Parameterized HTML offer templates, immutable SHA-256 offer snapshots, atomic candidate acceptance, and automatic onboarding task generation. |
| **Analytics & Telemetry** | Zero-division funnel conversion queries, time-to-hire metrics, and a real-time unified corporate activity feed. |

---

## 5. Repository Structure

```text
Smart-Recruitment-Applicant-Tracking-System/
├── backend/
│   ├── src/
│   │   ├── config/              # PostgreSQL pool, storage limits, email & offer templates
│   │   ├── controllers/         # Auth, Admin, Jobs, Candidates, Applications, Interviews, Offers, Analytics
│   │   ├── middleware/          # JWT auth, RBAC guards, Zod validator, rate limiter, cache & error handlers
│   │   ├── routes/              # REST endpoints + 22+ Jest/Supertest integration & security suites
│   │   ├── services/            # jwtService, passwordService, stageMachine, resumeStorage, analytics, claimsSync
│   │   ├── app.ts               # Express app, Helmet, multi-origin CORS, rate limits
│   │   └── server.ts            # HTTP server entrypoint & graceful shutdown
│   ├── Dockerfile               # Multi-stage Node 20.18.1 Alpine production image
│   ├── docker-entrypoint.js     # DB readiness wait, auto-migrations & idempotent demo user seeding
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── assets/              # Brand logos and icons
│   │   ├── components/          # UI primitives, layout, pipeline Kanban, interview/offer modals, analytics charts
│   │   ├── constants/           # Route constants
│   │   ├── context/             # AuthContext (JWT hydration) & ToastContext
│   │   ├── hooks/               # Data hooks (useJobs, usePipeline, useInterviews, useOffers, useAdminUsers, etc.)
│   │   ├── pages/               # Home, Jobs, Login, Register, Candidate Portal, HR Workspace, Admin Console
│   │   └── services/            # apiClient (silent refresh interceptor), authService, onboardingService
│   ├── Dockerfile               # Multi-stage Node 20.18.1 -> Nginx 1.27.3 Alpine image
│   ├── nginx.conf               # SPA routing + /api/ reverse proxy to backend:5000
│   └── package.json
├── database/
│   ├── migrations/              # Ordered SQL DDL migrations (001 through 015_jwt_authentication.sql)
│   └── seed/                    # TypeScript seed script (seed.ts) for company, jobs, & demo accounts
├── docs/
│   └── images/                  # README showcase assets (logo, admin, hr, candidate consoles)
├── scripts/                     # Migration runner, secret scanner (scan-secrets.ts), branch automation
├── docker-compose.yml           # Full 3-container orchestration (postgres, backend, frontend)
└── README.md
```

---

## 6. Requirements

### For Containerized Launch (Recommended)
* **Docker Desktop** (Windows / macOS) or **Docker Engine + Docker Compose v2** (Linux)
* Free local ports: `5173` (Frontend), `5000` (Backend API), `5432` (PostgreSQL)

### For Local Development (Without Backend/Frontend Containers)
* **Node.js** `20.x` (LTS) and **npm** `10.x`
* **Docker** (for PostgreSQL 15) or a local **PostgreSQL 14+** instance

---

## 7. Single Master Commands (One-Step Launch)

### Option A — Launch Everything Strictly in Docker (Recommended)
Builds and starts **PostgreSQL**, **Backend API**, and **Nginx Frontend** together with automatic database migrations and demo seeding:

```bash
docker compose up -d --build
```

Open **`http://localhost:5173`** in your browser.

---

### Option B — Single-Terminal Hybrid Launch on Localhost (Docker DB + Local Backend + Local Frontend)

Choose the single command matching your terminal:

* **Windows Command Prompt (`cmd.exe`):**

```bat
docker compose stop backend frontend && docker compose up -d postgres && start "ATS Backend" cmd /k "npm --prefix backend run dev" && npm --prefix frontend run dev
```

* **Windows PowerShell:**

```powershell
docker compose stop backend frontend; docker compose up -d postgres; Start-Process powershell -ArgumentList '-NoExit', '-Command', 'npm --prefix backend run dev'; npm --prefix frontend run dev
```

* **macOS / Linux (`bash` / `zsh`):**

```bash
docker compose stop backend frontend && docker compose up -d postgres && (npm --prefix backend run dev &) && npm --prefix frontend run dev
```

| Service | Localhost URL |
| :--- | :--- |
| **Frontend Application** | `http://localhost:5173` |
| **Backend REST API & Health** | `http://localhost:5000/api/health` |
| **PostgreSQL Database** | `localhost:5432` |

---

## 8. Complete Installation & Manual Setup

If you want to configure and run each tier manually from scratch:

### 1. Clone the Repository

```bash
git clone https://github.com/unknown404-practice/Smart-Recruitment-Applicant-Tracking-System.git
cd Smart-Recruitment-Applicant-Tracking-System
```

### 2. Configure Environment Variables

Copy the example environment files for root, backend, and frontend:

```bash
cp .env.example .env
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

> **Note:** In `backend/.env`, set strong random values for `JWT_SECRET` and `JWT_REFRESH_SECRET` in production. Keep `ALLOW_PUBLIC_ADMIN_REGISTRATION=false` in production (public `/register` creates `CANDIDATE` accounts; staff accounts are provisioned via `/admin` invitations). Set `ALLOW_PUBLIC_ADMIN_REGISTRATION=true` only for local demos.

### 3. Install Dependencies

```bash
npm --prefix backend ci
npm --prefix frontend ci
```

### 4. Start PostgreSQL, Apply Migrations & Seed Demo Data

```bash
docker compose up -d postgres
node ./backend/node_modules/ts-node/dist/bin.js --project backend/tsconfig.json scripts/migrate.ts
npm --prefix backend run seed
```

### 5. Start Backend & Frontend

```bash
npm --prefix backend run dev
npm --prefix frontend run dev
```

---

## Production Deployment (Vercel + Render)

Ready-to-use deployment manifests are included for splitting the stack across **Vercel** (Frontend SPA) and **Render** (Express Backend + PostgreSQL 15):

* **Render Blueprint:** [`render.yaml`](render.yaml) provisions PostgreSQL 15, the Node backend (`npm run start:prod` with automatic advisory-locked migrations, demo user seeding, SSL, and `/api/health` checks), and persistent disk storage.
* **Vercel Config:** [`frontend/vercel.json`](frontend/vercel.json) (when Root Directory is `frontend`) and [`vercel.json`](vercel.json) (when deploying from repository root) configure Vite builds, SPA routing rewrites, immutable asset caching, and security headers.

See [DEPLOYMENT.md](DEPLOYMENT.md) for step-by-step setup and environment variable details.

---

## 9. Default Credentials & Role Access

Any user can register with any email address on `/register` and choose **Candidate**, **HR / Recruiter**, or **Admin**, or use the seeded accounts below (also available via the **Demo Quick** buttons on `/login`):

| Role | Email | Password | Primary Workspace |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@ats.local` | `AdminPassword123!` | `/admin` (RBAC, Users, Company, Activity Feed) |
| **HR / Recruiter** | `hr@ats.local` | `HrPassword123!` | `/hr/pipeline` (Jobs, Kanban, Interviews, Offers, Analytics) |
| **Candidate** | `candidate@ats.local` | `CandidatePassword123!` | `/candidate` (Resume, Applications, Interviews, Offers) |

---

## 10. Verification & Test Suite

Run the full automated verification suite locally:

```bash
# Zero-warning ESLint & strict TypeScript checks
npm --prefix backend run lint
npm --prefix backend run build
npm --prefix frontend run lint
npm --prefix frontend run build

# Backend Jest + Supertest unit suite (49 suites, 555 tests) & real PostgreSQL integration suite
npm --prefix backend test
npm --prefix backend run test:integration

# Unmocked Playwright E2E suite
npm run test:e2e -- --project=chromium

# Automated repository secret & credential scan
node ./backend/node_modules/ts-node/dist/bin.js --project backend/tsconfig.json scripts/scan-secrets.ts

# Check Docker container health status
docker compose ps
```

---

<div align="center">
  Built with Express, TypeScript, PostgreSQL, React, Vite, and Docker. Licensed under the [MIT License](LICENSE).
</div>
