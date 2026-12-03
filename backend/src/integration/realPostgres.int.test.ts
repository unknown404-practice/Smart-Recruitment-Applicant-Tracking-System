import request from 'supertest';
import app from '../app';
import { pool } from '../config/database';
import { signAuthTokens } from '../services/jwtService';

describe('Real PostgreSQL Integration Suite (DB-01..04, SEC-02..03, BE-03, BE-07, FE-06)', () => {
  const testRunId = Date.now();
  const candEmail = `int-cand-${testRunId}@example.com`;
  const hrEmail = `int-hr-${testRunId}@example.com`;
  let companyId = '';
  let hrUserId = '';
  let hrToken = '';
  let candUserId = '';
  let candProfileId = '';
  let candToken = '';
  let jobId = '';
  let applicationId = '';
  let offerId = '';
  let interviewId = '';

  beforeAll(async () => {
    const companyRes = await pool.query(
      `INSERT INTO companies (name, domain)
       VALUES ($1, $2)
       RETURNING id`,
      [`IntTest Co ${testRunId}`, `inttest-${testRunId}.example.com`]
    );
    companyId = companyRes.rows[0].id;

    const hrRes = await pool.query(
      `INSERT INTO users (firebase_uid, email, full_name, role, company_id, is_active, token_version)
       VALUES ($1, $2, 'Int HR', 'HR', $3, true, 1)
       RETURNING id, firebase_uid`,
      [`int-hr-${testRunId}`, hrEmail, companyId]
    );
    hrUserId = hrRes.rows[0].id;
    hrToken = signAuthTokens({
      sub: hrUserId,
      uid: hrRes.rows[0].firebase_uid,
      email: hrEmail,
      role: 'HR',
      companyId,
      isActive: true,
      tokenVersion: 1,
    }).accessToken;
  });

  afterAll(async () => {
    if (interviewId) await pool.query('DELETE FROM interviews WHERE id = $1', [interviewId]);
    if (offerId) await pool.query('DELETE FROM job_offers WHERE id = $1', [offerId]);
    if (applicationId) await pool.query('DELETE FROM applications WHERE id = $1', [applicationId]);
    if (jobId) await pool.query('DELETE FROM jobs WHERE id = $1', [jobId]);
    if (candProfileId) await pool.query('DELETE FROM candidate_profiles WHERE id = $1', [candProfileId]);
    if (candUserId) await pool.query('DELETE FROM users WHERE id = $1', [candUserId]);
    if (hrUserId) await pool.query('DELETE FROM users WHERE id = $1', [hrUserId]);
    if (companyId) await pool.query('DELETE FROM companies WHERE id = $1', [companyId]);
    await pool.end();
  });

  test('SEC-02: Public /api/auth/register ignores client companyId & role and creates CANDIDATE', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: candEmail,
        password: 'StrongPassword123!',
        fullName: 'Int Candidate',
        role: 'ADMIN',
        companyId,
      });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('CANDIDATE');
    expect(res.body.user.company_id).toBeNull();
    candUserId = res.body.user.id;
    candToken = res.body.accessToken;
  });

  test('SEC-03: Incrementing token_version in DB immediately revokes active JWT', async () => {
    const okRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${candToken}`);
    expect(okRes.status).toBe(200);

    await pool.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [candUserId]);

    const revokedRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${candToken}`);
    expect(revokedRes.status).toBe(401);

    // Refresh token version for remaining tests
    const verRes = await pool.query('SELECT firebase_uid, token_version FROM users WHERE id = $1', [candUserId]);
    candToken = signAuthTokens({
      sub: candUserId,
      uid: verRes.rows[0].firebase_uid,
      email: candEmail,
      role: 'CANDIDATE',
      companyId: null,
      isActive: true,
      tokenVersion: verRes.rows[0].token_version,
    }).accessToken;
  });

  test('DB-01 & DB-02: fn_query_system_activity and fn_get_hiring_analytics_summary work cleanly on real PG15', async () => {
    const actRes = await pool.query(
      `SELECT * FROM fn_query_system_activity(p_company_id => $1::uuid, p_limit => 10, p_offset => 0)`,
      [companyId]
    );
    expect(Array.isArray(actRes.rows)).toBe(true);

    const analyticsRes = await pool.query(
      `SELECT * FROM fn_get_hiring_analytics_summary(p_company_id => $1::uuid, p_start_date => NOW() - INTERVAL '7 days', p_end_date => NOW() + INTERVAL '1 day')`,
      [companyId]
    );
    expect(analyticsRes.rows.length).toBeGreaterThanOrEqual(1);
  });

  test('BE-07 & BE-03 & FE-06: Job -> Apply -> Interview (1 audit row) -> Offer -> Withdraw flow against real DB', async () => {
    const jobRes = await pool.query(
      `INSERT INTO jobs (company_id, title, description, department, location, employment_type, status, created_by)
       VALUES ($1, 'Integration Test Engineer', 'Real PG test job', 'Engineering', 'Remote', 'FULL_TIME', 'PUBLISHED', $2)
       RETURNING id`,
      [companyId, hrUserId]
    );
    jobId = jobRes.rows[0].id;

    const profRes = await pool.query(
      `INSERT INTO candidate_profiles (user_id, headline, skills)
       VALUES ($1, 'Integration Test Candidate', ARRAY['TypeScript'])
       ON CONFLICT (user_id) DO UPDATE SET headline = EXCLUDED.headline
       RETURNING id`,
      [candUserId]
    );
    candProfileId = profRes.rows[0].id;

    const appRes = await pool.query(
      `INSERT INTO applications (job_id, candidate_id, current_stage)
       VALUES ($1, $2, 'SCREENING')
       RETURNING id`,
      [jobId, candProfileId]
    );
    applicationId = appRes.rows[0].id;

    // Schedule interview in SCREENING stage
    const start = new Date(Date.now() + 86400000).toISOString();
    const end = new Date(Date.now() + 90000000).toISOString();
    const schedRes = await request(app)
      .post('/api/interviews')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({
        application_id: applicationId,
        interviewer_id: hrUserId,
        title: 'Int Technical Screen',
        scheduled_start: start,
        scheduled_end: end,
        location_or_link: 'https://meet.example.com/int-room',
      });
    expect(schedRes.status).toBe(201);
    interviewId = schedRes.body.interview.id;

    // Reschedule interview -> verify exactly 1 RESCHEDULED audit row (no duplicate trigger row)
    const reschedRes = await request(app)
      .patch(`/api/interviews/${interviewId}`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({
        scheduled_start: new Date(Date.now() + 172800000).toISOString(),
        scheduled_end: new Date(Date.now() + 176400000).toISOString(),
        status: 'RESCHEDULED',
        reason: 'Integration test reschedule',
      });
    expect(reschedRes.status).toBe(200);

    const auditCountRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM interview_audit_log WHERE interview_id = $1 AND action = 'RESCHEDULED'`,
      [interviewId]
    );
    expect(auditCountRes.rows[0].cnt).toBe(1);

    // Move application to SELECTED and create/issue/accept offer
    await pool.query(`UPDATE applications SET current_stage = 'SELECTED' WHERE id = $1`, [applicationId]);

    const createOfferRes = await request(app)
      .post('/api/offers')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({
        application_id: applicationId,
        salary_amount: 140000,
        currency: 'USD',
        start_date: '2026-12-01',
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      });
    expect(createOfferRes.status).toBe(201);
    offerId = createOfferRes.body.offer.id;

    const issueRes = await request(app)
      .patch(`/api/offers/${offerId}/issue`)
      .set('Authorization', `Bearer ${hrToken}`);
    expect(issueRes.status).toBe(200);

    const acceptRes = await request(app)
      .post(`/api/offers/${offerId}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ response: 'ACCEPTED', confirm_terms: true });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data?.applicationStage || acceptRes.body.applicationStage).toBe('HIRED');
    const hiredCheck = await pool.query('SELECT current_stage FROM applications WHERE id = $1', [applicationId]);
    expect(hiredCheck.rows[0].current_stage).toBe('HIRED');

    // Create a second job + application to verify FE-06 candidate withdrawal
    const job2Res = await pool.query(
      `INSERT INTO jobs (company_id, title, description, department, location, employment_type, status, created_by)
       VALUES ($1, 'Integration Test Engineer II', 'Real PG withdraw test job', 'Engineering', 'Remote', 'FULL_TIME', 'PUBLISHED', $2)
       RETURNING id`,
      [companyId, hrUserId]
    );
    const job2Id = job2Res.rows[0].id;
    const app2Res = await pool.query(
      `INSERT INTO applications (job_id, candidate_id, current_stage)
       VALUES ($1, $2, 'APPLIED')
       RETURNING id`,
      [job2Id, candProfileId]
    );
    const app2Id = app2Res.rows[0].id;
    const withdrawRes = await request(app)
      .delete(`/api/applications/${app2Id}/withdraw`)
      .set('Authorization', `Bearer ${candToken}`);
    expect(withdrawRes.status).toBe(200);
    const app2Check = await pool.query('SELECT current_stage FROM applications WHERE id = $1', [app2Id]);
    expect(app2Check.rows[0].current_stage).toBe('WITHDRAWN');
    await pool.query('DELETE FROM applications WHERE id = $1', [app2Id]);
    await pool.query('DELETE FROM jobs WHERE id = $1', [job2Id]);
  });

  test('FINAL-BE-02 & FINAL-BE-03: resetPassword is single-use atomic and candidate seekingStatus persists in PostgreSQL', async () => {
    // 1. Verify seeking_status persists via PUT /api/candidates/me -> GET /api/candidates/me
    const putRes = await request(app)
      .put('/api/candidates/me')
      .set('Authorization', `Bearer ${candToken}`)
      .send({ seekingStatus: 'OPEN_TO_OFFERS' });
    expect(putRes.status).toBe(200);
    expect(putRes.body.profile.seekingStatus).toBe('OPEN_TO_OFFERS');

    const getRes = await request(app)
      .get('/api/candidates/me')
      .set('Authorization', `Bearer ${candToken}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.profile.seekingStatus).toBe('OPEN_TO_OFFERS');

    // 2. Verify atomic single-use password reset token
    const rawToken = `reset-int-token-${Date.now()}`;
    const crypto = await import('crypto');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    await pool.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
      [candUserId, tokenHash]
    );

    const firstReset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: rawToken, newPassword: 'NewStrongPassword123!' });
    expect(firstReset.status).toBe(200);

    const secondReset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: rawToken, newPassword: 'AnotherPassword123!' });
    expect(secondReset.status).toBe(400);

    await pool.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [candUserId]);
  });
});
