import { Request, Response } from 'express';
import { z } from 'zod';
import { query, getClient } from '../config/database';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Zod validation schema for scheduling an interview event
 */
export const createInterviewSchema = z
  .object({
    application_id: z.string().regex(UUID_REGEX, 'Invalid application UUID format').optional(),
    applicationId: z.string().regex(UUID_REGEX, 'Invalid application UUID format').optional(),
    interviewer_id: z.string().regex(UUID_REGEX, 'Invalid interviewer UUID format').optional(),
    interviewerId: z.string().regex(UUID_REGEX, 'Invalid interviewer UUID format').optional(),
    title: z.string().trim().min(1, 'Title is required').max(255, 'Title cannot exceed 255 characters'),
    description: z.string().trim().max(5000, 'Description cannot exceed 5000 characters').optional().nullable(),
    scheduled_start: z.string().trim().optional(),
    scheduledStart: z.string().trim().optional(),
    scheduled_end: z.string().trim().optional(),
    scheduledEnd: z.string().trim().optional(),
    location_or_link: z.string().trim().max(2048, 'Location or link cannot exceed 2048 characters').optional().nullable(),
    locationOrLink: z.string().trim().max(2048, 'Location or link cannot exceed 2048 characters').optional().nullable(),
  })
  .refine(
    (data) => Boolean(data.application_id || data.applicationId),
    { message: 'application_id is required', path: ['application_id'] }
  )
  .refine(
    (data) => Boolean(data.interviewer_id || data.interviewerId),
    { message: 'interviewer_id is required', path: ['interviewer_id'] }
  )
  .refine(
    (data) => Boolean(data.scheduled_start || data.scheduledStart),
    { message: 'scheduled_start is required', path: ['scheduled_start'] }
  )
  .refine(
    (data) => Boolean(data.scheduled_end || data.scheduledEnd),
    { message: 'scheduled_end is required', path: ['scheduled_end'] }
  )
  .refine(
    (data) => {
      const rawStart = data.scheduled_start || data.scheduledStart;
      const rawEnd = data.scheduled_end || data.scheduledEnd;
      if (!rawStart || !rawEnd) return false;
      const start = new Date(rawStart);
      const end = new Date(rawEnd);
      return !isNaN(start.getTime()) && !isNaN(end.getTime());
    },
    { message: 'scheduled_start and scheduled_end must be valid date strings', path: ['scheduled_start'] }
  )
  .refine(
    (data) => {
      const rawStart = data.scheduled_start || data.scheduledStart;
      const rawEnd = data.scheduled_end || data.scheduledEnd;
      if (!rawStart || !rawEnd) return true;
      const start = new Date(rawStart);
      const end = new Date(rawEnd);
      return end.getTime() > start.getTime();
    },
    { message: 'scheduled_end must be strictly after scheduled_start', path: ['scheduled_end'] }
  );

/**
 * 1. POST /api/interviews
 * Schedules an interview with transactional advisory locking, overlap conflict detection,
 * fail-closed multi-tenant isolation, and automatic application stage updating.
 */
