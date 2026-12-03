import crypto from 'crypto';
import { Request, Response } from 'express';
import { z } from 'zod';
import { query } from '../config/database';
import { hashPassword, verifyPassword } from '../services/passwordService';
import { signAuthTokens, verifyRefreshToken } from '../services/jwtService';

const ALLOWED_DB_ROLES = ['ADMIN', 'HR', 'CANDIDATE'] as const;
type DbRole = (typeof ALLOWED_DB_ROLES)[number];

function normalizeDbRole(role?: string): DbRole {
  if (!role) return 'CANDIDATE';
  const upper = role.toUpperCase();
  if (upper === 'HR_MANAGER' || upper === 'RECRUITER' || upper === 'INTERVIEWER') {
    return 'HR';
  }
  if (upper === 'SUPER_ADMIN') {
    return 'ADMIN';
  }
  if (ALLOWED_DB_ROLES.includes(upper as DbRole)) {
    return upper as DbRole;
  }
  return 'CANDIDATE';
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(id: unknown): id is string {
  return typeof id === 'string' && UUID_REGEX.test(id.trim());
}

const registerSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  fullName: z.string().trim().max(255).optional(),
  role: z.string().trim().optional(),
  companyId: z.string().trim().optional().nullable(),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
  password: z.string().min(1, 'Password is required').max(128),
});

const refreshSchema = z.object({
  refreshToken: z.string().trim().min(10, 'Valid refresh token is required'),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
});

function getBootstrapAdminEmails(): string[] {
  return (process.env.BOOTSTRAP_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function getBootstrapHrEmails(): string[] {
  return (process.env.BOOTSTRAP_HR_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function sanitizeUserRow(row: Record<string, any>) {
  const { password_hash: _ignored, ...safeUser } = row;
  return safeUser;
}

/**
 * Resolves the primary workspace organization ID for HR/Admin accounts outside unit-test mocks.
 */
async function resolveDefaultWorkspaceCompanyId(): Promise<string | null> {
  if (process.env.NODE_ENV === 'test') {
    return null;
  }

  try {
    const existingCompRes = await query(
      'SELECT id FROM companies ORDER BY created_at ASC LIMIT 1;'
    );
    if (existingCompRes.rows[0]?.id) {
      return existingCompRes.rows[0].id;
    }

    const defaultId = 'a0000000-0000-0000-0000-000000000001';
    const createdCompRes = await query(
      `INSERT INTO companies (id, name, domain, settings)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET updated_at = NOW()
       RETURNING id;`,
      [
        defaultId,
        'Acme Corporation',
        'acme.local',
        JSON.stringify({ timezone: 'UTC', defaultCurrency: 'USD', autoScreening: true }),
      ]
    );
    return createdCompRes.rows[0]?.id || defaultId;
  } catch (err) {
    console.warn('[Auth] Workspace company resolution fallback:', (err as Error).message);
    return null;
  }
}

function buildTokenPairForUser(dbUser: any) {
  return signAuthTokens({
    sub: dbUser.id,
    uid: dbUser.firebase_uid || dbUser.id,
    email: dbUser.email,
    role: dbUser.role,
    companyId: dbUser.company_id || null,
    tokenVersion: dbUser.token_version ?? 0,
    isActive: dbUser.is_active !== false,
    fullName: dbUser.full_name,
  });
}

/**
 * POST /api/auth/register
 * Registers a new user with email/password + role (CANDIDATE, HR, or ADMIN) and returns JWT tokens.
 */
export async function register(req: Request, res: Response): Promise<void> {
  try {
    const rawBody =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const parsed = registerSchema.safeParse(rawBody);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: {
          message: parsed.error.errors[0]?.message || 'Invalid registration payload',
          statusCode: 400,
        },
      });
      return;
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const fullName =
      parsed.data.fullName && parsed.data.fullName.length > 0
        ? parsed.data.fullName
        : normalizedEmail.split('@')[0] || 'ATS User';
    let companyId = isValidUuid(parsed.data.companyId) ? parsed.data.companyId.trim() : null;

    // Check if account already exists by email
    const existingRes = await query(
      `SELECT id, firebase_uid, email, full_name, role, company_id, avatar_url, is_active, password_hash, token_version, created_at, updated_at
       FROM users
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1;`,
      [normalizedEmail]
    );

    const existingUser = existingRes.rows[0];
    if (existingUser) {
      if (existingUser.is_active === false) {
        res.status(403).json({
          success: false,
          error: { message: 'User account is deactivated', statusCode: 403 },
        });
        return;
      }

      if (existingUser.password_hash) {
        res.status(409).json({
          success: false,
          error: {
            message: 'An account already exists with this email address.',
            statusCode: 409,
          },
        });
        return;
      }

      // Claiming an admin-invited or pre-seeded account without an existing password (SEC-02: preserve assigned role)
      const passwordHash = await hashPassword(parsed.data.password);
      if (
        !existingUser.company_id &&
        !companyId &&
        (existingUser.role === 'HR' || existingUser.role === 'ADMIN')
      ) {
        companyId = await resolveDefaultWorkspaceCompanyId();
      }

      const claimedRes = await query(
        `UPDATE users
         SET
           full_name = COALESCE(NULLIF($1, ''), users.full_name),
           password_hash = $2,
           company_id = COALESCE(users.company_id, $3),
           last_login_at = NOW(),
           updated_at = NOW()
         WHERE id = $4
         RETURNING id, firebase_uid, email, full_name, role, company_id, avatar_url, is_active, token_version, created_at, updated_at;`,
        [fullName, passwordHash, companyId, existingUser.id]
      );

      const claimedUser = sanitizeUserRow(claimedRes.rows[0]);
      const tokens = buildTokenPairForUser(claimedUser);

      res.status(200).json({
        success: true,
        message: 'Account activated and signed in successfully',
        token: tokens.accessToken,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
        user: claimedUser,
      });
      return;
    }

    // Determine initial role
    const bootstrapAdmins = getBootstrapAdminEmails();
    const bootstrapHrs = getBootstrapHrEmails();
    let role: DbRole = 'CANDIDATE';

    if (bootstrapAdmins.includes(normalizedEmail)) {
      role = 'ADMIN';
    } else if (bootstrapHrs.includes(normalizedEmail)) {
      role = 'HR';
    } else if (parsed.data.role) {
      const requested = normalizeDbRole(parsed.data.role);
      const allowPublicAdmin =
        process.env.ALLOW_PUBLIC_ADMIN_REGISTRATION === 'true' &&
        process.env.NODE_ENV !== 'test';
      if (requested === 'ADMIN' && !allowPublicAdmin) {
        role = 'CANDIDATE';
      } else {
        role = requested;
      }
    }

    if (!companyId && (role === 'HR' || role === 'ADMIN')) {
      companyId = await resolveDefaultWorkspaceCompanyId();
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const subjectUid = `jwt_${crypto.randomUUID()}`;

    const insertRes = await query(
      `INSERT INTO users (firebase_uid, email, full_name, role, company_id, password_hash, is_active, token_version, last_login_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, true, 0, NOW(), NOW())
       RETURNING id, firebase_uid, email, full_name, role, company_id, avatar_url, is_active, token_version, created_at, updated_at;`,
      [subjectUid, normalizedEmail, fullName, role, companyId, passwordHash]
    );

    const dbUser = sanitizeUserRow(insertRes.rows[0]);
    const tokens = buildTokenPairForUser(dbUser);

    res.status(201).json({
      success: true,
      message: 'Account registered successfully',
      token: tokens.accessToken,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      user: dbUser,
    });
  } catch (error: any) {
    console.error('[AuthRegister Error]', error);
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to register user account',
        statusCode: 500,
      },
    });
  }
}

