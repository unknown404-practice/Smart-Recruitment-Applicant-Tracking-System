import { Request, Response } from 'express';
import { z } from 'zod';
import { query, getClient } from '../config/database';
import { generateOfferLetterHtml } from '../services/offerTemplateService';
import { validateStageTransition } from '../services/stageMachine';
import { sendNotification } from '../services/notificationService';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sendSanitizedOfferError(res: Response, error: any, fallbackMessage: string): void {
  const statusCode = Number(error?.statusCode) || 500;
  const isProd = process.env.NODE_ENV === 'production';
  const safeMessage =
    statusCode < 500 || !isProd ? error?.message || fallbackMessage : fallbackMessage;
  res.status(statusCode).json({
    success: false,
    error: {
      message: safeMessage,
      statusCode,
    },
  });
}

async function safeRollback(client: any, inTransaction: boolean): Promise<void> {
  if (!inTransaction) return;
  try {
    await client.query('ROLLBACK');
  } catch (rbErr) {
    console.error('[OfferController] Rollback error:', rbErr);
  }
}

/**
 * Zod validation schema for creating a draft offer
 * Supports both snake_case and camelCase aliases
 */
export const createOfferSchema = z
  .object({
    application_id: z.string().regex(UUID_REGEX, 'Invalid application UUID format').optional(),
    applicationId: z.string().regex(UUID_REGEX, 'Invalid application UUID format').optional(),
    salary_amount: z.union([z.number(), z.string()]).optional(),
    salaryAmount: z.union([z.number(), z.string()]).optional(),
    currency: z.string().trim().min(3, 'Currency must be at least 3 characters').max(10).optional(),
    start_date: z.string().trim().optional(),
    startDate: z.string().trim().optional(),
    expires_at: z.string().trim().optional().nullable(),
    expiresAt: z.string().trim().optional().nullable(),
  })
  .refine(
    (data) => Boolean(data.application_id || data.applicationId),
    { message: 'application_id is required', path: ['application_id'] }
  )
  .refine(
    (data) => data.salary_amount !== undefined || data.salaryAmount !== undefined,
    { message: 'salary_amount is required', path: ['salary_amount'] }
  )
  .refine(
    (data) => {
      const rawSalary = data.salary_amount !== undefined ? data.salary_amount : data.salaryAmount;
      const num = typeof rawSalary === 'number' ? rawSalary : parseFloat(String(rawSalary));
      return !isNaN(num) && num > 0;
    },
    { message: 'salary_amount must be a positive number', path: ['salary_amount'] }
  )
  .refine(
    (data) => Boolean(data.start_date || data.startDate),
    { message: 'start_date is required', path: ['start_date'] }
  )
  .refine(
    (data) => {
      const rawDate = data.start_date || data.startDate;
      if (!rawDate) return false;
      const d = new Date(rawDate);
      return !isNaN(d.getTime());
    },
    { message: 'start_date must be a valid date', path: ['start_date'] }
  )
  .refine(
    (data) => {
      const rawExpires = data.expires_at !== undefined ? data.expires_at : data.expiresAt;
      if (!rawExpires) return true;
      const d = new Date(rawExpires);
      return !isNaN(d.getTime());
    },
    { message: 'expires_at must be a valid date if provided', path: ['expires_at'] }
  );

/**
 * Zod validation schema for responding to an offer (ACCEPT or DECLINE)
 */
export const respondOfferSchema = z
  .object({
    action: z.string().trim().optional(),
    response: z.string().trim().optional(),
    acceptedTerms: z.boolean().optional(),
    reason: z.string().trim().max(1000).optional(),
    decline_reason: z.string().trim().max(1000).optional(),
    declined_reason: z.string().trim().max(1000).optional(),
    declinedReason: z.string().trim().max(1000).optional(),
    signature: z.string().trim().max(255).optional(),
  })
  .refine(
    (data) => {
      const raw = data.action || data.response;
      if (!raw) return false;
      const upper = raw.trim().toUpperCase();
      return (
        upper === 'ACCEPT' ||
        upper === 'ACCEPTED' ||
        upper === 'DECLINE' ||
        upper === 'DECLINED'
      );
    },
    {
      message: 'Action must be either ACCEPT or DECLINE',
      path: ['action'],
    }
  );

/**
 * 1. POST /api/offers
 * Creates or saves a draft offer with HTML snapshot and unique active offer constraint enforcement.
 * Role: HR, ADMIN, SUPER_ADMIN
 */