export async function scheduleInterview(req: Request, res: Response): Promise<void> {
  const client = await getClient();
  let inTransaction = false;

  try {
    const callerRole = (req.user?.role || '').toUpperCase();
    const callerUid = req.user?.uid;

    if (!callerUid) {
      res.status(401).json({
        success: false,
        error: { message: 'Authentication required prior to interview scheduling', statusCode: 401 },
      });
      return;
    }

    // Role check: Only HR, RECRUITER, ADMIN, SUPER_ADMIN permitted
    if (callerRole === 'CANDIDATE') {
      res.status(403).json({
        success: false,
        error: { message: 'Forbidden: Candidates are not permitted to schedule interviews', statusCode: 403 },
      });
      return;
    }

    // Resolve caller's database user record
    const callerRes = await query(
      'SELECT id, role, company_id, is_active FROM users WHERE firebase_uid = $1 LIMIT 1;',
      [callerUid]
    );

    if (callerRes.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Caller user record not found in database', statusCode: 404 },
      });
      return;
    }

    const callerUser = callerRes.rows[0];
    if (callerUser.is_active === false) {
      res.status(403).json({
        success: false,
        error: { message: 'Caller user account is deactivated', statusCode: 403 },
      });
      return;
    }

    // Extract payload fields
    const applicationId = req.body.application_id || req.body.applicationId;
    const interviewerId = req.body.interviewer_id || req.body.interviewerId;
    const title = (req.body.title || '').trim();
    const description = req.body.description !== undefined ? req.body.description : null;
    const rawStart = req.body.scheduled_start || req.body.scheduledStart;
    const rawEnd = req.body.scheduled_end || req.body.scheduledEnd;
    const locationOrLink = req.body.location_or_link !== undefined
      ? req.body.location_or_link
      : (req.body.locationOrLink !== undefined ? req.body.locationOrLink : null);

    // Validate format defensives
    if (!applicationId || !UUID_REGEX.test(applicationId)) {
      res.status(400).json({
        success: false,
        error: { message: 'Invalid or missing application ID format', statusCode: 400 },
      });
      return;
    }

    if (!interviewerId || !UUID_REGEX.test(interviewerId)) {
      res.status(400).json({
        success: false,
        error: { message: 'Invalid or missing interviewer ID format', statusCode: 400 },
      });
      return;
    }

    const startDate = new Date(rawStart);
    const endDate = new Date(rawEnd);

    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
      res.status(400).json({
        success: false,
        error: { message: 'Invalid start or end date format', statusCode: 400 },
      });
      return;
    }

    if (endDate.getTime() <= startDate.getTime()) {
      res.status(400).json({
        success: false,
        error: { message: 'scheduled_end must be strictly after scheduled_start', statusCode: 400 },
      });
      return;
    }

    const scheduledStartIso = startDate.toISOString();
    const scheduledEndIso = endDate.toISOString();

    // Multi-tenant check 1: Target application & job company
    const appQuery = `
      SELECT 
        a.id,
        a.current_stage,
        a.candidate_id,
        j.id AS job_id,
        j.title AS job_title,
        j.company_id,
        c.name AS company_name
      FROM applications a
      JOIN jobs j ON a.job_id = j.id
      JOIN companies c ON j.company_id = c.id
      WHERE a.id = $1
      LIMIT 1;
    `;
    const appRes = await query(appQuery, [applicationId]);

    if (appRes.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Application not found', statusCode: 404 },
      });
      return;
    }

    const appRow = appRes.rows[0];

    // Status transition business rule: Cannot schedule interview for rejected application
    if (appRow.current_stage === 'REJECTED') {
      res.status(400).json({
        success: false,
        error: { message: 'Cannot schedule an interview for an application in REJECTED stage', statusCode: 400 },
      });
      return;
    }

    // Multi-tenant check 2: Fail-closed organization check on caller
    const isSuperAdmin = callerRole === 'SUPER_ADMIN';
    const callerCompanyId = req.user?.companyId || callerUser.company_id;

    if (!isSuperAdmin) {
      if (!callerCompanyId) {
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: User is not assigned to any organization', statusCode: 403 },
        });
        return;
      }

      if (appRow.company_id !== callerCompanyId) {
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: Application does not belong to your organization', statusCode: 403 },
        });
        return;
      }
    }

    // Multi-tenant check 3: Verify assigned interviewer belongs to the same target organization
    const interviewerRes = await query(
      'SELECT id, full_name, email, role, company_id, is_active FROM users WHERE id = $1 LIMIT 1;',
      [interviewerId]
    );

    if (interviewerRes.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Interviewer user record not found', statusCode: 404 },
      });
      return;
    }

    const interviewerUser = interviewerRes.rows[0];
    if (interviewerUser.is_active === false) {
      res.status(400).json({
        success: false,
        error: { message: 'Assigned interviewer account is deactivated', statusCode: 400 },
      });
      return;
    }

    if (interviewerUser.company_id !== appRow.company_id) {
      res.status(403).json({
        success: false,
        error: { message: 'Forbidden: Assigned interviewer does not belong to the target application organization', statusCode: 403 },
      });
      return;
    }

    // ========================================================================
    // ACID TRANSACTION WITH ADVISORY LOCK & OVERLAP DETECTION
    // ========================================================================
    await client.query('BEGIN');
    inTransaction = true;

    // 1. Transaction-scoped advisory lock: serializes scheduling attempts for this interviewer
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1));',
      [`interviewer_${interviewerId}`]
    );

    // 2. Overlap conflict query: ignores CANCELLED interviews
    // Overlap condition: existing.scheduled_start < requested.scheduled_end AND existing.scheduled_end > requested.scheduled_start
    const conflictSql = `
      SELECT id, title, scheduled_start, scheduled_end, status
      FROM interview_events
      WHERE interviewer_id = $1
        AND status IN ('SCHEDULED', 'RESCHEDULED')
        AND scheduled_start < $3
        AND scheduled_end > $2
      LIMIT 1;
    `;
    const conflictRes = await client.query(conflictSql, [
      interviewerId,
      scheduledStartIso,
      scheduledEndIso,
    ]);

    if (conflictRes.rows.length > 0) {
      const conflictRow = conflictRes.rows[0];
      await client.query('ROLLBACK');
      inTransaction = false;

      res.status(409).json({
        success: false,
        error: {
          message: 'The selected interviewer has an overlapping interview scheduled during this time slot',
          statusCode: 409,
          conflict: {
            id: conflictRow.id,
            title: conflictRow.title,
            scheduledStart: conflictRow.scheduled_start,
            scheduledEnd: conflictRow.scheduled_end,
            status: conflictRow.status,
          },
        },
      });
      return;
    }

    // 3. Insert interview event
    const insertInterviewSql = `
      INSERT INTO interview_events (
        application_id,
        interviewer_id,
        title,
        description,
        scheduled_start,
        scheduled_end,
        location_or_link,
        status,
        created_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'SCHEDULED', $8)
      RETURNING id, application_id, interviewer_id, title, description, scheduled_start, scheduled_end, location_or_link, status, reschedule_count, created_by, created_at, updated_at;
    `;
    const insertRes = await client.query(insertInterviewSql, [
      applicationId,
      interviewerId,
      title,
      description,
      scheduledStartIso,
      scheduledEndIso,
      locationOrLink,
      callerUser.id,
    ]);
    const interview = insertRes.rows[0];

    // 4. Enforce pipeline state machine: only SCREENING -> INTERVIEW (never skip APPLIED -> INTERVIEW)
    if (appRow.current_stage === 'APPLIED') {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(400).json({
        success: false,
        error: {
          message: 'Application must move to SCREENING before scheduling an interview',
          statusCode: 400,
        },
      });
      return;
    }

    let stageUpdated = false;
    if (appRow.current_stage === 'SCREENING') {
      const prevStage = appRow.current_stage;
      await client.query(
        'UPDATE applications SET current_stage = $1, updated_at = NOW() WHERE id = $2;',
        ['INTERVIEW', applicationId]
      );

      await client.query(
        `INSERT INTO application_stage_history (application_id, from_stage, to_stage, changed_by, reason)
         VALUES ($1, $2, 'INTERVIEW', $3, 'Stage transitioned automatically upon scheduling interview');`,
        [applicationId, prevStage, callerUser.id]
      );
      stageUpdated = true;
    }

    await client.query('COMMIT');
    inTransaction = false;

    res.status(201).json({
      success: true,
      message: 'Interview scheduled successfully',
      interview: {
        id: interview.id,
        applicationId: interview.application_id,
        interviewerId: interview.interviewer_id,
        title: interview.title,
        description: interview.description,
        scheduledStart: interview.scheduled_start,
        scheduledEnd: interview.scheduled_end,
        locationOrLink: interview.location_or_link,
        status: interview.status,
        rescheduleCount: interview.reschedule_count,
        createdBy: interview.created_by,
        createdAt: interview.created_at,
        updatedAt: interview.updated_at,
      },
      data: {
        id: interview.id,
        applicationId: interview.application_id,
        interviewerId: interview.interviewer_id,
        title: interview.title,
        description: interview.description,
        scheduledStart: interview.scheduled_start,
        scheduledEnd: interview.scheduled_end,
        locationOrLink: interview.location_or_link,
        status: interview.status,
        rescheduleCount: interview.reschedule_count,
        stageUpdated,
      },
    });
  } catch (error: any) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error('[Schedule Interview Rollback Error]', rollbackErr);
      }
    }

    console.error('[Schedule Interview Error]', error);
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to schedule interview',
        statusCode: 500,
        details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
      },
    });
  } finally {
    client.release();
  }
}

