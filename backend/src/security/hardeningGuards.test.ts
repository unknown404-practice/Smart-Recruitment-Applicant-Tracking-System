import express from 'express';
import request from 'supertest';
import path from 'path';
import { getSafeStoragePath, storageConfig } from '../config/storage';
import { renderOfferLetterHtml, createOfferSnapshotPayload } from '../config/offerTemplates';
import { publicCache } from '../middleware/cacheControl';
import { generalRateLimiter } from '../middleware/rateLimiter';
import { AnalyticsController } from '../controllers/analyticsController';
import { getDeliveryLogs } from '../controllers/notificationController';
import { getActivityFeed } from '../controllers/activityController';
import { inviteUser, updateUserStatus, syncAllClaims } from '../controllers/adminController';
import { getOnboardingTasks } from '../controllers/onboardingController';
import fs from 'fs';

const mockDbQuery = jest.fn();

jest.mock('../config/database', () => ({
  __esModule: true,
  query: (...args: any[]) => mockDbQuery(...args),
  pool: {
    query: (...args: any[]) => mockDbQuery(...args),
  },
}));

const mockQuery = mockDbQuery;

describe('Security & Backend Hardening Guards (SEC-04..10, BE-04..11)', () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  test('SEC-10: getSafeStoragePath blocks sibling directory prefix traversal', () => {
    const uploadDir = path.resolve(storageConfig.uploadDir);
    const siblingName = `../${path.basename(uploadDir)}-evil/payload.pdf`;
    expect(() => getSafeStoragePath(siblingName)).toThrow(/Directory traversal/);
  });

  test('SEC-09 & BE-04: renderOfferLetterHtml strips unsafe company_logo URLs and snapshot includes applicationId in checksum', () => {
    const rendered = renderOfferLetterHtml('STANDARD_FULL_TIME', {
      candidate_name: 'Alice',
      job_title: 'Engineer',
      company_name: 'Acme',
      salary_amount: '120,000',
      salary_currency: 'USD',
      start_date: '2026-06-01',
      company_logo: 'javascript:alert(1)',
    });
    expect(rendered).not.toContain('javascript:alert(1)');

    const snapA = createOfferSnapshotPayload({
      offerId: 'offer-1',
      applicationId: 'app-1',
      offerLetterHtml: rendered,
      salaryAmount: 120000,
      currency: 'USD',
      startDate: '2026-06-01',
    });
    const snapB = createOfferSnapshotPayload({
      offerId: 'offer-1',
      applicationId: 'app-2',
      offerLetterHtml: rendered,
      salaryAmount: 120000,
      currency: 'USD',
      startDate: '2026-06-01',
    });
    expect(snapA.sha256Checksum).not.toBe(snapB.sha256Checksum);
  });

  test('BE-08: publicCache wraps res.send once, disables cache on >=400, and sets Vary Origin, Authorization', async () => {
    const app = express();
    app.use(publicCache());
    app.get('/ok', (_req, res) => res.status(200).json({ ok: true }));
    app.get('/fail', (_req, res) => res.status(403).json({ ok: false }));

    const okRes = await request(app).get('/ok');
    expect(okRes.status).toBe(200);
    expect(okRes.headers.vary).toContain('Origin');
    expect(okRes.headers.vary).toContain('Authorization');

    const failRes = await request(app).get('/fail');
    expect(failRes.status).toBe(403);
    expect(failRes.headers['cache-control']).toBe('no-store');
  });

  test('SEC-07: generalRateLimiter is a valid middleware function', () => {
    expect(typeof generalRateLimiter).toBe('function');
  });

  test('SEC-04 & BE-11: getDeliveryLogs scopes non-SUPER_ADMIN by companyId and clamps negative limit', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total: 0 }] });
    const req: any = {
      user: { uid: 'hr-1', role: 'HR', companyId: '11111111-1111-4111-8111-111111111111', isActive: true },
      query: { limit: '-50' },
    };
    const res: any = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    await getDeliveryLogs(req, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('company_id =');
    expect(params).toContain('11111111-1111-4111-8111-111111111111');
    expect(res.json.mock.calls[0][0].limit).toBe(1);
  });

  test('BE-06: AnalyticsController.getSummary permits HR_MANAGER role', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ total_applications: 0 }] });
    const req: any = {
      user: { uid: 'hm-1', role: 'HR_MANAGER', companyId: '11111111-1111-4111-8111-111111111111', isActive: true },
      query: {},
    };
    const res: any = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    await AnalyticsController.getSummary(req, res);
    expect(res.status).not.toHaveBeenCalledWith(403);
  });

  test('BE-10: getActivityFeed accepts same-day YYYY-MM-DD startDate and endDate without 400 error', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total_count: 0 }] });
    const req: any = {
      user: { uid: 'hr-1', role: 'HR', companyId: '11111111-1111-4111-8111-111111111111', isActive: true },
      query: { startDate: '2026-11-14', endDate: '2026-11-14' },
    };
    const res: any = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    await getActivityFeed(req, res);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  test('FINAL-SEC-01: ADMIN cannot invite cross-tenant user, deactivate global CANDIDATE, or syncAllClaims cross-tenant', async () => {
    const companyA = '11111111-1111-4111-8111-111111111111';
    const companyB = '22222222-2222-4222-8222-222222222222';

    // 1. inviteUser blocks ADMIN modifying existing user in Company B
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'u2', firebase_uid: 'uid-2', email: 'b@co.com', role: 'HR', company_id: companyB, is_active: true }],
    });
    const req1: any = {
      user: { uid: 'admin-a', role: 'ADMIN', companyId: companyA, isActive: true },
      body: { email: 'b@co.com', role: 'HR' },
    };
    const res1: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
    await inviteUser(req1, res1);
    expect(res1.status).toHaveBeenCalledWith(403);

    // 2. updateUserStatus blocks ADMIN deactivating global CANDIDATE (company_id IS NULL)
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: '11111111-1111-4111-8111-111111111199', firebase_uid: 'cand-1', role: 'CANDIDATE', company_id: null, is_active: true }],
    });
    const req2: any = {
      user: { uid: 'admin-a', role: 'ADMIN', companyId: companyA, isActive: true },
      params: { id: '11111111-1111-4111-8111-111111111199' },
      body: { is_active: false },
    };
    const res2: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
    await updateUserStatus(req2, res2);
    expect(res2.status).toHaveBeenCalledWith(403);

    // 3. syncAllClaims scopes ADMIN query by company_id = $1
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const req3: any = {
      user: { uid: 'admin-a', role: 'ADMIN', companyId: companyA, isActive: true },
    };
    const res3: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
    await syncAllClaims(req3, res3);
    expect(res3.status).toHaveBeenCalledWith(200);
    const [syncSql, syncParams] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(syncSql).toContain('company_id = $1');
    expect(syncParams).toEqual([companyA]);
  });

  test('FINAL-SEC-02: docker-entrypoint.js validates SSL certs by default (no hardcoded rejectUnauthorized: false)', () => {
    const entrypoint = fs.readFileSync(path.resolve(__dirname, '../../docker-entrypoint.js'), 'utf8');
    expect(entrypoint).not.toContain('rejectUnauthorized: false');
    expect(entrypoint).toContain("process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false'");
  });

  test('FINAL-BE-01: activityController and onboardingController sanitize 500 error messages in production', async () => {
    const origEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      mockQuery.mockRejectedValueOnce(new Error('relation "secret_table" does not exist'));
      const reqA: any = {
        user: { uid: 'hr-1', role: 'HR', companyId: '11111111-1111-4111-8111-111111111111', isActive: true },
        query: {},
      };
      const resA: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      await getActivityFeed(reqA, resA);
      expect(resA.status).toHaveBeenCalledWith(500);
      expect(JSON.stringify(resA.json.mock.calls[0][0])).not.toContain('secret_table');

      mockQuery.mockRejectedValueOnce(new Error('column "pg_internal" does not exist'));
      const reqB: any = {
        user: { uid: 'cand-1', role: 'CANDIDATE', isActive: true },
        query: {},
      };
      const resB: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      await getOnboardingTasks(reqB, resB);
      expect(resB.status).toHaveBeenCalledWith(500);
      expect(JSON.stringify(resB.json.mock.calls[0][0])).not.toContain('pg_internal');
    } finally {
      process.env.NODE_ENV = origEnv;
    }
  });
});