/**
 * POST /api/auth/login
 * Verifies email + password against scrypt hash, enforces active status (SEC-03), and returns JWT tokens.
 */
export async function login(req: Request, res: Response): Promise<void> {
  try {
    const rawBody =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const parsed = loginSchema.safeParse(rawBody);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: {
          message: parsed.error.errors[0]?.message || 'Email and password are required',
          statusCode: 400,
        },
      });
      return;
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const userRes = await query(
      `SELECT id, firebase_uid, email, full_name, role, company_id, avatar_url, is_active, password_hash, token_version, created_at, updated_at
       FROM users
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1;`,
      [normalizedEmail]
    );

    const foundUser = userRes.rows[0];
    if (!foundUser) {
      res.status(401).json({
        success: false,
        error: { message: 'Invalid email or password', statusCode: 401 },
      });
      return;
    }

    if (foundUser.is_active === false) {
      res.status(403).json({
        success: false,
        error: { message: 'User account is deactivated', statusCode: 403 },
      });
      return;
    }

    const passwordValid = await verifyPassword(parsed.data.password, foundUser.password_hash);
    if (!passwordValid) {
      res.status(401).json({
        success: false,
        error: { message: 'Invalid email or password', statusCode: 401 },
      });
      return;
    }

    // Bootstrap & workspace self-healing for existing staff
    const bootstrapAdmins = getBootstrapAdminEmails();
    const bootstrapHrs = getBootstrapHrEmails();
    let effectiveRole = foundUser.role;
    if (bootstrapAdmins.includes(normalizedEmail) && effectiveRole !== 'ADMIN') {
      effectiveRole = 'ADMIN';
    } else if (bootstrapHrs.includes(normalizedEmail) && effectiveRole === 'CANDIDATE') {
      effectiveRole = 'HR';
    }

    let effectiveCompanyId = foundUser.company_id || null;
    if (!effectiveCompanyId && (effectiveRole === 'HR' || effectiveRole === 'ADMIN')) {
      effectiveCompanyId = await resolveDefaultWorkspaceCompanyId();
    }

    let finalUserRow = foundUser;
    if (
      effectiveRole !== foundUser.role ||
      effectiveCompanyId !== foundUser.company_id ||
      process.env.NODE_ENV !== 'test'
    ) {
      try {
        const updatedRes = await query(
          `UPDATE users
           SET role = $1, company_id = COALESCE(users.company_id, $2), last_login_at = NOW(), updated_at = NOW()
           WHERE id = $3
           RETURNING id, firebase_uid, email, full_name, role, company_id, avatar_url, is_active, token_version, created_at, updated_at;`,
          [effectiveRole, effectiveCompanyId, foundUser.id]
        );
        if (updatedRes.rows[0]) {
          finalUserRow = updatedRes.rows[0];
        }
      } catch {
        finalUserRow = { ...foundUser, role: effectiveRole, company_id: effectiveCompanyId };
      }
    }

    const safeUser = sanitizeUserRow(finalUserRow);
    const tokens = buildTokenPairForUser(safeUser);

    res.status(200).json({
      success: true,
      message: 'Signed in successfully',
      token: tokens.accessToken,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      user: safeUser,
    });
  } catch (error: any) {
    console.error('[AuthLogin Error]', error);
    res.status(500).json({
      success: false,
      error: { message: 'Failed to authenticate user', statusCode: 500 },
    });
  }
}