/**
 * 2. GET /api/interviews
 * Retrieves interview events with strict tenant and candidate isolation.
 */
export async function listInterviews(req: Request, res: Response): Promise<void> {
  try {
    const callerRole = (req.user?.role || '').toUpperCase();
    const callerUid = req.user?.uid;

    if (!callerUid) {
      res.status(401).json({
        success: false,
        error: { message: 'Authentication required prior to listing interviews', statusCode: 401 },
      });
      return;
    }

    // Resolve caller user record
    const callerRes = await query(
      'SELECT id, role, company_id, is_active FROM users WHERE firebase_uid = $1 LIMIT 1;',
      [callerUid]
    );

    if (callerRes.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Caller user record not found in database', statusCode: 404 },
      });
      return;
    }

    const callerUser = callerRes.rows[0];
    if (callerUser.is_active === false) {
      res.status(403).json({
        success: false,
        error: { message: 'Caller user account is deactivated', statusCode: 403 },
      });
      return;
    }

    const conditions: string[] = [];
    const values: any[] = [];
    let paramIndex = 1;

    // 1. Enforce Role & Tenant Boundaries
    if (callerRole === 'CANDIDATE') {
      // Candidate Isolation: can only retrieve interviews for their own applications
      const profileRes = await query(
        'SELECT id FROM candidate_profiles WHERE user_id = $1 LIMIT 1;',
        [callerUser.id]
      );

      if (profileRes.rows.length === 0) {
        // No candidate profile yet -> returns empty array
        res.status(200).json({
          success: true,
          interviews: [],
          data: [],
        });
        return;
      }

      const candidateProfileId = profileRes.rows[0].id;
      conditions.push(`a.candidate_id = $${paramIndex++}`);
      values.push(candidateProfileId);
    } else if (callerRole === 'SUPER_ADMIN') {
      // Super admin: system-wide, optional company_id filter
      const companyFilter = req.query.company_id || req.query.companyId;
      if (typeof companyFilter === 'string' && UUID_REGEX.test(companyFilter)) {
        conditions.push(`j.company_id = $${paramIndex++}`);
        values.push(companyFilter);
      }
    } else {
      // HR, RECRUITER, ADMIN: strictly tenant-isolated to their assigned company
      const callerCompanyId = req.user?.companyId || callerUser.company_id;
      if (!callerCompanyId) {
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: User is not assigned to any organization', statusCode: 403 },
        });
        return;
      }

      conditions.push(`j.company_id = $${paramIndex++}`);
      values.push(callerCompanyId);
    }

    // 2. Optional query filters
    const statusFilter = req.query.status;
    if (typeof statusFilter === 'string' && ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'RESCHEDULED'].includes(statusFilter.toUpperCase())) {
      conditions.push(`i.status = $${paramIndex++}`);
      values.push(statusFilter.toUpperCase());
    }

    const appFilter = req.query.application_id || req.query.applicationId;
    if (typeof appFilter === 'string' && UUID_REGEX.test(appFilter)) {
      conditions.push(`i.application_id = $${paramIndex++}`);
      values.push(appFilter);
    }

    const interviewerFilter = req.query.interviewer_id || req.query.interviewerId;
    if (typeof interviewerFilter === 'string' && UUID_REGEX.test(interviewerFilter)) {
      conditions.push(`i.interviewer_id = $${paramIndex++}`);
      values.push(interviewerFilter);
    }

    const fromDateFilter = req.query.from || req.query.start_date;
    if (typeof fromDateFilter === 'string' && !isNaN(new Date(fromDateFilter).getTime())) {
      conditions.push(`i.scheduled_start >= $${paramIndex++}`);
      values.push(new Date(fromDateFilter).toISOString());
    }

    const toDateFilter = req.query.to || req.query.end_date;
    if (typeof toDateFilter === 'string' && !isNaN(new Date(toDateFilter).getTime())) {
      conditions.push(`i.scheduled_end <= $${paramIndex++}`);
      values.push(new Date(toDateFilter).toISOString());
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const listSql = `
      SELECT 
        i.id,
        i.application_id,
        i.interviewer_id,
        i.title,
        i.description,
        i.scheduled_start,
        i.scheduled_end,
        i.location_or_link,
        i.status,
        i.reschedule_count,
        i.created_by,
        i.created_at,
        i.updated_at,
        u_interviewer.full_name AS interviewer_name,
        u_interviewer.email AS interviewer_email,
        a.current_stage AS application_stage,
        a.candidate_id,
        u_candidate.full_name AS candidate_name,
        u_candidate.email AS candidate_email,
        j.id AS job_id,
        j.title AS job_title,
        j.department AS job_department,
        j.location AS job_location,
        j.company_id,
        c.name AS company_name,
        (SELECT COUNT(*)::int FROM interview_scorecards sc WHERE sc.interview_id = i.id) AS scorecard_count
      FROM interview_events i
      JOIN applications a ON i.application_id = a.id
      JOIN jobs j ON a.job_id = j.id
      JOIN companies c ON j.company_id = c.id
      LEFT JOIN users u_interviewer ON i.interviewer_id = u_interviewer.id
      LEFT JOIN candidate_profiles cp ON a.candidate_id = cp.id
      LEFT JOIN users u_candidate ON cp.user_id = u_candidate.id
      ${whereClause}
      ORDER BY i.scheduled_start ASC;
    `;

    const listRes = await query(listSql, values);

    const interviews = listRes.rows.map((row) => ({
      id: row.id,
      applicationId: row.application_id,
      interviewerId: row.interviewer_id,
      title: row.title,
      description: row.description,
      scheduledStart: row.scheduled_start,
      scheduledEnd: row.scheduled_end,
      locationOrLink: row.location_or_link,
      status: row.status,
      rescheduleCount: row.reschedule_count,
      scorecardCount: Number(row.scorecard_count ?? 0),
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      interviewer: row.interviewer_id
        ? {
            id: row.interviewer_id,
            fullName: row.interviewer_name || 'Assigned Interviewer',
            email: row.interviewer_email,
          }
        : null,
      application: {
        id: row.application_id,
        currentStage: row.application_stage,
        candidateId: row.candidate_id,
      },
      candidate: {
        id: row.candidate_id,
        fullName: row.candidate_name || 'Candidate',
        email: row.candidate_email,
      },
      job: {
        id: row.job_id,
        title: row.job_title,
        department: row.job_department,
        location: row.job_location,
        companyId: row.company_id,
        companyName: row.company_name,
      },
    }));

    res.status(200).json({
      success: true,
      interviews,
      data: interviews,
    });
  } catch (error: any) {
    console.error('[List Interviews Error]', error);
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve interviews',
        statusCode: 500,
        details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
      },
    });
  }
}

