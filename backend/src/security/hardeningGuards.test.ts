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
});
