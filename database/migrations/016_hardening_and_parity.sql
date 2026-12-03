-- ============================================================================
-- Migration 016: Security, Multi-Tenancy, Timezone, View & Schema Hardening
-- Resolves: DB-01, DB-02, DB-03, BE-02, BE-05, BE-07, SEC-02, SEC-04, FE-06
-- ============================================================================

-- 1. Extend PostgreSQL ENUMs to match application RBAC and candidate withdrawal
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'RECRUITER';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'INTERVIEWER';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'HR_MANAGER';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'SUPER_ADMIN';
ALTER TYPE application_stage ADD VALUE IF NOT EXISTS 'WITHDRAWN';

-- 2. Secure Invite Claiming & Password Reset Tokens (SEC-02, BE-02)
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS invite_token_hash VARCHAR(64),
    ADD COLUMN IF NOT EXISTS invite_expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_users_invite_token_hash
    ON users (invite_token_hash)
    WHERE invite_token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id
    ON password_reset_tokens (user_id, created_at DESC);

-- 3. Case-insensitive unique email & duplicate index cleanup (DB-03)
DROP INDEX IF EXISTS idx_candidate_profiles_user_active;
DROP INDEX IF EXISTS idx_users_email_lower;
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower ON users (LOWER(email));

-- Refresh job_offers compatibility view so it includes all columns from migration 011
CREATE OR REPLACE VIEW job_offers AS SELECT * FROM offer_records;

-- 4. Drop duplicate interview audit trigger (controller logs real actor_id) (BE-07)
DROP TRIGGER IF EXISTS trg_audit_interview_event_changes ON interview_events;