/**
 * 3. GET /api/interviews/interviewers
 * Returns active HR/interviewer staff users in the authenticated HR user's company
 */
export async function listInterviewers(req: Request, res: Response): Promise<void> {
  try {
    const callerUid = req.user?.uid;
    const callerRole = (req.user?.role || '').toUpperCase();

    if (!callerUid) {
      res.status(401).json({
        success: false,
        error: { message: 'Authentication required prior to listing interviewers', statusCode: 401 },
      });
      return;
    }

    let companyId = req.user?.companyId;
    if (!companyId) {
      const userRes = await query(
        `SELECT company_id FROM users WHERE firebase_uid = $1 LIMIT 1;`,
        [callerUid]
      );
      companyId = userRes.rows[0]?.company_id;
    }

    if ((callerRole === 'HR' || callerRole === 'RECRUITER') && !companyId) {
      res.status(403).json({
        success: false,
        error: { message: `${callerRole} staff must have an active company association`, statusCode: 403 },
      });
      return;
    }

    const querySql = companyId
      ? `SELECT id, full_name, email, role
         FROM users
         WHERE company_id = $1 AND role::text IN ('HR', 'ADMIN', 'INTERVIEWER', 'RECRUITER') AND is_active = TRUE
         ORDER BY full_name ASC;`
      : `SELECT id, full_name, email, role
         FROM users
         WHERE role::text IN ('HR', 'ADMIN', 'INTERVIEWER', 'RECRUITER') AND is_active = TRUE
         ORDER BY full_name ASC;`;

    const params = companyId ? [companyId] : [];
    const interviewersRes = await query(querySql, params);

    res.status(200).json({
      success: true,
      data: interviewersRes.rows.map((row) => ({
        id: row.id,
        name: row.full_name,
        email: row.email,
        role: row.role,
      })),
    });
  } catch (error: any) {
    console.error('[List Interviewers Error]', error);
    res.status(500).json({
      success: false,
      error: { message: 'Failed to retrieve available interviewers', statusCode: 500 },
    });
  }
}