export async function createDraftOffer(req: Request, res: Response): Promise<void> {
  try {
    const callerUid = req.user?.uid;
    const callerRole = (req.user?.role || '').toUpperCase();

    if (!callerUid) {
      res.status(401).json({
        success: false,
        error: { message: 'Authentication required prior to creating offer', statusCode: 401 },
      });
      return;
    }

    if (callerRole === 'CANDIDATE') {
      res.status(403).json({
        success: false,
        error: { message: 'Forbidden: Candidates are not permitted to create offers', statusCode: 403 },
      });
      return;
    }

    // Resolve caller user in database
    const callerRes = await query(
      'SELECT id, role, company_id, is_active FROM users WHERE firebase_uid = $1 LIMIT 1;',
      [callerUid]
    );

    if (callerRes.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Authenticated user record not found in database', statusCode: 404 },
      });
      return;
    }

    const callerUser = callerRes.rows[0];
    if (callerUser.is_active === false) {
      res.status(403).json({
        success: false,
        error: { message: 'User account is deactivated', statusCode: 403 },
      });
      return;
    }

    const applicationId = req.body.application_id || req.body.applicationId;
    const rawSalary = req.body.salary_amount !== undefined ? req.body.salary_amount : req.body.salaryAmount;
    const salaryAmount = typeof rawSalary === 'number' ? rawSalary : parseFloat(String(rawSalary));
    const currency = (req.body.currency || 'USD').trim().toUpperCase();
    const rawStartDate = req.body.start_date || req.body.startDate;
    const rawExpiresAt = req.body.expires_at !== undefined ? req.body.expires_at : req.body.expiresAt;

    if (!applicationId || !UUID_REGEX.test(applicationId)) {
      res.status(400).json({
        success: false,
        error: { message: 'Invalid application UUID format', statusCode: 400 },
      });
      return;
    }

    const startDateObj = new Date(rawStartDate);
    if (isNaN(startDateObj.getTime())) {
      res.status(400).json({
        success: false,
        error: { message: 'Invalid start_date format', statusCode: 400 },
      });
      return;
    }

    let expiresAtIso: string | null = null;
    if (rawExpiresAt) {
      const expDateObj = new Date(rawExpiresAt);
      if (isNaN(expDateObj.getTime())) {
        res.status(400).json({
          success: false,
          error: { message: 'Invalid expires_at format', statusCode: 400 },
        });
        return;
      }
      expiresAtIso = expDateObj.toISOString();
    }

    // Fetch target application, job, company, and candidate profile
    const appQuery = `
      SELECT 
        a.id,
        a.current_stage,
        a.candidate_id,
        j.id AS job_id,
        j.title AS job_title,
        j.company_id AS job_company_id,
        c.name AS company_name,
        u.id AS candidate_user_id,
        u.full_name AS candidate_name,
        u.email AS candidate_email
      FROM applications a
      JOIN jobs j ON a.job_id = j.id
      JOIN companies c ON j.company_id = c.id
      JOIN candidate_profiles cp ON a.candidate_id = cp.id
      JOIN users u ON cp.user_id = u.id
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

    // Multi-tenant isolation: fail closed
    const isSuperAdmin = callerRole === 'SUPER_ADMIN';
    const callerCompanyId = req.user?.companyId || callerUser.company_id;

    if (callerRole === 'HR') {
      if (!callerCompanyId) {
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: HR user has no assigned company', statusCode: 403 },
        });
        return;
      }
      if (callerCompanyId !== appRow.job_company_id) {
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: Application does not belong to your organization', statusCode: 403 },
        });
        return;
      }
    } else if (callerRole === 'ADMIN' && !isSuperAdmin) {
      if (callerCompanyId && callerCompanyId !== appRow.job_company_id) {
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: Application does not belong to your organization', statusCode: 403 },
        });
        return;
      }
    }

    // Pipeline stage verification: Application must be in SELECTED or OFFERED
    if (appRow.current_stage !== 'SELECTED' && appRow.current_stage !== 'OFFERED') {
      res.status(400).json({
        success: false,
        error: {
          message: `Cannot create an offer for an application in '${appRow.current_stage}' stage. Application must be in SELECTED or OFFERED stage.`,
          statusCode: 400,
        },
      });
      return;
    }

    // Generate immutable HTML offer letter snapshot with XSS protection
    const offerLetterHtml = generateOfferLetterHtml({
      candidateName: appRow.candidate_name,
      candidateEmail: appRow.candidate_email,
      jobTitle: appRow.job_title,
      companyName: appRow.company_name,
      salaryAmount,
      currency,
      startDate: startDateObj,
      expiresAt: expiresAtIso,
    });

    // Insert draft offer record into database
    const insertSql = `
      INSERT INTO offer_records (
        application_id,
        salary_amount,
        currency,
        start_date,
        offer_letter_html,
        status,
        expires_at,
        created_by
      )
      VALUES ($1, $2, $3, $4, $5, 'DRAFT', $6, $7)
      RETURNING 
        id,
        application_id,
        salary_amount,
        currency,
        start_date,
        offer_letter_html,
        status,
        issued_at,
        responded_at,
        expires_at,
        created_by,
        created_at,
        updated_at;
    `;

    try {
      const insertRes = await query(insertSql, [
        applicationId,
        salaryAmount,
        currency,
        startDateObj.toISOString().split('T')[0],
        offerLetterHtml,
        expiresAtIso,
        callerUser.id,
      ]);

      const offer = insertRes.rows[0];

      const formattedOffer = {
        id: offer.id,
        applicationId: offer.application_id,
        application_id: offer.application_id,
        salaryAmount: Number(offer.salary_amount),
        salary_amount: Number(offer.salary_amount),
        currency: offer.currency,
        startDate: offer.start_date,
        start_date: offer.start_date,
        status: offer.status,
        offerLetterHtml: offer.offer_letter_html,
        offer_letter_html: offer.offer_letter_html,
        issuedAt: offer.issued_at,
        issued_at: offer.issued_at,
        respondedAt: offer.responded_at,
        responded_at: offer.responded_at,
        expiresAt: offer.expires_at,
        expires_at: offer.expires_at,
        createdBy: offer.created_by,
        created_by: offer.created_by,
        createdAt: offer.created_at,
        created_at: offer.created_at,
        updatedAt: offer.updated_at,
        updated_at: offer.updated_at,
      };

      res.status(201).json({
        success: true,
        message: 'Draft offer created successfully',
        data: formattedOffer,
        offer: formattedOffer,
      });
    } catch (insertError: any) {
      if (insertError.code === '23505') {
        res.status(409).json({
          success: false,
          error: {
            message: 'An active offer (DRAFT or ISSUED) already exists for this application.',
            statusCode: 409,
          },
        });
        return;
      }
      throw insertError;
    }
  } catch (error: any) {
    sendSanitizedOfferError(res, error, 'Internal server error while creating draft offer');
  }
}

/**
 * PATCH/PUT /api/offers/:id
 * Updates an existing DRAFT offer (salary, currency, start_date, expires_at, template HTML) (FE-02).
 */
export async function updateDraftOffer(req: Request, res: Response): Promise<void> {
  try {
    const { id } = req.params;
    const callerUid = req.user?.uid;
    const callerRole = (req.user?.role || '').toUpperCase();

    if (!callerUid) {
      res.status(401).json({
        success: false,
        error: { message: 'Authentication required', statusCode: 401 },
      });
      return;
    }
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({
        success: false,
        error: { message: 'Invalid offer UUID format', statusCode: 400 },
      });
      return;
    }

    const existingRes = await query(
      `SELECT o.*, j.company_id AS job_company_id, j.title AS job_title, c.name AS company_name,
              u.full_name AS candidate_name
       FROM offer_records o
       JOIN applications a ON o.application_id = a.id
       JOIN jobs j ON a.job_id = j.id
       JOIN companies c ON j.company_id = c.id
       JOIN candidate_profiles cp ON a.candidate_id = cp.id
       JOIN users u ON cp.user_id = u.id
       WHERE o.id = $1
       LIMIT 1;`,
      [id]
    );

    if (existingRes.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Offer record not found', statusCode: 404 },
      });
      return;
    }

    const offerRow = existingRes.rows[0];
    if (offerRow.status !== 'DRAFT') {
      res.status(400).json({
        success: false,
        error: { message: 'Only DRAFT offers can be edited', statusCode: 400 },
      });
      return;
    }

    if (callerRole !== 'SUPER_ADMIN') {
      let callerCompanyId = req.user?.companyId;
      if (!callerCompanyId) {
        const uRes = await query('SELECT company_id FROM users WHERE firebase_uid = $1 LIMIT 1;', [
          callerUid,
        ]);
        callerCompanyId = uRes.rows[0]?.company_id || null;
      }
      if (!callerCompanyId || callerCompanyId !== offerRow.job_company_id) {
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: Offer belongs to another organization', statusCode: 403 },
        });
        return;
      }
    }

    const rawSalary = req.body.salary_amount ?? req.body.salaryAmount ?? offerRow.salary_amount;
    const numericSalary = typeof rawSalary === 'string' ? parseFloat(rawSalary) : Number(rawSalary);
    if (!Number.isFinite(numericSalary) || numericSalary <= 0) {
      res.status(400).json({
        success: false,
        error: { message: 'Salary amount must be a positive number', statusCode: 400 },
      });
      return;
    }

    const currency = String(req.body.currency || offerRow.currency || 'USD').trim().toUpperCase();
    const startDate = String(req.body.start_date || req.body.startDate || offerRow.start_date).trim();
    const expiresAt =
      req.body.expires_at !== undefined
        ? req.body.expires_at
        : req.body.expiresAt !== undefined
        ? req.body.expiresAt
        : offerRow.expires_at;

    const htmlBody =
      typeof req.body.offer_letter_html === 'string' && req.body.offer_letter_html.trim().length > 0
        ? req.body.offer_letter_html
        : typeof req.body.offerLetterHtml === 'string' && req.body.offerLetterHtml.trim().length > 0
        ? req.body.offerLetterHtml
        : await generateOfferLetterHtml({
            candidateName: offerRow.candidate_name,
            jobTitle: offerRow.job_title,
            companyName: offerRow.company_name,
            salaryAmount: numericSalary,
            currency,
            startDate,
            expiresAt,
          });

    const updateRes = await query(
      `UPDATE offer_records
       SET salary_amount = $1,
           currency = $2,
           start_date = $3,
           expires_at = $4,
           offer_letter_html = $5,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $6
       RETURNING *;`,
      [numericSalary, currency, startDate, expiresAt || null, htmlBody, id]
    );

    res.status(200).json({
      success: true,
      message: 'Draft offer updated successfully',
      offer: updateRes.rows[0],
      data: updateRes.rows[0],
    });
  } catch (error: any) {
    sendSanitizedOfferError(res, error, 'Internal server error while updating draft offer');
  }
}

/**
 * 2. PATCH /api/offers/:id/issue
 * Issues an offer in a single ACID transaction with row-level locking on application,
 * stage transition to OFFERED, stage history recording, and pending notification queueing.
 * Role: HR, ADMIN, SUPER_ADMIN
 */
export async function issueOffer(req: Request, res: Response): Promise<void> {
  const client = await getClient();
  let inTransaction = false;

  try {
    const callerUid = req.user?.uid;
    const callerRole = (req.user?.role || '').toUpperCase();

    if (!callerUid) {
      res.status(401).json({
        success: false,
        error: { message: 'Authentication required prior to issuing offer', statusCode: 401 },
      });
      return;
    }

    if (callerRole === 'CANDIDATE') {
      res.status(403).json({
        success: false,
        error: { message: 'Forbidden: Candidates are not permitted to issue offers', statusCode: 403 },
      });
      return;
    }

    const { id } = req.params;
    if (!id || !UUID_REGEX.test(id)) {
      res.status(400).json({
        success: false,
        error: { message: 'Invalid offer UUID format', statusCode: 400 },
      });
      return;
    }

    // Resolve caller user in database
    const callerRes = await query(
      'SELECT id, role, company_id, is_active FROM users WHERE firebase_uid = $1 LIMIT 1;',
      [callerUid]
    );

    if (callerRes.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Authenticated user record not found in database', statusCode: 404 },
      });
      return;
    }

    const callerUser = callerRes.rows[0];
    if (callerUser.is_active === false) {
      res.status(403).json({
        success: false,
        error: { message: 'User account is deactivated', statusCode: 403 },
      });
      return;
    }

    // Begin ACID transaction
    await client.query('BEGIN');
    inTransaction = true;

    // Lock application row and retrieve offer details
    const lockAndFetchSql = `
      SELECT 
        o.id,
        o.application_id,
        o.salary_amount,
        o.currency,
        o.start_date,
        o.offer_letter_html,
        o.status,
        o.issued_at,
        o.responded_at,
        o.expires_at,
        o.created_by,
        o.created_at,
        o.updated_at,
        a.current_stage,
        a.candidate_id,
        j.id AS job_id,
        j.title AS job_title,
        j.company_id AS job_company_id,
        c.name AS company_name,
        u.id AS candidate_user_id,
        u.full_name AS candidate_name,
        u.email AS candidate_email
      FROM offer_records o
      JOIN applications a ON o.application_id = a.id
      JOIN jobs j ON a.job_id = j.id
      JOIN companies c ON j.company_id = c.id
      JOIN candidate_profiles cp ON a.candidate_id = cp.id
      JOIN users u ON cp.user_id = u.id
      WHERE o.id = $1
      FOR UPDATE OF a;
    `;

    const offerRes = await client.query(lockAndFetchSql, [id]);

    if (offerRes.rows.length === 0) {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(404).json({
        success: false,
        error: { message: 'Offer not found', statusCode: 404 },
      });
      return;
    }

    const offerRow = offerRes.rows[0];

    // Multi-tenant check
    const isSuperAdmin = callerRole === 'SUPER_ADMIN';
    const callerCompanyId = req.user?.companyId || callerUser.company_id;

    if (callerRole === 'HR') {
      if (!callerCompanyId) {
        await client.query('ROLLBACK');
        inTransaction = false;
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: HR user has no assigned company', statusCode: 403 },
        });
        return;
      }
      if (callerCompanyId !== offerRow.job_company_id) {
        await client.query('ROLLBACK');
        inTransaction = false;
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: Offer does not belong to your organization', statusCode: 403 },
        });
        return;
      }
    } else if (callerRole === 'ADMIN' && !isSuperAdmin) {
      if (callerCompanyId && callerCompanyId !== offerRow.job_company_id) {
        await client.query('ROLLBACK');
        inTransaction = false;
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: Offer does not belong to your organization', statusCode: 403 },
        });
        return;
      }
    }

    // Verify offer status is DRAFT
    if (offerRow.status === 'ISSUED') {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(400).json({
        success: false,
        error: { message: 'Offer has already been issued', statusCode: 400 },
      });
      return;
    }

    if (offerRow.status !== 'DRAFT') {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(400).json({
        success: false,
        error: {
          message: `Cannot issue offer: Offer is in '${offerRow.status}' status. Only DRAFT offers can be issued`,
          statusCode: 400,
        },
      });
      return;
    }

    // Verify application stage is SELECTED or OFFERED
    if (offerRow.current_stage !== 'SELECTED' && offerRow.current_stage !== 'OFFERED') {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(400).json({
        success: false,
        error: {
          message: `Cannot issue offer: Application is in '${offerRow.current_stage}' stage. It must be in SELECTED or OFFERED stage.`,
          statusCode: 400,
        },
      });
      return;
    }

    let finalApplicationStage = offerRow.current_stage;

    // If SELECTED, transition to OFFERED with immutable audit log
    if (offerRow.current_stage === 'SELECTED') {
      const transitionReason = 'Formal offer issued';
      const stageValidation = validateStageTransition('SELECTED', 'OFFERED', transitionReason);
      if (!stageValidation.valid) {
        await client.query('ROLLBACK');
        inTransaction = false;
        res.status(400).json({
          success: false,
          error: { message: stageValidation.error || 'Invalid stage transition', statusCode: 400 },
        });
        return;
      }

      await client.query(
        `UPDATE applications SET current_stage = 'OFFERED', updated_at = CURRENT_TIMESTAMP WHERE id = $1;`,
        [offerRow.application_id]
      );

      await client.query(
        `INSERT INTO application_stage_history (application_id, from_stage, to_stage, changed_by, reason)
         VALUES ($1, 'SELECTED', 'OFFERED', $2, $3);`,
        [offerRow.application_id, callerUser.id, transitionReason]
      );

      finalApplicationStage = 'OFFERED';
    }
    // If already OFFERED, retain stage without fake transition

    // Update offer_records to status ISSUED
    const updateOfferSql = `
      UPDATE offer_records
      SET status = 'ISSUED', issued_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
      RETURNING 
        id,
        application_id,
        salary_amount,
        currency,
        start_date,
        offer_letter_html,
        status,
        issued_at,
        responded_at,
        expires_at,
        created_by,
        created_at,
        updated_at;
    `;
    const updateRes = await client.query(updateOfferSql, [id]);
    const updatedOffer = updateRes.rows[0];

    // Insert pending notification event into notification_events table
    const notificationSubject = `Official Offer of Employment - ${offerRow.job_title} at ${offerRow.company_name}`;
    const notificationBody = `Congratulations ${offerRow.candidate_name}! You have received an official employment offer for the position of ${offerRow.job_title} at ${offerRow.company_name}. Please log in to your candidate portal to view and sign your offer letter.`;

    await client.query(
      `INSERT INTO notification_events (
        recipient_user_id,
        channel,
        event_type,
        subject,
        content_body,
        status
      )
      VALUES ($1, 'EMAIL', 'OFFER_ISSUED', $2, $3, 'PENDING');`,
      [offerRow.candidate_user_id, notificationSubject, notificationBody]
    );

    // Commit transaction
    await client.query('COMMIT');
    inTransaction = false;

    const formattedOffer = {
      id: updatedOffer.id,
      applicationId: updatedOffer.application_id,
      application_id: updatedOffer.application_id,
      salaryAmount: Number(updatedOffer.salary_amount),
      salary_amount: Number(updatedOffer.salary_amount),
      currency: updatedOffer.currency,
      startDate: updatedOffer.start_date,
      start_date: updatedOffer.start_date,
      status: updatedOffer.status,
      offerLetterHtml: updatedOffer.offer_letter_html,
      offer_letter_html: updatedOffer.offer_letter_html,
      issuedAt: updatedOffer.issued_at,
      issued_at: updatedOffer.issued_at,
      respondedAt: updatedOffer.responded_at,
      responded_at: updatedOffer.responded_at,
      expiresAt: updatedOffer.expires_at,
      expires_at: updatedOffer.expires_at,
      createdBy: updatedOffer.created_by,
      created_by: updatedOffer.created_by,
      createdAt: updatedOffer.created_at,
      created_at: updatedOffer.created_at,
      updatedAt: updatedOffer.updated_at,
      updated_at: updatedOffer.updated_at,
    };

    res.status(200).json({
      success: true,
      message: 'Offer issued successfully',
      data: {
        offer: formattedOffer,
        applicationStage: finalApplicationStage,
        notificationQueued: true,
      },
      offer: formattedOffer,
    });
  } catch (error: any) {
    await safeRollback(client, inTransaction);
    sendSanitizedOfferError(res, error, 'Internal server error while issuing offer');
  } finally {
    client.release();
  }
}

/**
 * 3. GET /api/offers/:id
 * Retrieves offer metadata and the immutable stored offer_letter_html snapshot.
 * Access Control:
 * - Candidate: Can only view offers for their own application
 * - HR: Can only view offers belonging to their organization
 * - ADMIN / SUPER_ADMIN: Permitted with organizational scoping
 */
export async function getOfferById(req: Request, res: Response): Promise<void> {
  try {
    const callerUid = req.user?.uid;
    const callerRole = (req.user?.role || '').toUpperCase();

    if (!callerUid) {
      res.status(401).json({
        success: false,
        error: { message: 'Authentication required prior to retrieving offer', statusCode: 401 },
      });
      return;
    }

    const { id } = req.params;
    if (!id || !UUID_REGEX.test(id)) {
      res.status(400).json({
        success: false,
        error: { message: 'Invalid offer UUID format', statusCode: 400 },
      });
      return;
    }

    const sql = `
      SELECT 
        o.id,
        o.application_id,
        o.salary_amount,
        o.currency,
        o.start_date,
        o.offer_letter_html,
        o.status,
        o.issued_at,
        o.responded_at,
        o.expires_at,
        o.created_by,
        o.created_at,
        o.updated_at,
        a.current_stage,
        a.candidate_id,
        j.id AS job_id,
        j.title AS job_title,
        j.company_id AS job_company_id,
        c.name AS company_name,
        u.firebase_uid AS candidate_firebase_uid,
        u.id AS candidate_user_id
      FROM offer_records o
      JOIN applications a ON o.application_id = a.id
      JOIN jobs j ON a.job_id = j.id
      JOIN companies c ON j.company_id = c.id
      JOIN candidate_profiles cp ON a.candidate_id = cp.id
      JOIN users u ON cp.user_id = u.id
      WHERE o.id = $1
      LIMIT 1;
    `;

    const result = await query(sql, [id]);

    if (result.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { message: 'Offer not found', statusCode: 404 },
      });
      return;
    }

    const offerRow = result.rows[0];

    // Authorization & Multi-tenant boundary checks
    if (callerRole === 'CANDIDATE') {
      if (offerRow.candidate_firebase_uid !== callerUid) {
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: You do not have permission to access this offer', statusCode: 403 },
        });
        return;
      }
    } else if (callerRole === 'HR' || callerRole === 'RECRUITER') {
      let hrCompanyId = req.user?.companyId;
      if (!hrCompanyId && callerUid) {
        const userRes = await query('SELECT company_id FROM users WHERE firebase_uid = $1 LIMIT 1;', [callerUid]);
        hrCompanyId = userRes.rows[0]?.company_id || null;
      }
      if (!hrCompanyId || !offerRow.job_company_id || hrCompanyId !== offerRow.job_company_id) {
        res.status(403).json({
          success: false,
          error: {
            message: 'Forbidden: You do not have permission to access offers for another organization',
            statusCode: 403,
          },
        });
        return;
      }
    } else if (callerRole === 'ADMIN') {
      let adminCompanyId = req.user?.companyId;
      if (!adminCompanyId && callerUid) {
        const userRes = await query('SELECT company_id FROM users WHERE firebase_uid = $1 LIMIT 1;', [callerUid]);
        adminCompanyId = userRes.rows[0]?.company_id || null;
      }
      if (adminCompanyId && offerRow.job_company_id && adminCompanyId !== offerRow.job_company_id) {
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: Offer does not belong to your organization', statusCode: 403 },
        });
        return;
      }
    } else if (callerRole !== 'SUPER_ADMIN') {
      res.status(403).json({
        success: false,
        error: { message: 'Forbidden: Unauthorized role', statusCode: 403 },
      });
      return;
    }

    const formattedOffer = {
      id: offerRow.id,
      applicationId: offerRow.application_id,
      application_id: offerRow.application_id,
      salaryAmount: Number(offerRow.salary_amount),
      salary_amount: Number(offerRow.salary_amount),
      currency: offerRow.currency,
      startDate: offerRow.start_date,
      start_date: offerRow.start_date,
      status: offerRow.status,
      offerLetterHtml: offerRow.offer_letter_html,
      offer_letter_html: offerRow.offer_letter_html,
      issuedAt: offerRow.issued_at,
      issued_at: offerRow.issued_at,
      respondedAt: offerRow.responded_at,
      responded_at: offerRow.responded_at,
      expiresAt: offerRow.expires_at,
      expires_at: offerRow.expires_at,
      createdBy: offerRow.created_by,
      created_by: offerRow.created_by,
      createdAt: offerRow.created_at,
      created_at: offerRow.created_at,
      updatedAt: offerRow.updated_at,
      updated_at: offerRow.updated_at,
      jobTitle: offerRow.job_title,
      companyName: offerRow.company_name,
    };

    res.status(200).json({
      success: true,
      data: formattedOffer,
      offer: formattedOffer,
    });
  } catch (error: any) {
    sendSanitizedOfferError(res, error, 'Internal server error while retrieving offer');
  }
}

/**
 * 4. GET /api/offers
 * Lists offers for the caller's organization (HR/ADMIN) or candidate.
 */
export async function listOffers(req: Request, res: Response): Promise<void> {
  try {
    const callerUid = req.user?.uid;
    const callerRole = (req.user?.role || '').toUpperCase();

    if (!callerUid) {
      res.status(401).json({
        success: false,
        error: { message: 'Authentication required prior to listing offers', statusCode: 401 },
      });
      return;
    }

    let sql = `
      SELECT 
        o.id,
        o.application_id,
        o.salary_amount,
        o.currency,
        o.start_date,
        o.offer_letter_html,
        o.status,
        o.issued_at,
        o.expires_at,
        o.created_at,
        u.full_name AS candidate_name,
        u.email AS candidate_email,
        j.title AS job_title,
        c.name AS company_name
      FROM offer_records o
      JOIN applications a ON o.application_id = a.id
      JOIN jobs j ON a.job_id = j.id
      JOIN companies c ON j.company_id = c.id
      JOIN candidate_profiles cp ON a.candidate_id = cp.id
      JOIN users u ON cp.user_id = u.id
    `;
    const params: any[] = [];

    if (callerRole === 'CANDIDATE') {
      sql += " WHERE u.firebase_uid = $1 AND o.status != 'DRAFT' ORDER BY o.created_at DESC";
      params.push(callerUid);
    } else if (callerRole === 'HR' || callerRole === 'RECRUITER') {
      let hrCompanyId = req.user?.companyId;
      if (!hrCompanyId) {
        const userRes = await query('SELECT company_id FROM users WHERE firebase_uid = $1 LIMIT 1;', [callerUid]);
        hrCompanyId = userRes.rows[0]?.company_id || null;
      }
      if (!hrCompanyId) {
        res.status(200).json({ success: true, data: [] });
        return;
      }
      sql += ' WHERE j.company_id = $1 ORDER BY o.created_at DESC';
      params.push(hrCompanyId);
    } else if (callerRole === 'ADMIN') {
      let adminCompanyId = req.user?.companyId;
      if (!adminCompanyId) {
        const userRes = await query('SELECT company_id FROM users WHERE firebase_uid = $1 LIMIT 1;', [callerUid]);
        adminCompanyId = userRes.rows[0]?.company_id || null;
      }
      if (!adminCompanyId) {
        res.status(403).json({
          success: false,
          error: { message: 'Forbidden: ADMIN user has no assigned company', statusCode: 403 },
        });
        return;
      }
      sql += ' WHERE j.company_id = $1 ORDER BY o.created_at DESC';
      params.push(adminCompanyId);
    } else if (callerRole === 'SUPER_ADMIN') {
      sql += ' ORDER BY o.created_at DESC';
    } else {
      res.status(403).json({
        success: false,
        error: { message: 'Forbidden: Unauthorized role', statusCode: 403 },
      });
      return;
    }

    const result = await query(sql, params);
    res.status(200).json({
      success: true,
      data: result.rows,
    });
  } catch (error: any) {
    console.error('[OfferController] Error listing offers:', error);
    sendSanitizedOfferError(res, error, 'Internal server error while listing offers');
  }
}

/**
 * 5. POST /api/offers/:id/respond
 * Allows a candidate (or authorized admin) to ACCEPT or DECLINE an issued employment offer.
 * 
 * When ACCEPTED:
 * - Offer status updates to ACCEPTED (accepted_at = NOW(), responded_at = NOW())
 * - Application stage transitions to HIRED (hired_at = NOW())
 * - Stage transition history recorded with reason and digital signature
 * - Automatically spawns default onboarding tasks in onboarding_tasks table
 * - Enqueues notification event
 * 
 * When DECLINED:
 * - Offer status updates to DECLINED (declined_at = NOW(), responded_at = NOW(), declined_reason = reason)
 * - Application stage transitions to REJECTED
 * - Stage history logged
 * - Enqueues notification event
 */
export async function respondToOffer(req: Request, res: Response): Promise<void> {
  const callerUid = req.user?.uid;
  const callerRole = (req.user?.role || '').toUpperCase();

  if (!callerUid) {
    res.status(401).json({
      success: false,
      error: { message: 'Authentication required prior to responding to offer', statusCode: 401 },
    });
    return;
  }

  const { id } = req.params;
  if (!id || !UUID_REGEX.test(id)) {
    res.status(400).json({
      success: false,
      error: { message: 'Invalid offer UUID format', statusCode: 400 },
    });
    return;
  }

  // Validate request body
  const parseResult = respondOfferSchema.safeParse(req.body);
  if (!parseResult.success) {
    const firstError = parseResult.error.errors[0]?.message || 'Invalid offer response request body';
    res.status(400).json({
      success: false,
      error: { message: firstError, statusCode: 400 },
    });
    return;
  }

  const rawAction = (parseResult.data.action || parseResult.data.response || '').trim().toUpperCase();
  const action = rawAction.startsWith('ACCEPT') ? 'ACCEPT' : 'DECLINE';

  if (action === 'ACCEPT' && parseResult.data.acceptedTerms === false) {
    res.status(400).json({
      success: false,
      error: {
        message: 'You must accept the terms and conditions before accepting this offer',
        statusCode: 400,
      },
    });
    return;
  }

  const client = await getClient();
  let inTransaction = false;

  try {

    const { reason, declined_reason, declinedReason, signature } = parseResult.data;

    await client.query('BEGIN');
    inTransaction = true;

    // Fetch and row-lock the offer, application, and candidate profile
    const lockOfferSql = `
      SELECT 
        o.id,
        o.application_id,
        o.salary_amount,
        o.currency,
        o.start_date,
        o.offer_letter_html,
        o.status,
        o.issued_at,
        o.responded_at,
        o.accepted_at,
        o.declined_at,
        o.expires_at,
        o.created_by,
        o.created_at,
        o.updated_at,
        a.current_stage,
        a.candidate_id,
        a.job_id,
        j.title AS job_title,
        j.company_id AS job_company_id,
        c.name AS company_name,
        u.id AS candidate_user_id,
        u.firebase_uid AS candidate_firebase_uid,
        u.full_name AS candidate_name,
        u.email AS candidate_email
      FROM offer_records o
      JOIN applications a ON o.application_id = a.id
      JOIN jobs j ON a.job_id = j.id
      JOIN companies c ON j.company_id = c.id
      JOIN candidate_profiles cp ON a.candidate_id = cp.id
      JOIN users u ON cp.user_id = u.id
      WHERE o.id = $1
      FOR UPDATE OF o, a;
    `;

    const offerResult = await client.query(lockOfferSql, [id]);

    if (!offerResult || !offerResult.rows || offerResult.rows.length === 0) {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(404).json({
        success: false,
        error: { message: 'Offer not found', statusCode: 404 },
      });
      return;
    }

    const offerRow = offerResult.rows[0];

    // Strict row-level candidate ownership check
    if (callerRole === 'CANDIDATE') {
      if (offerRow.candidate_firebase_uid !== callerUid) {
        await client.query('ROLLBACK');
        inTransaction = false;
        res.status(403).json({
          success: false,
          error: {
            message: 'Forbidden: You do not have permission to respond to this offer. You do not have permission to access or respond to this offer',
            statusCode: 403,
          },
        });
        return;
      }
    } else if (callerRole === 'ADMIN') {
      let callerCompanyId = req.user?.companyId;
      if (!callerCompanyId && callerUid) {
        const userRes = await client.query('SELECT company_id FROM users WHERE firebase_uid = $1 LIMIT 1;', [callerUid]);
        callerCompanyId = userRes.rows[0]?.company_id || null;
      }
      if (callerCompanyId && offerRow.job_company_id && callerCompanyId !== offerRow.job_company_id) {
        await client.query('ROLLBACK');
        inTransaction = false;
        res.status(403).json({
          success: false,
          error: {
            message: 'Forbidden: Offer does not belong to your organization',
            statusCode: 403,
          },
        });
        return;
      }
    } else if (callerRole !== 'SUPER_ADMIN') {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(403).json({
        success: false,
        error: {
          message: 'Forbidden: Only the candidate or an authorized administrator may respond to an offer',
          statusCode: 403,
        },
      });
      return;
    }

    // Offer Status Integrity Checks
    if (offerRow.status === 'ACCEPTED') {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(400).json({
        success: false,
        error: { message: 'Offer has already been accepted', statusCode: 400 },
      });
      return;
    }

    if (action === 'ACCEPT' && offerRow.current_stage === 'HIRED') {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(400).json({
        success: false,
        error: { message: 'Cannot accept offer: Candidate application has already been marked as hired', statusCode: 400 },
      });
      return;
    }

    if (offerRow.current_stage === 'REJECTED') {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(400).json({
        success: false,
        error: { message: 'Cannot respond to offer: Candidate application has been marked as rejected', statusCode: 400 },
      });
      return;
    }

    if (offerRow.status === 'DECLINED') {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(400).json({
        success: false,
        error: { message: 'Offer has already been declined', statusCode: 400 },
      });
      return;
    }

    if (offerRow.status === 'DRAFT') {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(400).json({
        success: false,
        error: {
          message: 'Cannot respond to a draft offer: Only ISSUED offers can be accepted or declined',
          statusCode: 400,
        },
      });
      return;
    }

    // Check expiration timeline (BE-03: commit EXPIRED transition instead of rolling back)
    if (offerRow.status === 'EXPIRED' || (offerRow.expires_at && new Date(offerRow.expires_at).getTime() < Date.now())) {
      if (offerRow.status !== 'EXPIRED') {
        await client.query(
          `UPDATE offer_records SET status = 'EXPIRED', expired_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1;`,
          [id]
        );
        await client.query('COMMIT');
        inTransaction = false;
      } else {
        await safeRollback(client, inTransaction);
        inTransaction = false;
      }
      res.status(400).json({
        success: false,
        error: { message: 'Cannot respond to offer: This offer has expired. The offer validity period has expired and can no longer be accepted or declined', statusCode: 400 },
      });
      return;
    }

    if (action === 'ACCEPT') {
      // 1. Atomically update application stage to HIRED and set hired_at
      const updateAppSql = `
        UPDATE applications
        SET current_stage = 'HIRED',
            hired_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *;
      `;
      const updatedAppRes = await client.query(updateAppSql, [offerRow.application_id]);
      const updatedApp = updatedAppRes?.rows?.[0] || { id: offerRow.application_id, current_stage: 'HIRED', hired_at: new Date().toISOString() };

      // 2. Record stage transition in immutable history
      const auditReason = signature
        ? `Candidate accepted formal employment offer (Signed digitally: ${signature})`
        : 'Candidate accepted formal employment offer';

      await client.query(
        `INSERT INTO application_stage_history (application_id, from_stage, to_stage, changed_by, reason)
         VALUES ($1, $2, 'HIRED', $3, $4);`,
        [offerRow.application_id, offerRow.current_stage || 'OFFERED', offerRow.candidate_user_id, auditReason]
      );

      // 3. Auto-spawn default onboarding tasks
      const defaultTasksSql = `
        INSERT INTO onboarding_tasks (
          candidate_id,
          offer_id,
          application_id,
          title,
          description,
          category,
          due_date,
          is_completed
        ) VALUES 
          ($1, $2, $3, 'Submit Government ID & Verification', 'Upload valid government-issued photo ID and proof of citizenship or work eligibility.', 'COMPLIANCE', CURRENT_DATE + 7, false),
          ($1, $2, $3, 'Complete Direct Deposit Form', 'Provide banking details and direct deposit authorization for payroll processing.', 'FINANCE', CURRENT_DATE + 7, false),
          ($1, $2, $3, 'Select Workstation Hardware & Peripherals', 'Choose your preferred laptop setup and accessories for your home office.', 'EQUIPMENT', CURRENT_DATE + 10, false),
          ($1, $2, $3, 'Sign Intellectual Property & Security Agreement', 'Review and sign the employee confidentiality, data protection, and IP assignment policy.', 'LEGAL', CURRENT_DATE + 5, false)
        RETURNING 
          id,
          candidate_id,
          offer_id,
          application_id,
          title,
          description,
          category,
          is_completed,
          due_date,
          completed_at,
          created_at,
          updated_at;
      `;

      const tasksRes = await client.query(defaultTasksSql, [
        offerRow.candidate_id,
        id,
        offerRow.application_id,
      ]);

      // 4. Update offer status to ACCEPTED
      const updateOfferSql = `
        UPDATE offer_records
        SET status = 'ACCEPTED',
            accepted_at = CURRENT_TIMESTAMP,
            responded_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *;
      `;
      const updatedOfferRes = await client.query(updateOfferSql, [id]);
      const updatedOffer = updatedOfferRes?.rows?.[0] || { id, status: 'ACCEPTED', accepted_at: new Date().toISOString(), responded_at: new Date().toISOString() };

      await client.query('COMMIT');
      inTransaction = false;

      // 5. Dispatch OFFER_ACCEPTED notification to HR creator (not candidate) via sendNotification (BE-03)
      const notificationSubject = `Offer Accepted: ${offerRow.candidate_name} has joined ${offerRow.company_name}!`;
      const notificationBody = `Great news! ${offerRow.candidate_name} has accepted the employment offer for ${offerRow.job_title}. Onboarding checklist tasks have been generated.`;
      const hrRecipientId = offerRow.created_by || offerRow.candidate_user_id;

      try {
        await sendNotification({
          recipientUserId: hrRecipientId,
          companyId: offerRow.job_company_id || null,
          applicationId: offerRow.application_id,
          eventType: 'OFFER_ACCEPTED',
          subject: notificationSubject,
          contentBody: notificationBody,
          metadata: {
            offerId: id,
            applicationId: offerRow.application_id,
            companyId: offerRow.job_company_id || null,
            candidateUserId: offerRow.candidate_user_id,
          },
        });
      } catch (notifyErr) {
        console.warn('[OfferController] Offer acceptance notification warning:', (notifyErr as Error).message);
      }

      const formattedTasks = (tasksRes?.rows || []).map((t: any) => ({
        id: t.id,
        candidateId: t.candidate_id,
        candidate_id: t.candidate_id,
        offerId: t.offer_id,
        offer_id: t.offer_id,
        applicationId: t.application_id,
        application_id: t.application_id,
        title: t.title,
        description: t.description,
        category: t.category,
        isCompleted: t.is_completed,
        is_completed: t.is_completed,
        dueDate: t.due_date,
        due_date: t.due_date,
        completedAt: t.completed_at,
        completed_at: t.completed_at,
        createdAt: t.created_at,
        created_at: t.created_at,
        updatedAt: t.updated_at,
        updated_at: t.updated_at,
      }));

      res.status(200).json({
        success: true,
        message: 'Employment offer accepted successfully. Welcome to the team!',
        data: {
          id: updatedOffer.id,
          status: updatedOffer.status,
          offer: {
            id: updatedOffer.id,
            applicationId: updatedOffer.application_id,
            application_id: updatedOffer.application_id,
            status: updatedOffer.status,
            acceptedAt: updatedOffer.accepted_at,
            accepted_at: updatedOffer.accepted_at,
            respondedAt: updatedOffer.responded_at,
            responded_at: updatedOffer.responded_at,
          },
          application: {
            id: updatedApp.id,
            currentStage: updatedApp.current_stage,
            current_stage: updatedApp.current_stage,
            hiredAt: updatedApp.hired_at,
            hired_at: updatedApp.hired_at,
          },
          applicationStage: updatedApp.current_stage || 'HIRED',
          onboardingTasks: formattedTasks,
        },
      });
      return;
    } else {
      // Action === 'DECLINE'
      const finalDeclineReason =
        reason || declined_reason || declinedReason || 'Candidate declined employment offer';

      // 1. Transition application stage to REJECTED
      const updateAppSql = `
        UPDATE applications
        SET current_stage = 'REJECTED',
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *;
      `;
      const updatedAppRes = await client.query(updateAppSql, [offerRow.application_id]);
      const updatedApp = updatedAppRes?.rows?.[0] || { id: offerRow.application_id, current_stage: 'REJECTED' };

      // 2. Record stage history
      await client.query(
        `INSERT INTO application_stage_history (application_id, from_stage, to_stage, changed_by, reason)
         VALUES ($1, $2, 'REJECTED', $3, $4);`,
        [
          offerRow.application_id,
          offerRow.current_stage || 'OFFERED',
          offerRow.candidate_user_id,
          `Candidate declined offer: ${finalDeclineReason}`,
        ]
      );

      // 3. Update offer status to DECLINED
      const updateOfferSql = `
        UPDATE offer_records
        SET status = 'DECLINED',
            declined_at = CURRENT_TIMESTAMP,
            responded_at = CURRENT_TIMESTAMP,
            declined_reason = $2,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *;
      `;
      const updatedOfferRes = await client.query(updateOfferSql, [id, finalDeclineReason]);
      const updatedOffer = updatedOfferRes?.rows?.[0] || { id, status: 'DECLINED', declined_at: new Date().toISOString() };

      // 4. Enqueue notification event
      try {
        const notificationSubject = `Offer Declined: ${offerRow.candidate_name} (${offerRow.job_title})`;
        const notificationBody = `${offerRow.candidate_name} has declined the offer for ${offerRow.job_title}. Reason: ${finalDeclineReason}`;

        await client.query(
          `INSERT INTO notification_events (recipient_user_id, channel, event_type, subject, content_body, status)
           VALUES ($1, 'EMAIL', 'OFFER_DECLINED', $2, $3, 'PENDING');`,
          [offerRow.candidate_user_id, notificationSubject, notificationBody]
        );
      } catch {}

      await client.query('COMMIT');
      inTransaction = false;

      res.status(200).json({
        success: true,
        message: 'Employment offer declined successfully',
        data: {
          id: updatedOffer.id,
          status: updatedOffer.status,
          offer: {
            id: updatedOffer.id,
            applicationId: updatedOffer.application_id,
            application_id: updatedOffer.application_id,
            status: updatedOffer.status,
            declinedAt: updatedOffer.declined_at,
            declined_at: updatedOffer.declined_at,
            respondedAt: updatedOffer.responded_at,
            responded_at: updatedOffer.responded_at,
            declinedReason: updatedOffer.declined_reason,
            declined_reason: updatedOffer.declined_reason,
          },
          application: {
            id: updatedApp.id,
            currentStage: updatedApp.current_stage,
            current_stage: updatedApp.current_stage,
          },
          applicationStage: 'REJECTED',
        },
      });
      return;
    }
  } catch (error: any) {
    await safeRollback(client, inTransaction);
    console.error('[OfferController] Error responding to offer:', error);
    sendSanitizedOfferError(res, error, 'Internal server error while responding to offer');
  } finally {
    client.release();
  }
}