-- 5. Add explicit tenant & application attribution to notification_events (SEC-04, DB-02)
ALTER TABLE notification_events
    ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS application_id UUID REFERENCES applications(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_notification_events_company_created
    ON notification_events (company_id, created_at DESC);

-- Backfill company_id / application_id from existing metadata or recipient company where unambiguous
UPDATE notification_events ne
SET
    application_id = COALESCE(
        ne.application_id,
        CASE
            WHEN (ne.metadata->>'applicationId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (ne.metadata->>'applicationId')::UUID
            ELSE NULL
        END
    ),
    company_id = COALESCE(
        ne.company_id,
        CASE
            WHEN (ne.metadata->>'companyId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (ne.metadata->>'companyId')::UUID
            ELSE NULL
        END
    );

-- 6. Rebuild v_system_activity_feed & fn_query_system_activity with strict tenant isolation & matching types (DB-02)
DROP FUNCTION IF EXISTS fn_query_system_activity(UUID, UUID, UUID, VARCHAR, INTEGER, INTEGER);
DROP VIEW IF EXISTS v_system_activity_feed CASCADE;

CREATE OR REPLACE VIEW v_system_activity_feed AS

-- A. Application Stage Transitions
SELECT
    ash.id AS id,
    'STAGE_TRANSITION'::VARCHAR(50) AS activity_type,
    'APPLICATION'::VARCHAR(50) AS entity_type,
    ash.application_id AS entity_id,
    j.company_id AS company_id,
    ash.changed_by AS actor_id,
    COALESCE(u_actor.full_name, 'System')::VARCHAR AS actor_name,
    COALESCE(u_actor.email, 'system@smartats.com')::VARCHAR AS actor_email,
    COALESCE(u_actor.role::VARCHAR, 'SYSTEM')::VARCHAR AS actor_role,
    cp.id AS candidate_id,
    COALESCE(u_cand.full_name, 'Candidate')::VARCHAR AS candidate_name,
    u_cand.email::VARCHAR AS candidate_email,
    a.job_id AS job_id,
    j.title::VARCHAR AS job_title,
    a.id AS application_id,
    COALESCE(ash.from_stage::VARCHAR || ' -> ' || ash.to_stage::VARCHAR, ash.to_stage::VARCHAR)::VARCHAR AS action,
    ('Stage Changed to ' || ash.to_stage::VARCHAR)::TEXT AS title,
    COALESCE(ash.reason, 'Candidate advanced to ' || ash.to_stage::VARCHAR)::TEXT AS description,
    jsonb_build_object(
        'from_stage', ash.from_stage,
        'to_stage', ash.to_stage,
        'department', j.department
    ) AS metadata,
    ash.changed_at AS created_at
FROM application_stage_history ash
JOIN applications a ON ash.application_id = a.id
JOIN jobs j ON a.job_id = j.id
JOIN candidate_profiles cp ON a.candidate_id = cp.id
JOIN users u_cand ON cp.user_id = u_cand.id
LEFT JOIN users u_actor ON ash.changed_by = u_actor.id

UNION ALL

-- B. Interview Lifecycle & Scorecard Events
SELECT
    ial.id AS id,
    'INTERVIEW_EVENT'::VARCHAR(50) AS activity_type,
    'INTERVIEW'::VARCHAR(50) AS entity_type,
    ial.interview_id AS entity_id,
    j.company_id AS company_id,
    ial.actor_id AS actor_id,
    COALESCE(u_actor.full_name, 'Interviewer')::VARCHAR AS actor_name,
    COALESCE(u_actor.email, 'interviewer@smartats.com')::VARCHAR AS actor_email,
    COALESCE(u_actor.role::VARCHAR, 'HR')::VARCHAR AS actor_role,
    cp.id AS candidate_id,
    COALESCE(u_cand.full_name, 'Candidate')::VARCHAR AS candidate_name,
    u_cand.email::VARCHAR AS candidate_email,
    a.job_id AS job_id,
    j.title::VARCHAR AS job_title,
    a.id AS application_id,
    ial.action::VARCHAR AS action,
    (CASE ial.action
        WHEN 'SCHEDULED' THEN 'Interview Scheduled'
        WHEN 'RESCHEDULED' THEN 'Interview Rescheduled'
        WHEN 'CANCELLED' THEN 'Interview Cancelled'
        WHEN 'SCORECARD_SUBMITTED' THEN 'Evaluation Scorecard Submitted'
        WHEN 'COMPLETED' THEN 'Interview Completed'
        ELSE 'Interview Updated'
    END)::TEXT AS title,
    COALESCE(ial.reason, 'Interview event recorded')::TEXT AS description,
    jsonb_build_object(
        'action', ial.action,
        'previous_start', ial.previous_start,
        'new_start', ial.new_start,
        'previous_end', ial.previous_end,
        'new_end', ial.new_end,
        'event_metadata', ial.metadata
    ) AS metadata,
    ial.created_at AS created_at
FROM interview_audit_log ial
JOIN interview_events ie ON ial.interview_id = ie.id
JOIN applications a ON ie.application_id = a.id
JOIN jobs j ON a.job_id = j.id
JOIN candidate_profiles cp ON a.candidate_id = cp.id
JOIN users u_cand ON cp.user_id = u_cand.id
LEFT JOIN users u_actor ON ial.actor_id = u_actor.id

UNION ALL

-- C. Offer Letter Generation, Issuance & Candidate Responses
SELECT
    o.id AS id,
    'OFFER_EVENT'::VARCHAR(50) AS activity_type,
    'OFFER'::VARCHAR(50) AS entity_type,
    o.id AS entity_id,
    j.company_id AS company_id,
    CASE WHEN o.status IN ('ACCEPTED', 'DECLINED') THEN u_cand.id ELSE o.created_by END AS actor_id,
    (CASE WHEN o.status IN ('ACCEPTED', 'DECLINED') THEN COALESCE(u_cand.full_name, 'Candidate') ELSE COALESCE(u_actor.full_name, 'HR Manager') END)::VARCHAR AS actor_name,
    (CASE WHEN o.status IN ('ACCEPTED', 'DECLINED') THEN u_cand.email ELSE COALESCE(u_actor.email, 'hr@smartats.com') END)::VARCHAR AS actor_email,
    (CASE WHEN o.status IN ('ACCEPTED', 'DECLINED') THEN 'CANDIDATE' ELSE COALESCE(u_actor.role::VARCHAR, 'HR') END)::VARCHAR AS actor_role,
    cp.id AS candidate_id,
    COALESCE(u_cand.full_name, 'Candidate')::VARCHAR AS candidate_name,
    u_cand.email::VARCHAR AS candidate_email,
    a.job_id AS job_id,
    j.title::VARCHAR AS job_title,
    a.id AS application_id,
    o.status::VARCHAR AS action,
    (CASE o.status
        WHEN 'DRAFT' THEN 'Draft Offer Prepared'
        WHEN 'ISSUED' THEN 'Offer Letter Issued'
        WHEN 'ACCEPTED' THEN 'Candidate Accepted Offer'
        WHEN 'DECLINED' THEN 'Candidate Declined Offer'
        WHEN 'EXPIRED' THEN 'Offer Expired'
        ELSE 'Offer Updated'
    END)::TEXT AS title,
    ('Offer for ' || j.title || ' (' || o.currency || ' ' || o.salary_amount::TEXT || ')')::TEXT AS description,
    jsonb_build_object(
        'salary_amount', o.salary_amount,
        'currency', o.currency,
        'status', o.status,
        'start_date', o.start_date,
        'issued_at', o.issued_at,
        'responded_at', o.responded_at
    ) AS metadata,
    COALESCE(o.responded_at, o.issued_at, o.updated_at, o.created_at) AS created_at
FROM offer_records o
JOIN applications a ON o.application_id = a.id
JOIN jobs j ON a.job_id = j.id
JOIN candidate_profiles cp ON a.candidate_id = cp.id
JOIN users u_cand ON cp.user_id = u_cand.id
LEFT JOIN users u_actor ON o.created_by = u_actor.id

UNION ALL

-- D. Transactional Notification Dispatches (explicit tenant & application attribution)
SELECT
    ne.id AS id,
    'NOTIFICATION_DISPATCH'::VARCHAR(50) AS activity_type,
    'NOTIFICATION'::VARCHAR(50) AS entity_type,
    ne.id AS entity_id,
    COALESCE(ne.company_id, j_ne.company_id, u_recip.company_id) AS company_id,
    NULL::UUID AS actor_id,
    'System Dispatcher'::VARCHAR AS actor_name,
    'system@smartats.com'::VARCHAR AS actor_email,
    'SYSTEM'::VARCHAR AS actor_role,
    cp.id AS candidate_id,
    u_recip.full_name::VARCHAR AS candidate_name,
    u_recip.email::VARCHAR AS candidate_email,
    a_ne.job_id AS job_id,
    j_ne.title::VARCHAR AS job_title,
    a_ne.id AS application_id,
    ne.event_type::VARCHAR AS action,
    ne.subject::TEXT AS title,
    ('Notification delivered via ' || ne.channel::VARCHAR || ' (' || ne.status::VARCHAR || ')')::TEXT AS description,
    jsonb_build_object(
        'channel', ne.channel,
        'status', ne.status,
        'event_type', ne.event_type,
        'retry_count', ne.retry_count,
        'metadata', ne.metadata
    ) AS metadata,
    ne.created_at AS created_at
FROM notification_events ne
JOIN users u_recip ON ne.recipient_user_id = u_recip.id
LEFT JOIN candidate_profiles cp ON cp.user_id = u_recip.id
LEFT JOIN applications a_ne ON a_ne.id = ne.application_id
LEFT JOIN jobs j_ne ON j_ne.id = a_ne.job_id

UNION ALL

-- E. Onboarding Task Checklists
SELECT
    ot.id AS id,
    'ONBOARDING_UPDATE'::VARCHAR(50) AS activity_type,
    'ONBOARDING'::VARCHAR(50) AS entity_type,
    ot.id AS entity_id,
    j.company_id AS company_id,
    u_cand.id AS actor_id,
    u_cand.full_name::VARCHAR AS actor_name,
    u_cand.email::VARCHAR AS actor_email,
    'CANDIDATE'::VARCHAR AS actor_role,
    cp.id AS candidate_id,
    u_cand.full_name::VARCHAR AS candidate_name,
    u_cand.email::VARCHAR AS candidate_email,
    a.job_id AS job_id,
    j.title::VARCHAR AS job_title,
    a.id AS application_id,
    (CASE WHEN ot.is_completed THEN 'TASK_COMPLETED' ELSE 'TASK_ASSIGNED' END)::VARCHAR AS action,
    ('Onboarding Task: ' || ot.title)::TEXT AS title,
    (CASE WHEN ot.is_completed THEN 'Completed by candidate' ELSE 'Pending completion' END)::TEXT AS description,
    jsonb_build_object(
        'task_id', ot.id,
        'category', ot.category,
        'is_completed', ot.is_completed,
        'due_date', ot.due_date,
        'completed_at', ot.completed_at
    ) AS metadata,
    COALESCE(ot.completed_at, ot.updated_at, ot.created_at) AS created_at
FROM onboarding_tasks ot
JOIN candidate_profiles cp ON ot.candidate_id = cp.id
JOIN users u_cand ON cp.user_id = u_cand.id
LEFT JOIN offer_records o ON ot.offer_id = o.id
LEFT JOIN applications a ON COALESCE(ot.application_id, o.application_id) = a.id
LEFT JOIN jobs j ON a.job_id = j.id;

CREATE OR REPLACE FUNCTION fn_query_system_activity(
    p_company_id UUID DEFAULT NULL,
    p_candidate_id UUID DEFAULT NULL,
    p_application_id UUID DEFAULT NULL,
    p_activity_type VARCHAR DEFAULT NULL,
    p_limit INTEGER DEFAULT 20,
    p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
    id UUID,
    activity_type VARCHAR(50),
    entity_type VARCHAR(50),
    entity_id UUID,
    company_id UUID,
    actor_id UUID,
    actor_name VARCHAR,
    actor_email VARCHAR,
    actor_role VARCHAR,
    candidate_id UUID,
    candidate_name VARCHAR,
    candidate_email VARCHAR,
    job_id UUID,
    job_title VARCHAR,
    application_id UUID,
    action VARCHAR,
    title TEXT,
    description TEXT,
    metadata JSONB,
    created_at TIMESTAMPTZ
) AS $$
BEGIN
    RETURN QUERY
    SELECT v.*
    FROM v_system_activity_feed v
    WHERE (p_company_id IS NULL OR v.company_id = p_company_id)
      AND (p_candidate_id IS NULL OR v.candidate_id = p_candidate_id)
      AND (p_application_id IS NULL OR v.application_id = p_application_id)
      AND (p_activity_type IS NULL OR v.activity_type = p_activity_type)
    ORDER BY v.created_at DESC
    LIMIT LEAST(GREATEST(p_limit, 1), 100)
    OFFSET GREATEST(p_offset, 0);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER;

-- 7. Fix fn_get_hiring_analytics_summary TIMESTAMPTZ comparison (remove UTC timezone stripping) (DB-01)
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = current_schema() AND p.proname = 'fn_get_hiring_analytics_summary'
    LOOP
        EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig;
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION fn_get_hiring_analytics_summary(
    p_company_id UUID,
    p_job_id UUID DEFAULT NULL,
    p_department VARCHAR DEFAULT NULL,
    p_start_date TIMESTAMPTZ DEFAULT NULL,
    p_end_date TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_total_applications INTEGER := 0;
    v_active_pipeline INTEGER := 0;
    v_hired_count INTEGER := 0;
    v_rejected_count INTEGER := 0;
    v_avg_time_to_hire_days NUMERIC(10, 1) := 0.0;
    v_total_offers INTEGER := 0;
    v_accepted_offers INTEGER := 0;
    v_declined_offers INTEGER := 0;
    v_offer_acceptance_rate NUMERIC(5, 1) := 0.0;
    v_interviews_scheduled INTEGER := 0;
    v_interviews_completed INTEGER := 0;
    v_interview_completion_rate NUMERIC(5, 1) := 0.0;
    v_funnel JSONB := '[]'::JSONB;
BEGIN
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE a.current_stage IN ('APPLIED', 'SCREENING', 'INTERVIEW', 'SELECTED', 'OFFERED')),
        COUNT(*) FILTER (WHERE a.current_stage = 'HIRED'),
        COUNT(*) FILTER (WHERE a.current_stage = 'REJECTED'),
        COALESCE(
            ROUND(
                AVG(
                    EXTRACT(EPOCH FROM (a.hired_at - a.applied_at)) / 86400.0
                ) FILTER (WHERE a.current_stage = 'HIRED' AND a.hired_at IS NOT NULL),
                1
            ),
            0.0
        )
    INTO
        v_total_applications,
        v_active_pipeline,
        v_hired_count,
        v_rejected_count,
        v_avg_time_to_hire_days
    FROM applications a
    JOIN jobs j ON a.job_id = j.id
    WHERE j.company_id = p_company_id
      AND (p_job_id IS NULL OR j.id = p_job_id)
      AND (p_department IS NULL OR j.department = p_department)
      AND (p_start_date IS NULL OR a.applied_at >= p_start_date)
      AND (p_end_date IS NULL OR a.applied_at <= p_end_date);

    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE o.status = 'ACCEPTED'),
        COUNT(*) FILTER (WHERE o.status = 'DECLINED'),
        COALESCE(
            ROUND(
                (COUNT(*) FILTER (WHERE o.status = 'ACCEPTED')::NUMERIC /
                 NULLIF(COUNT(*) FILTER (WHERE o.status IN ('ACCEPTED', 'DECLINED')), 0)::NUMERIC) * 100.0,
                1
            ),
            0.0
        )
    INTO
        v_total_offers,
        v_accepted_offers,
        v_declined_offers,
        v_offer_acceptance_rate
    FROM offer_records o
    JOIN applications a ON o.application_id = a.id
    JOIN jobs j ON a.job_id = j.id
    WHERE j.company_id = p_company_id
      AND (p_job_id IS NULL OR j.id = p_job_id)
      AND (p_department IS NULL OR j.department = p_department)
      AND (p_start_date IS NULL OR o.created_at >= p_start_date)
      AND (p_end_date IS NULL OR o.created_at <= p_end_date);

    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE ie.status = 'COMPLETED'),
        COALESCE(
            ROUND(
                (COUNT(*) FILTER (WHERE ie.status = 'COMPLETED')::NUMERIC /
                 NULLIF(COUNT(*), 0)::NUMERIC) * 100.0,
                1
            ),
            0.0
        )
    INTO
        v_interviews_scheduled,
        v_interviews_completed,
        v_interview_completion_rate
    FROM interview_events ie
    JOIN applications a ON ie.application_id = a.id
    JOIN jobs j ON a.job_id = j.id
    WHERE j.company_id = p_company_id
      AND (p_job_id IS NULL OR j.id = p_job_id)
      AND (p_department IS NULL OR j.department = p_department)
      AND (p_start_date IS NULL OR ie.scheduled_start >= p_start_date)
      AND (p_end_date IS NULL OR ie.scheduled_start <= p_end_date);

    WITH filtered_applications AS (
        SELECT a.id, a.current_stage, a.applied_at
        FROM applications a
        JOIN jobs j ON a.job_id = j.id
        WHERE j.company_id = p_company_id
          AND (p_job_id IS NULL OR j.id = p_job_id)
          AND (p_department IS NULL OR j.department = p_department)
          AND (p_start_date IS NULL OR a.applied_at >= p_start_date)
          AND (p_end_date IS NULL OR a.applied_at <= p_end_date)
    ),
    stage_reach AS (
        SELECT
            s.stage,
            COUNT(DISTINCT fa.id) AS candidate_count
        FROM (
            VALUES
                ('APPLIED'::TEXT, 1),
                ('SCREENING'::TEXT, 2),
                ('INTERVIEW'::TEXT, 3),
                ('SELECTED'::TEXT, 4),
                ('OFFERED'::TEXT, 5),
                ('HIRED'::TEXT, 6)
        ) AS s(stage, step_order)
        LEFT JOIN filtered_applications fa ON (
            fa.current_stage::TEXT = s.stage
            OR EXISTS (
                SELECT 1
                FROM application_stage_history ash
                WHERE ash.application_id = fa.id
                  AND ash.to_stage::TEXT = s.stage
            )
            OR s.step_order = 1
        )
        GROUP BY s.stage, s.step_order
        ORDER BY s.step_order
    ),
    funnel_calc AS (
        SELECT
            sr.stage,
            sr.candidate_count,
            LAG(sr.candidate_count) OVER (ORDER BY
                CASE sr.stage
                    WHEN 'APPLIED' THEN 1
                    WHEN 'SCREENING' THEN 2
                    WHEN 'INTERVIEW' THEN 3
                    WHEN 'SELECTED' THEN 4
                    WHEN 'OFFERED' THEN 5
                    WHEN 'HIRED' THEN 6
                END
            ) AS prev_stage_count
        FROM stage_reach sr
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'stage', fc.stage,
                'count', fc.candidate_count,
                'conversionFromPrevious', CASE
                    WHEN fc.prev_stage_count IS NULL THEN 100.0
                    ELSE COALESCE(ROUND((fc.candidate_count::NUMERIC / NULLIF(fc.prev_stage_count, 0)::NUMERIC) * 100.0, 1), 0.0)
                END,
                'conversionFromApplied', COALESCE(
                    ROUND((fc.candidate_count::NUMERIC / NULLIF(v_total_applications, 0)::NUMERIC) * 100.0, 1),
                    0.0
                )
            )
        ),
        '[]'::JSONB
    )
    INTO v_funnel
    FROM funnel_calc fc;

    RETURN jsonb_build_object(
        'kpis', jsonb_build_object(
            'totalApplications', v_total_applications,
            'activePipeline', v_active_pipeline,
            'hiredCount', v_hired_count,
            'rejectedCount', v_rejected_count,
            'avgTimeToHireDays', v_avg_time_to_hire_days,
            'totalOffers', v_total_offers,
            'acceptedOffers', v_accepted_offers,
            'declinedOffers', v_declined_offers,
            'offerAcceptanceRate', v_offer_acceptance_rate,
            'interviewsScheduled', v_interviews_scheduled,
            'interviewsCompleted', v_interviews_completed,
            'interviewCompletionRate', v_interview_completion_rate
        ),
        'funnel', v_funnel
    );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER;