/**
 * Zod validation schema for updating / rescheduling an interview
 */
export const updateInterviewSchema = z
  .object({
    status: z.enum(['SCHEDULED', 'RESCHEDULED', 'CANCELLED', 'COMPLETED']).optional(),
    scheduledStart: z.string().trim().optional(),
    scheduled_start: z.string().trim().optional(),
    scheduledEnd: z.string().trim().optional(),
    scheduled_end: z.string().trim().optional(),
    interviewerId: z.string().regex(UUID_REGEX, 'Invalid interviewer UUID format').optional(),
    interviewer_id: z.string().regex(UUID_REGEX, 'Invalid interviewer UUID format').optional(),
    locationOrLink: z.string().trim().max(2048).optional().nullable(),
    location_or_link: z.string().trim().max(2048).optional().nullable(),
    reason: z.string().trim().min(3, 'Reason must be at least 3 characters').max(1000).optional(),
  })
  .refine(
    (data) => {
      const rawStart = data.scheduledStart || data.scheduled_start;
      const rawEnd = data.scheduledEnd || data.scheduled_end;
      if (rawStart && rawEnd) {
        const start = new Date(rawStart);
        const end = new Date(rawEnd);
        return !isNaN(start.getTime()) && !isNaN(end.getTime()) && end.getTime() > start.getTime();
      }
      return true;
    },
    { message: 'scheduled_end must be strictly after scheduled_start', path: ['scheduled_end'] }
  );

/**
 * 4. PATCH /api/interviews/:id
 * Reschedules or cancels an interview with conflict checking and audit trail logging
 */