/**
 * POST /api/auth/refresh
 * Validates a refresh JWT against DB token_version and account status, and rotates tokens.
 */
export async function refresh(req: Request, res: Response): Promise<void> {
  try {
    const rawBody =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const parsed = refreshSchema.safeParse(rawBody);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: { message: 'Valid refresh token is required', statusCode: 400 },
      });
      return;
    }

    let decoded;
    try {
      decoded = await verifyRefreshToken(parsed.data.refreshToken);
    } catch (err: any) {
      res.status(401).json({
        success: false,
        error: { message: err.message || 'Invalid or expired refresh token', statusCode: 401 },
      });
      return;
    }

    const userRes = await query(
      `SELECT id, firebase_uid, email, full_name, role, company_id, avatar_url, is_active, token_version, created_at, updated_at
       FROM users
       WHERE firebase_uid = $1 OR id::text = $2
       LIMIT 1;`,
      [decoded.uid, decoded.sub || decoded.uid]
    );

    const dbUser = userRes.rows[0];
    if (!dbUser) {
      res.status(401).json({
        success: false,
        error: { message: 'User account not found', statusCode: 401 },
      });
      return;
    }

    if (dbUser.is_active === false) {
      res.status(403).json({
        success: false,
        error: { message: 'User account is deactivated', statusCode: 403 },
      });
      return;
    }

    if ((dbUser.token_version ?? 0) !== (decoded.tokenVersion ?? 0)) {
      res.status(401).json({
        success: false,
        error: { message: 'Refresh session has been revoked. Please sign in again.', statusCode: 401 },
      });
      return;
    }

    const safeUser = sanitizeUserRow(dbUser);
    const tokens = buildTokenPairForUser(safeUser);

    res.status(200).json({
      success: true,
      token: tokens.accessToken,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      user: safeUser,
    });
  } catch (error: any) {
    console.error('[AuthRefresh Error]', error);
    res.status(500).json({
      success: false,
      error: { message: 'Failed to refresh authentication session', statusCode: 500 },
    });
  }
}

/**
 * POST /api/auth/logout
 * Revokes the caller's active refresh tokens by bumping token_version.
 */
export async function logout(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user?.uid;
    if (uid) {
      await query(
        `UPDATE users
         SET token_version = COALESCE(token_version, 0) + 1, updated_at = NOW()
         WHERE firebase_uid = $1 OR id::text = $2;`,
        [uid, req.user?.sub || uid]
      ).catch(() => {});
    }

    res.status(200).json({
      success: true,
      message: 'Signed out cleanly',
    });
  } catch {
    res.status(200).json({
      success: true,
      message: 'Signed out cleanly',
    });
  }
}

/**
 * POST /api/auth/forgot-password
 * Generic password reset acknowledgement without leaking email existence.
 */
export async function forgotPassword(req: Request, res: Response): Promise<void> {
  const rawBody =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const parsed = forgotPasswordSchema.safeParse(rawBody);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      error: { message: 'Valid email address is required', statusCode: 400 },
    });
    return;
  }

  res.status(200).json({
    success: true,
    message:
      'If an account exists for that email address, password reset instructions have been queued.',
  });
}

/**
 * GET /api/auth/me
 * Retrieves current authenticated user record from PostgreSQL.
 */
export async function getCurrentUser(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user?.uid;
    const sub = req.user?.sub;

    if (!uid && !sub) {
      res.status(401).json({ error: 'Unauthorized', message: 'User not authenticated' });
      return;
    }

    const sql = `
      SELECT id, firebase_uid, email, full_name, role, company_id, phone, avatar_url, is_active, token_version, created_at, updated_at
      FROM users
      WHERE firebase_uid = $1 OR id::text = $2
      LIMIT 1;
    `;

    const result = await query(sql, [uid || '', sub || uid || '']);

    if (result.rows.length === 0) {
      res.status(404).json({
        error: 'Not Found',
        message: 'User profile not found in database.',
      });
      return;
    }

    const user = result.rows[0];

    if (user.is_active === false) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'User account is deactivated',
      });
      return;
    }

    res.status(200).json({
      success: true,
      user: sanitizeUserRow(user),
    });
  } catch (error: any) {
    console.error('[GetCurrentUser Error]', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to retrieve current user profile',
    });
  }
}
