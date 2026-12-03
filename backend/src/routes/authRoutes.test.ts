const mockQuery = jest.fn();
const mockSyncUserClaims = jest.fn();
const mockGetUserClaims = jest.fn();

jest.mock('../config/database', () => ({
  query: (...args: any[]) => mockQuery(...args),
  pool: { query: (...args: any[]) => mockQuery(...args) },
}));

jest.mock('../services/claimsSyncService', () => ({
  syncUserClaims: (...args: any[]) => mockSyncUserClaims(...args),
  getUserClaims: (...args: any[]) => mockGetUserClaims(...args),
}));

import request from 'supertest';
import app from '../app';
import { hashPassword } from '../services/passwordService';
import { signAuthTokens } from '../services/jwtService';

describe('Auth Routes — Native JWT Authentication & RBAC (/api/auth)', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockSyncUserClaims.mockReset();
    mockGetUserClaims.mockReset();
    delete process.env.BOOTSTRAP_ADMIN_EMAILS;
    delete process.env.BOOTSTRAP_HR_EMAILS;
  });

  describe('POST /api/auth/register', () => {
    it('should return 400 when payload is invalid or password is too short', async () => {
      const res = await request(app).post('/api/auth/register').send({
        email: 'not-an-email',
        password: '123',
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('should register a new CANDIDATE with scrypt hash and return JWT access + refresh tokens', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [] }) // existing lookup
        .mockResolvedValueOnce({
          rows: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              firebase_uid: 'jwt_cand_1',
              email: 'candidate.new@example.com',
              full_name: 'Alice Candidate',
              role: 'CANDIDATE',
              company_id: null,
              avatar_url: null,
              is_active: true,
              token_version: 0,
            },
          ],
        });

      const res = await request(app).post('/api/auth/register').send({
        email: 'Candidate.New@example.com',
        password: 'SecurePassword123!',
        fullName: 'Alice Candidate',
        role: 'CANDIDATE',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(typeof res.body.accessToken).toBe('string');
      expect(typeof res.body.refreshToken).toBe('string');
      expect(res.body.user.email).toBe('candidate.new@example.com');
      expect(res.body.user.role).toBe('CANDIDATE');
      expect(res.body.user.password_hash).toBeUndefined();
    });

    it('SEC-01: should downgrade public HR/companyId self-registration to CANDIDATE with null companyId', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: '22222222-2222-4222-8222-222222222222',
              firebase_uid: 'jwt_hr_1',
              email: 'hr.recruiter@example.com',
              full_name: 'Hannah Recruiter',
              role: 'CANDIDATE',
              company_id: null,
              avatar_url: null,
              is_active: true,
              token_version: 0,
            },
          ],
        });

      const res = await request(app).post('/api/auth/register').send({
        email: 'hr.recruiter@example.com',
        password: 'HrPassword123!',
        fullName: 'Hannah Recruiter',
        role: 'HR',
        companyId: 'a0000000-0000-0000-0000-000000000001',
      });

      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe('CANDIDATE');
      const insertArgs = mockQuery.mock.calls[1][1];
      expect(insertArgs[3]).toBe('CANDIDATE');
      expect(insertArgs[4]).toBeNull();
      expect(insertArgs[5]).toMatch(/^scrypt:/);
    });

    it('SEC-01: should downgrade public ADMIN self-registration to CANDIDATE in test environment', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: '33333333-3333-4333-8333-333333333333',
              firebase_uid: 'jwt_attacker_1',
              email: 'attacker@example.com',
              full_name: 'Attacker',
              role: 'CANDIDATE',
              company_id: null,
              avatar_url: null,
              is_active: true,
              token_version: 0,
            },
          ],
        });

      const res = await request(app).post('/api/auth/register').send({
        email: 'attacker@example.com',
        password: 'Password123!',
        fullName: 'Attacker',
        role: 'ADMIN',
      });

      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe('CANDIDATE');
      const insertArgs = mockQuery.mock.calls[1][1];
      expect(insertArgs[3]).toBe('CANDIDATE');
    });

    it('should elevate BOOTSTRAP_ADMIN_EMAILS account to ADMIN on registration', async () => {
      process.env.BOOTSTRAP_ADMIN_EMAILS = 'founder@smartats.io';
      mockQuery
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: '44444444-4444-4444-8444-444444444444',
              firebase_uid: 'jwt_founder_1',
              email: 'founder@smartats.io',
              full_name: 'Founder Admin',
              role: 'ADMIN',
              company_id: null,
              avatar_url: null,
              is_active: true,
              token_version: 0,
            },
          ],
        });

      const res = await request(app).post('/api/auth/register').send({
        email: 'founder@smartats.io',
        password: 'AdminPassword123!',
        fullName: 'Founder Admin',
        role: 'CANDIDATE',
      });

      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe('ADMIN');
    });

    it('SEC-02: should reject claiming passwordless invited user via /register (409) and require /accept-invite token', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: '55555555-5555-4555-8555-555555555555',
            is_active: true,
          },
        ],
      });

      const registerAttempt = await request(app).post('/api/auth/register').send({
        email: 'invited.hr@company.com',
        password: 'NewPassword123!',
        role: 'ADMIN',
      });
      expect(registerAttempt.status).toBe(409);

      // Valid invite token activation via /api/auth/accept-invite preserves pre-assigned DB role
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: '55555555-5555-4555-8555-555555555555',
            firebase_uid: 'invited_hr_uid',
            email: 'invited.hr@company.com',
            full_name: 'Invited HR',
            role: 'HR',
            company_id: 'a0000000-0000-0000-0000-000000000001',
            avatar_url: null,
            is_active: true,
            token_version: 1,
          },
        ],
      });

      const res = await request(app).post('/api/auth/accept-invite').send({
        token: 'a'.repeat(64),
        password: 'NewPassword123!',
      });

      expect(res.status).toBe(200);
      expect(res.body.user.role).toBe('HR');
      expect(res.body.accessToken).toBeTruthy();
    });

    it('should return 409 if an active account with a password already exists', async () => {
      const existingHash = await hashPassword('ExistingPass123!');
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: '66666666-6666-4666-8666-666666666666',
            firebase_uid: 'jwt_dup_1',
            email: 'dup@example.com',
            role: 'CANDIDATE',
            is_active: true,
            password_hash: existingHash,
          },
        ],
      });

      const res = await request(app).post('/api/auth/register').send({
        email: 'dup@example.com',
        password: 'AnotherPassword123!',
      });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
    });
  });

  describe('POST /api/auth/login', () => {
    it('should authenticate valid credentials and issue JWT access + refresh tokens', async () => {
      const passwordHash = await hashPassword('ValidPass123!');
      mockQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: '77777777-7777-4777-8777-777777777777',
              firebase_uid: 'jwt_user_777',
              email: 'hr@ats.local',
              full_name: 'HR Manager',
              role: 'HR',
              company_id: 'a0000000-0000-0000-0000-000000000001',
              avatar_url: null,
              is_active: true,
              password_hash: passwordHash,
              token_version: 1,
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              id: '77777777-7777-4777-8777-777777777777',
              firebase_uid: 'jwt_user_777',
              email: 'hr@ats.local',
              full_name: 'HR Manager',
              role: 'HR',
              company_id: 'a0000000-0000-0000-0000-000000000001',
              avatar_url: null,
              is_active: true,
              token_version: 1,
            },
          ],
        });

      const res = await request(app).post('/api/auth/login').send({
        email: 'hr@ats.local',
        password: 'ValidPass123!',
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.accessToken).toBeTruthy();
      expect(res.body.refreshToken).toBeTruthy();
      expect(res.body.user.role).toBe('HR');
      expect(res.body.user.password_hash).toBeUndefined();
    });

    it('should return 401 when password is incorrect', async () => {
      const passwordHash = await hashPassword('CorrectPass123!');
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: '77777777-7777-4777-8777-777777777777',
            email: 'hr@ats.local',
            role: 'HR',
            is_active: true,
            password_hash: passwordHash,
          },
        ],
      });

      const res = await request(app).post('/api/auth/login').send({
        email: 'hr@ats.local',
        password: 'WrongPassword!',
      });

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it('SEC-03: should return 403 Forbidden if user account is deactivated', async () => {
      const passwordHash = await hashPassword('ValidPass123!');
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: '88888888-8888-4888-8888-888888888888',
            email: 'deactivated@ats.local',
            role: 'CANDIDATE',
            is_active: false,
            password_hash: passwordHash,
          },
        ],
      });

      const res = await request(app).post('/api/auth/login').send({
        email: 'deactivated@ats.local',
        password: 'ValidPass123!',
      });

      expect(res.status).toBe(403);
      expect(res.body.error.message).toContain('deactivated');
    });
  });

  describe('POST /api/auth/refresh & /api/auth/logout', () => {
    it('should rotate tokens on valid refresh token when token_version matches', async () => {
      const pair = signAuthTokens({
        sub: '99999999-9999-4999-8999-999999999999',
        uid: 'jwt_ref_1',
        email: 'admin@ats.local',
        role: 'ADMIN',
        companyId: 'a0000000-0000-0000-0000-000000000001',
        tokenVersion: 2,
        isActive: true,
      });

      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: '99999999-9999-4999-8999-999999999999',
            firebase_uid: 'jwt_ref_1',
            email: 'admin@ats.local',
            full_name: 'System Admin',
            role: 'ADMIN',
            company_id: 'a0000000-0000-0000-0000-000000000001',
            avatar_url: null,
            is_active: true,
            token_version: 2,
          },
        ],
      });

      const res = await request(app)
        .post('/api/auth/refresh')
        .send({ refreshToken: pair.refreshToken });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.accessToken).toBeTruthy();
      expect(res.body.refreshToken).toBeTruthy();
    });

    it('should reject refresh token if token_version was revoked', async () => {
      const pair = signAuthTokens({
        sub: '99999999-9999-4999-8999-999999999999',
        uid: 'jwt_ref_1',
        email: 'admin@ats.local',
        role: 'ADMIN',
        tokenVersion: 1,
        isActive: true,
      });

      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: '99999999-9999-4999-8999-999999999999',
            firebase_uid: 'jwt_ref_1',
            email: 'admin@ats.local',
            role: 'ADMIN',
            is_active: true,
            token_version: 2, // rotated after logout/deactivation
          },
        ],
      });

      const res = await request(app)
        .post('/api/auth/refresh')
        .send({ refreshToken: pair.refreshToken });

      expect(res.status).toBe(401);
    });

    it('should reject an access token passed to /api/auth/refresh', async () => {
      const pair = signAuthTokens({
        sub: '99999999-9999-4999-8999-999999999999',
        uid: 'jwt_ref_1',
        email: 'admin@ats.local',
        role: 'ADMIN',
        tokenVersion: 0,
        isActive: true,
      });

      const res = await request(app)
        .post('/api/auth/refresh')
        .send({ refreshToken: pair.accessToken });

      expect(res.status).toBe(401);
    });

    it('should increment token_version on POST /api/auth/logout', async () => {
      const pair = signAuthTokens({
        sub: '99999999-9999-4999-8999-999999999999',
        uid: 'jwt_ref_1',
        email: 'admin@ats.local',
        role: 'ADMIN',
        tokenVersion: 0,
        isActive: true,
      });

      mockQuery.mockResolvedValueOnce({ rows: [] });

      const res = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${pair.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });
  });

  describe('GET /api/auth/me & SEC-05 / SEC-06 RBAC checks', () => {
    it('SEC-05: should return 401 when Authorization header is missing or malformed', async () => {
      const resNoAuth = await request(app).get('/api/auth/me');
      expect(resNoAuth.status).toBe(401);

      const resBasic = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Basic dXNlcjpwYXNz');
      expect(resBasic.status).toBe(401);
    });

    it('should return current user profile for valid JWT Bearer token', async () => {
      const pair = signAuthTokens({
        sub: '11111111-1111-4111-8111-111111111111',
        uid: 'jwt_me_1',
        email: 'candidate@ats.local',
        role: 'CANDIDATE',
        tokenVersion: 0,
        isActive: true,
      });

      mockQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              email: 'candidate@ats.local',
              role: 'CANDIDATE',
              company_id: null,
              is_active: true,
              token_version: 0,
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              firebase_uid: 'jwt_me_1',
              email: 'candidate@ats.local',
              full_name: 'Alex Candidate',
              role: 'CANDIDATE',
              company_id: null,
              phone: null,
              avatar_url: null,
              is_active: true,
              token_version: 0,
            },
          ],
        });

      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${pair.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe('candidate@ats.local');
      expect(res.body.user.role).toBe('CANDIDATE');
    });

    it('SEC-03: should reject valid unexpired JWT when user is deactivated or token_version rotated in DB', async () => {
      const pair = signAuthTokens({
        sub: '11111111-1111-4111-8111-111111111111',
        uid: 'jwt_revoked_1',
        email: 'revoked@ats.local',
        role: 'HR',
        tokenVersion: 0,
        isActive: true,
      });

      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            email: 'revoked@ats.local',
            role: 'HR',
            company_id: null,
            is_active: false,
            token_version: 0,
          },
        ],
      });
      const deactivatedRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${pair.accessToken}`);
      expect(deactivatedRes.status).toBe(403);

      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            email: 'revoked@ats.local',
            role: 'HR',
            company_id: null,
            is_active: true,
            token_version: 1,
          },
        ],
      });
      const rotatedRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${pair.accessToken}`);
      expect(rotatedRes.status).toBe(401);
    });

    it('SEC-06: should enforce RBAC hierarchy on /api/auth/verify-role/admin and /hr', async () => {
      const candPair = signAuthTokens({
        sub: 'c1111111-1111-4111-8111-111111111111',
        uid: 'jwt_cand',
        email: 'cand@ats.local',
        role: 'CANDIDATE',
        tokenVersion: 0,
        isActive: true,
      });
      const hrPair = signAuthTokens({
        sub: 'h1111111-1111-4111-8111-111111111111',
        uid: 'jwt_hr',
        email: 'hr@ats.local',
        role: 'HR',
        tokenVersion: 0,
        isActive: true,
      });
      const adminPair = signAuthTokens({
        sub: 'a1111111-1111-4111-8111-111111111111',
        uid: 'jwt_admin',
        email: 'admin@ats.local',
        role: 'ADMIN',
        tokenVersion: 0,
        isActive: true,
      });

      mockQuery
        .mockResolvedValueOnce({
          rows: [{ id: 'c1111111-1111-4111-8111-111111111111', email: 'cand@ats.local', role: 'CANDIDATE', company_id: null, is_active: true, token_version: 0 }],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 'h1111111-1111-4111-8111-111111111111', email: 'hr@ats.local', role: 'HR', company_id: null, is_active: true, token_version: 0 }],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 'h1111111-1111-4111-8111-111111111111', email: 'hr@ats.local', role: 'HR', company_id: null, is_active: true, token_version: 0 }],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 'a1111111-1111-4111-8111-111111111111', email: 'admin@ats.local', role: 'ADMIN', company_id: null, is_active: true, token_version: 0 }],
        });

      const candToHr = await request(app)
        .get('/api/auth/verify-role/hr')
        .set('Authorization', `Bearer ${candPair.accessToken}`);
      expect(candToHr.status).toBe(403);

      const hrToAdmin = await request(app)
        .get('/api/auth/verify-role/admin')
        .set('Authorization', `Bearer ${hrPair.accessToken}`);
      expect(hrToAdmin.status).toBe(403);

      const hrToHr = await request(app)
        .get('/api/auth/verify-role/hr')
        .set('Authorization', `Bearer ${hrPair.accessToken}`);
      expect(hrToHr.status).toBe(200);

      const adminToAdmin = await request(app)
        .get('/api/auth/verify-role/admin')
        .set('Authorization', `Bearer ${adminPair.accessToken}`);
      expect(adminToAdmin.status).toBe(200);
    });
  });
});