export async function updateInterview(req: Request, res: Response): Promise<void> {
  const { id } = req.params;

  if (!id || !UUID_REGEX.test(id)) {
    res.status(400).json({
      success: false,
      error: { message: 'Invalid interview UUID format', statusCode: 400 },
    });
    return;
  }

  const callerUid = req.user?.uid;
  const callerRole = (req.user?.role || '').toUpperCase();

  if (!callerUid) {
    res.status(401).json({
      success: false,
      error: { message: 'Authentication required prior to interview update', statusCode: 401 },
    });
    return;
  }

  if (callerRole === 'CANDIDATE') {
    res.status(403).json({
      success: false,
      error: { message: 'Forbidden: Candidates cannot reschedule or cancel interviews', statusCode: 403 },
    });
    return;
  }

  const client = await getClient();
  let inTransaction = false;

  try {
    // Resolve caller user and company
    const callerRes = await client.query(
      `SELECT id, company_id, role, is_active FROM users WHERE firebase_uid = $1 LIMIT 1;`,
      [callerUid]
    );

    if (callerRes.rows.length === 0 || !callerRes.rows[0].is_active) {
      res.status(403).json({
        success: false,
        error: { message: 'User account is inactive or not found', statusCode: 403 },
      });
      return;
    }

    const caller = callerRes.rows[0];
    const callerCompanyId = caller.company_id || req.user?.companyId;

    if ((callerRole === 'HR' || callerRole === 'RECRUITER') && !callerCompanyId) {
      res.status(403).json({
        success: false,
        error: { message: `${callerRole} staff must have an active company association`, statusCode: 403 },
      });
      return;
    }

    // Fetch existing interview
    const existingRes = await client.query(
      `SELECT i.*, j.company_id AS job_company_id
       FROM interview_events i
       JOIN applications a ON i.application_id = a.id
       JOIN jobs j ON a.job_id = j.id
       WHERE i.id = $1
       LIMIT 1;`,
      [id]
    );

    if (existingRes.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Interview event not found', statusCode: 404 },
      });
      return;
    }

    const existing = existingRes.rows[0];

    // Multi-tenant isolation check
    if (callerRole !== 'SUPER_ADMIN' && callerCompanyId !== existing.job_company_id) {
      res.status(403).json({
        success: false,
        error: { message: 'Forbidden: Cannot modify an interview requisition belonging to another organization', statusCode: 403 },
      });
      return;
    }

    // Terminal/Status Protection: Prevent modifying CANCELLED or COMPLETED interviews
    if (existing.status === 'CANCELLED') {
      res.status(400).json({
        success: false,
        error: { message: 'Cannot modify interview: This interview has already been cancelled', statusCode: 400 },
      });
      return;
    }

    if (existing.status === 'COMPLETED') {
      res.status(400).json({
        success: false,
        error: { message: 'Cannot modify interview: This interview has already been marked as completed', statusCode: 400 },
      });
      return;
    }

    const body = req.body;
    const requestedStatus = body.status;
    const rawStart = body.scheduledStart || body.scheduled_start;
    const rawEnd = body.scheduledEnd || body.scheduled_end;
    const rawInterviewer = body.interviewerId || body.interviewer_id;
    const rawLocation = body.locationOrLink !== undefined ? body.locationOrLink : body.location_or_link;
    const reason = body.reason || 'Interview update';

    await client.query('BEGIN');
    inTransaction = true;

    // Lock interview row
    await client.query(
      `SELECT id FROM interview_events WHERE id = $1 FOR UPDATE;`,
      [id]
    );

    let newStatus = existing.status;
    let newStart = existing.scheduled_start;
    let newEnd = existing.scheduled_end;
    let newInterviewerId = existing.interviewer_id;
    let newLocation = existing.location_or_link;
    let rescheduleIncrement = 0;

    // Handle cancellation
    if (requestedStatus === 'CANCELLED') {
      newStatus = 'CANCELLED';
    } else if (rawStart || rawEnd || rawInterviewer || requestedStatus === 'RESCHEDULED') {
      // Rescheduling
      newStatus = 'RESCHEDULED';
      rescheduleIncrement = 1;

      if (rawStart) {
        const parsedStart = new Date(rawStart);
        if (isNaN(parsedStart.getTime())) {
          await client.query('ROLLBACK');
          inTransaction = false;
          res.status(400).json({
            success: false,
            error: { message: 'Invalid scheduled_start timestamp', statusCode: 400 },
          });
          return;
        }
        newStart = parsedStart.toISOString();
      }
      if (rawEnd) {
        const parsedEnd = new Date(rawEnd);
        if (isNaN(parsedEnd.getTime())) {
          await client.query('ROLLBACK');
          inTransaction = false;
          res.status(400).json({
            success: false,
            error: { message: 'Invalid scheduled_end timestamp', statusCode: 400 },
          });
          return;
        }
        newEnd = parsedEnd.toISOString();
      }
      if (rawInterviewer) newInterviewerId = rawInterviewer;

      if (new Date(newEnd).getTime() <= new Date(newStart).getTime()) {
        await client.query('ROLLBACK');
        inTransaction = false;
        res.status(400).json({
          success: false,
          error: { message: 'scheduled_end must be strictly after scheduled_start', statusCode: 400 },
        });
        return;
      }

      // Lock interviewer schedule to prevent race conditions
      if (newInterviewerId) {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('interviewer_' || $1));`,
          [newInterviewerId]
        );

        // Conflict check excluding this interview
        const conflictRes = await client.query(
          `SELECT id, scheduled_start, scheduled_end
           FROM interview_events
           WHERE interviewer_id = $1
             AND id != $2
             AND status IN ('SCHEDULED', 'RESCHEDULED')
             AND scheduled_start < $4::timestamptz
             AND scheduled_end > $3::timestamptz
           LIMIT 1;`,
          [newInterviewerId, id, newStart, newEnd]
        );

        if (conflictRes.rows.length > 0) {
          await client.query('ROLLBACK');
          inTransaction = false;
          res.status(409).json({
            success: false,
            error: {
              message: 'Scheduling conflict: Interviewer already has an active interview in the requested time slot',
              statusCode: 409,
              code: 'INTERVIEW_SCHEDULE_CONFLICT',
            },
          });
          return;
        }
      }
    } else if (requestedStatus) {
      newStatus = requestedStatus;
    }

    if (rawLocation !== undefined) {
      newLocation = rawLocation;
    }

    // Update interview record
    const updateSql = `
      UPDATE interview_events
      SET
        status = $1,
        scheduled_start = $2,
        scheduled_end = $3,
        interviewer_id = $4,
        location_or_link = $5,
        reschedule_count = reschedule_count + $6,
        updated_at = NOW()
      WHERE id = $7
      RETURNING *;
    `;

    const updateRes = await client.query(updateSql, [
      newStatus,
      newStart,
      newEnd,
      newInterviewerId,
      newLocation,
      rescheduleIncrement,
      id,
    ]);

    const updated = updateRes.rows[0];

    // Explicit audit log insert
    await client.query(
      `INSERT INTO interview_audit_log (
        interview_id,
        action,
        actor_id,
        previous_start,
        new_start,
        previous_end,
        new_end,
        reason,
        metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
      [
        id,
        newStatus === 'CANCELLED' ? 'CANCELLED' : rescheduleIncrement > 0 ? 'RESCHEDULED' : 'SCHEDULED',
        caller.id,
        existing.scheduled_start,
        newStart,
        existing.scheduled_end,
        newEnd,
        reason,
        JSON.stringify({
          updated_by: caller.id,
          old_status: existing.status,
          new_status: newStatus,
        }),
      ]
    );

    await client.query('COMMIT');
    inTransaction = false;

    res.status(200).json({
      success: true,
      message: newStatus === 'CANCELLED' ? 'Interview cancelled successfully' : 'Interview updated successfully',
      interview: {
        id: updated.id,
        applicationId: updated.application_id,
        interviewerId: updated.interviewer_id,
        title: updated.title,
        status: updated.status,
        scheduledStart: updated.scheduled_start,
        scheduledEnd: updated.scheduled_end,
        locationOrLink: updated.location_or_link,
        rescheduleCount: updated.reschedule_count,
        updatedAt: updated.updated_at,
      },
    });
  } catch (error: any) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('[Update Interview Rollback Error]', rollbackError);
      }
    }
    console.error('[Update Interview Error]', error);
    res.status(500).json({
      success: false,
      error: { message: 'Failed to update interview', statusCode: 500 },
    });
  } finally {
    client.release();
  }
}

