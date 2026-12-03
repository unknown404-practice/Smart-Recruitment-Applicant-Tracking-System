# Smart ATS — REST API Specification

## Overview

- **Base URL**: `http://localhost:5000/api` (or `https://<backend-host>/api`)
- **Authentication**: Native HS256 JWT Bearer (`Authorization: Bearer <accessToken>`) with `scrypt` password hashing, refresh token rotation, and live PostgreSQL `is_active` + `token_version` session validation.
- **Health Check**: `GET /api/health` → `{ success: true, message: "Smart ATS Backend is running", status: "healthy" }`

---

## 1. Authentication (`/api/auth`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Public | Registers a `CANDIDATE` user (`company_id = null`) and returns `{ accessToken, refreshToken, user }`. |
| `POST` | `/api/auth/login` | Public | Authenticates email + password via `scrypt`, updates `last_login_at`, and issues JWT pair. |
| `POST` | `/api/auth/refresh` | Public | Rotates a valid refresh token and verifies `token_version`. |
| `POST` | `/api/auth/logout` | Bearer | Increments `token_version` to revoke active sessions. |
| `GET` | `/api/auth/me` | Bearer | Returns the live authenticated user profile and role/company claims. |
| `POST` | `/api/auth/accept-invite` | Public (Token) | Consumes a single-use SHA-256 invite token (`?token=...`), sets password, and activates the account. |
| `POST` | `/api/auth/forgot-password` | Public | Generates a 1-hour SHA-256 password reset token and dispatches reset link (`/login?resetToken=...`). |
| `POST` | `/api/auth/reset-password` | Public (Token) | Atomically consumes a single-use reset token, updates `password_hash`, and increments `token_version`. |

---

## 2. Admin & Tenant Governance (`/api/admin`)

