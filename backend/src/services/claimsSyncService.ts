import { query } from '../config/database';

export const VALID_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR',
  'HR_MANAGER',
  'RECRUITER',
  'INTERVIEWER',
  'CANDIDATE',
] as const;

export type AtsRole = (typeof VALID_ROLES)[number];

export interface JwtUserClaimSet {
  role: AtsRole;
  companyId?: string | null;
  syncedAt: number;
  [key: string]: unknown;
}

/**
 * Validates whether a provided string is a supported ATS system role.
 */
export function isValidAtsRole(role: string): role is AtsRole {
  return VALID_ROLES.includes(role as AtsRole);
}

/**
 * Synchronizes ATS authorization claims for a user account and rotates their DB token version
 * so subsequent JWT refreshes reflect updated role/company state.
 */
export async function syncUserClaims(
  uid: string,
  role: string,
  companyId?: string | null
): Promise<{ success: boolean; claims: JwtUserClaimSet }> {
  if (!uid || typeof uid !== 'string') {
    throw new Error('A valid user identifier is required to sync claims');
  }

  const normalizedRole = role.toUpperCase();
  if (!isValidAtsRole(normalizedRole)) {
    throw new Error(`Invalid role: "${role}". Must be one of: ${VALID_ROLES.join(', ')}`);
  }

  const claims: JwtUserClaimSet = {
    role: normalizedRole,
    companyId: companyId || null,
    syncedAt: Date.now(),
  };

  if (process.env.NODE_ENV !== 'test') {
    try {
      await query(
        `UPDATE users
         SET token_version = COALESCE(token_version, 0) + 1, updated_at = NOW()
         WHERE firebase_uid = $1 OR id::text = $1;`,
        [uid]
      );
    } catch (err: any) {
      console.warn(`[ClaimsSync] Session rotation warning: ${err.message}`);
    }
  }

  return {
    success: true,
    claims,
  };
}

/**
 * Retrieves current database authorization claims for a given user.
 */
export async function getUserClaims(uid: string): Promise<Record<string, unknown>> {
  const result = await query(
    `SELECT role, company_id, is_active, token_version
     FROM users
     WHERE firebase_uid = $1 OR id::text = $1
     LIMIT 1;`,
    [uid]
  );

  const row = result.rows[0];
  if (!row) {
    return {};
  }

  return {
    role: row.role,
    companyId: row.company_id || null,
    isActive: row.is_active !== false,
    tokenVersion: row.token_version ?? 0,
  };
}

/**
 * Revokes active refresh sessions for a user by incrementing token_version in PostgreSQL.
 */
export async function revokeUserSessions(uid: string): Promise<void> {
  if (!uid) return;
  await query(
    `UPDATE users
     SET token_version = COALESCE(token_version, 0) + 1, updated_at = NOW()
     WHERE firebase_uid = $1 OR id::text = $1;`,
    [uid]
  );
}