/**
 * Zod validation schema for submitting an evaluator scorecard
 */
export const submitScorecardSchema = z.object({
  rating: z.number().int().min(1, 'Rating must be between 1 and 5').max(5, 'Rating must be between 1 and 5'),
  recommendation: z.enum(['STRONG_HIRE', 'HIRE', 'NO_HIRE', 'STRONG_NO_HIRE'], {
    errorMap: () => ({ message: 'Recommendation must be one of STRONG_HIRE, HIRE, NO_HIRE, STRONG_NO_HIRE' }),
  }),
  strengths: z.string().trim().max(5000).optional().nullable(),
  concerns: z.string().trim().max(5000).optional().nullable(),
  confidentialNotes: z.string().trim().max(5000).optional().nullable(),
  confidential_notes: z.string().trim().max(5000).optional().nullable(),
});

/**
 * 5. POST /api/interviews/:id/feedback
 * Submits structured evaluator scorecard and marks interview as COMPLETED.
 * STRICTLY restricted to internal staff (CANDIDATES get 403 Forbidden).
 */
export async function submitScorecard(req: Request, res: Response): Promise<void> {
  const { id } = req.params;

  if (!id || !UUID_REGEX.test(id)) {
    res.status(400).json({
      success: false,
      error: { message: 'Invalid interview UUID format', statusCode: 400 },
    });
    return;
  }

  const callerUid = req.user?.uid;
  const callerRole = (req.user?.role || '').toUpperCase();

  if (!callerUid) {
    res.status(401).json({
      success: false,
      error: { message: 'Authentication required prior to scorecard submission', statusCode: 401 },
    });
    return;
  }

  // Candidate Role View Isolation
  if (callerRole === 'CANDIDATE') {
    res.status(403).json({
      success: false,
      error: { message: 'Forbidden: Candidates cannot submit evaluator scorecards', statusCode: 403 },
    });
    return;
  }

  const client = await getClient();
  let inTransaction = false;

  try {
    const callerRes = await client.query(
      `SELECT id, company_id, role, full_name, is_active FROM users WHERE firebase_uid = $1 LIMIT 1;`,
      [callerUid]
    );

    if (callerRes.rows.length === 0 || !callerRes.rows[0].is_active) {
      res.status(403).json({
        success: false,
        error: { message: 'User account is inactive or not found', statusCode: 403 },
      });
      return;
    }

    const caller = callerRes.rows[0];
    const callerCompanyId = caller.company_id || req.user?.companyId;

    if ((callerRole === 'HR' || callerRole === 'RECRUITER') && !callerCompanyId) {
      res.status(403).json({
        success: false,
        error: { message: `${callerRole} staff must have an active company association`, statusCode: 403 },
      });
      return;
    }

    // Verify interview existence and tenant
    const interviewRes = await client.query(
      `SELECT i.*, j.company_id AS job_company_id
       FROM interview_events i
       JOIN applications a ON i.application_id = a.id
       JOIN jobs j ON a.job_id = j.id
       WHERE i.id = $1
       LIMIT 1;`,
      [id]
    );

    if (interviewRes.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Interview event not found', statusCode: 404 },
      });
      return;
    }

    const interview = interviewRes.rows[0];

    if (callerRole !== 'SUPER_ADMIN' && callerCompanyId !== interview.job_company_id) {
      res.status(403).json({
        success: false,
        error: { message: 'Forbidden: You cannot evaluate an interview for another organization', statusCode: 403 },
      });
      return;
    }

    // Status Protection: Prohibit submitting feedback on CANCELLED interviews
    if (interview.status === 'CANCELLED') {
      res.status(400).json({
        success: false,
        error: { message: 'Cannot submit feedback: Cannot evaluate a cancelled interview', statusCode: 400 },
      });
      return;
    }

    const body = req.body;
    const rating = body.rating;
    const recommendation = body.recommendation;
    const strengths = body.strengths || null;
    const concerns = body.concerns || null;
    const confidentialNotes = body.confidentialNotes || body.confidential_notes || null;

    await client.query('BEGIN');
    inTransaction = true;

    // Upsert scorecard
    const scorecardSql = `
      INSERT INTO interview_scorecards (
        interview_id,
        evaluator_id,
        rating,
        recommendation,
        strengths,
        concerns,
        confidential_notes,
        created_at,
        updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
      ON CONFLICT (interview_id, evaluator_id) DO UPDATE SET
        rating = EXCLUDED.rating,
        recommendation = EXCLUDED.recommendation,
        strengths = EXCLUDED.strengths,
        concerns = EXCLUDED.concerns,
        confidential_notes = EXCLUDED.confidential_notes,
        updated_at = NOW()
      RETURNING *;
    `;

    const scorecardRes = await client.query(scorecardSql, [
      id,
      caller.id,
      rating,
      recommendation,
      strengths,
      concerns,
      confidentialNotes,
    ]);

    const scorecard = scorecardRes.rows[0];

    // Mark interview as COMPLETED if active
    if (interview.status !== 'COMPLETED') {
      await client.query(
        `UPDATE interview_events SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1;`,
        [id]
      );
    }

    // Insert audit log
    await client.query(
      `INSERT INTO interview_audit_log (
        interview_id,
        action,
        actor_id,
        reason,
        metadata
      ) VALUES ($1, 'SCORECARD_SUBMITTED', $2, $3, $4);`,
      [
        id,
        caller.id,
        `Scorecard submitted with recommendation: ${recommendation}`,
        JSON.stringify({
          rating,
          recommendation,
          evaluator_name: caller.full_name,
        }),
      ]
    );

    await client.query('COMMIT');
    inTransaction = false;

    res.status(201).json({
      success: true,
      message: 'Evaluator scorecard recorded successfully',
      scorecard: {
        id: scorecard.id,
        interviewId: scorecard.interview_id,
        evaluatorId: scorecard.evaluator_id,
        rating: scorecard.rating,
        recommendation: scorecard.recommendation,
        strengths: scorecard.strengths,
        concerns: scorecard.concerns,
        confidentialNotes: scorecard.confidential_notes,
        submittedAt: scorecard.created_at,
      },
    });
  } catch (error: any) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('[Submit Scorecard Rollback Error]', rollbackError);
      }
    }
    console.error('[Submit Scorecard Error]', error);
    res.status(500).json({
      success: false,
      error: { message: 'Failed to submit scorecard', statusCode: 500 },
    });
  } finally {
    client.release();
  }
}