Restricted to `ADMIN` (strictly org-scoped to caller's `companyId`) and `SUPER_ADMIN` (cross-tenant).

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/admin/users` | Lists users (scoped to caller company for `ADMIN`). |
| `POST` | `/api/admin/users/invite` | Invites a user or updates a same-org user and emails `/accept-invite?token=...`. |
| `PATCH` | `/api/admin/users/:id/role` | Updates user role within caller organization. |
| `PATCH` | `/api/admin/users/:id/status` | Activates/deactivates a same-org user and revokes sessions. |
| `POST` | `/api/admin/users/sync-claims` | Re-syncs active user claims (org-scoped for `ADMIN`). |
| `GET` | `/api/admin/company` | Retrieves caller organization workspace details. |
| `PUT` | `/api/admin/company` | Updates caller organization workspace configuration. |

---

## 3. Jobs (`/api/jobs`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/jobs` | Optional Bearer | Public callers see `PUBLISHED` jobs; authenticated staff see their organization's jobs across statuses. |
| `GET` | `/api/jobs/:id` | Optional Bearer | Retrieves single job detail (drafts restricted to owning org staff). |
| `POST` | `/api/jobs` | `HR`, `RECRUITER`, `ADMIN`, `SUPER_ADMIN` | Creates a job requisition scoped to caller's `company_id`. |
| `PUT` | `/api/jobs/:id` | `HR`, `RECRUITER`, `ADMIN`, `SUPER_ADMIN` | Updates job requisition within owning organization. |
| `PATCH` | `/api/jobs/:id/status` | `HR`, `RECRUITER`, `ADMIN`, `SUPER_ADMIN` | Transitions job status (`DRAFT`, `PUBLISHED`, `CLOSED`, `ARCHIVED`). |

---

## 4. Candidates & Resumes (`/api/candidates`, `/api/resumes`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/candidates/me` | `CANDIDATE` | Returns candidate profile (including `seekingStatus`) and latest resume metadata. |
| `PUT` | `/api/candidates/me` | `CANDIDATE` | Updates headline, summary, skills, experience, portfolio URLs, phone, and `seekingStatus` (`ACTIVELY_LOOKING`, `OPEN_TO_OFFERS`, `NOT_LOOKING`). |
| `POST` | `/api/candidates/me/resume` | `CANDIDATE` | Uploads PDF/DOCX resume with magic-byte verification and SHA-256 checksum. |
| `GET` | `/api/resumes/:id/download` | `CANDIDATE` (owner) or org Staff | Streams resume file with strict ownership/tenant authorization and safe path resolution. |

---

## 5. Applications & Pipeline (`/api/applications`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/applications/me` | `CANDIDATE` | Lists the authenticated candidate's applications. |
| `POST` | `/api/applications` | `CANDIDATE` | Submits an application to a `PUBLISHED` job. |
| `DELETE` / `POST` | `/api/applications/:id/withdraw` | `CANDIDATE` (owner) | Transitions a non-terminal application to `WITHDRAWN`. |
| `GET` | `/api/applications` | `HR`, `RECRUITER`, `ADMIN`, `SUPER_ADMIN` | Lists organization applications with filtering & pagination. |
| `GET` | `/api/applications/:id/history` | Owner or org Staff | Returns chronological `application_stage_history` entries. |
| `PATCH` | `/api/applications/:id/stage` | `HR`, `RECRUITER`, `ADMIN`, `SUPER_ADMIN` | Atomically transitions stage with `FOR UPDATE` row lock and mandatory audit reason. |

---

## 6. Interviews & Scorecards (`/api/interviews`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/interviews` | Authenticated | Candidates see own interviews; staff see org interviews (including `scorecardCount`). |
| `GET` | `/api/interviews/interviewers` | Staff | Lists active interviewers in caller organization. |
| `POST` | `/api/interviews` | Staff | Schedules interview with advisory lock, overlap detection, and stage guard. |
| `PATCH` | `/api/interviews/:id` | Staff | Reschedules or cancels interview and records a single audit log row. |
| `POST` | `/api/interviews/:id/scorecard` | Staff / `INTERVIEWER` | Submits evaluator rating and hiring recommendation. |
| `GET` | `/api/interviews/:id/scorecard` | Staff / `INTERVIEWER` | Retrieves submitted scorecards for an interview. |

---

## 7. Offers & Onboarding (`/api/offers`, `/api/onboarding`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/offers` | Authenticated | Candidates see own offers; staff see org offers. |
| `GET` | `/api/offers/:id` | Owner or org Staff | Returns offer details and immutable HTML snapshot. |
| `POST` | `/api/offers` | Staff | Creates a `DRAFT` offer with SHA-256 snapshot checksum. |
| `PATCH` / `PUT` | `/api/offers/:id` | Staff | Updates compensation, currency, start date, or expiry on a `DRAFT` offer. |
| `PATCH` | `/api/offers/:id/issue` | Staff | Issues offer and moves application to `OFFERED`. |
| `POST` | `/api/offers/:id/respond` | `CANDIDATE` (owner) | Accepts (`HIRED` + onboarding tasks + HR notification) or declines offer. |
| `GET` | `/api/onboarding` | Owner or org Staff | Lists onboarding tasks and completion stats. |
| `PATCH` | `/api/onboarding/:id` | Owner or org Staff | Toggles onboarding task completion status. |

---

## 8. Notifications, Activity & Analytics (`/api/notifications`, `/api/activity`, `/api/analytics`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/notifications` | Authenticated | Lists caller's in-app notifications and unread count. |
| `PATCH` | `/api/notifications/:id/read` | Authenticated | Marks notification read. |
| `POST` | `/api/notifications/read-all` | Authenticated | Marks all caller notifications read. |
| `GET` | `/api/notifications/logs` | `HR`, `ADMIN`, `SUPER_ADMIN` | Lists delivery logs (org-scoped for non-`SUPER_ADMIN`, clamped `limit`). |
| `GET` | `/api/activity` | `HR`, `RECRUITER`, `ADMIN`, `SUPER_ADMIN` | Queries `fn_query_system_activity` with date-range normalization. |
| `GET` | `/api/activity/types` | Staff | Lists activity event types. |
| `GET` | `/api/analytics/summary` | `HR`, `HR_MANAGER`, `RECRUITER`, `ADMIN`, `SUPER_ADMIN` | Returns hiring funnel, conversion, and time-to-hire metrics via `fn_get_hiring_analytics_summary`. |
| `GET` | `/api/analytics/filters` | Staff | Returns department and job facets for analytics filters. |

All production `500` responses omit raw database/internal error details.