/**
 * 6. GET /api/interviews/:id/feedback
 * Retrieves confidential evaluator scorecards for an interview.
 * Strictly forbidden for candidate accounts (403 Forbidden).
 */
export async function getScorecard(req: Request, res: Response): Promise<void> {
  const { id } = req.params;

  if (!id || !UUID_REGEX.test(id)) {
    res.status(400).json({
      success: false,
      error: { message: 'Invalid interview UUID format', statusCode: 400 },
    });
    return;
  }

  const callerUid = req.user?.uid;
  const callerRole = (req.user?.role || '').toUpperCase();

  if (!callerUid) {
    res.status(401).json({
      success: false,
      error: { message: 'Authentication required', statusCode: 401 },
    });
    return;
  }

  // STRICT CANDIDATE ROLE ISOLATION: Candidates must never see internal feedback
  if (callerRole === 'CANDIDATE') {
    res.status(403).json({
      success: false,
      error: {
        message: 'Forbidden: Confidential interview feedback is restricted to authorized hiring team members',
        statusCode: 403,
      },
    });
    return;
  }

  try {
    const callerRes = await query(
      `SELECT id, company_id, role, is_active FROM users WHERE firebase_uid = $1 LIMIT 1;`,
      [callerUid]
    );

    if (callerRes.rows.length === 0 || !callerRes.rows[0].is_active) {
      res.status(403).json({
        success: false,
        error: { message: 'User account is inactive or not found', statusCode: 403 },
      });
      return;
    }

    const caller = callerRes.rows[0];
    const callerCompanyId = caller.company_id || req.user?.companyId;

    // Verify interview existence and company match
    const interviewRes = await query(
      `SELECT i.id, j.company_id AS job_company_id
       FROM interview_events i
       JOIN applications a ON i.application_id = a.id
       JOIN jobs j ON a.job_id = j.id
       WHERE i.id = $1
       LIMIT 1;`,
      [id]
    );

    if (interviewRes.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Interview event not found', statusCode: 404 },
      });
      return;
    }

    const interview = interviewRes.rows[0];

    if (callerRole !== 'SUPER_ADMIN' && callerCompanyId !== interview.job_company_id) {
      res.status(403).json({
        success: false,
        error: { message: 'Forbidden: Cannot access scorecard for another organization', statusCode: 403 },
      });
      return;
    }

    const scorecardsRes = await query(
      `SELECT s.*, u.full_name AS evaluator_name, u.email AS evaluator_email
       FROM interview_scorecards s
       JOIN users u ON s.evaluator_id = u.id
       WHERE s.interview_id = $1
       ORDER BY s.created_at ASC;`,
      [id]
    );

    res.status(200).json({
      success: true,
      scorecards: scorecardsRes.rows.map((row) => ({
        id: row.id,
        interviewId: row.interview_id,
        evaluatorId: row.evaluator_id,
        evaluatorName: row.evaluator_name,
        evaluatorEmail: row.evaluator_email,
        rating: row.rating,
        recommendation: row.recommendation,
        strengths: row.strengths,
        concerns: row.concerns,
        confidentialNotes: row.confidential_notes,
        submittedAt: row.created_at,
      })),
    });
  } catch (error: any) {
    console.error('[Get Scorecard Error]', error);
    res.status(500).json({
      success: false,
      error: { message: 'Failed to retrieve scorecards', statusCode: 500 },
    });
  }
}

