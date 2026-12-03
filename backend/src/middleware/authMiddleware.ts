import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../services/jwtService';

export interface AuthenticatedUser {
  sub?: string;
  uid: string;
  email?: string;
  role: string;
  hasRoleClaim?: boolean;
  companyId?: string | null;
  tokenVersion?: number;
  isActive?: boolean;
  [key: string]: unknown;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

/**
 * JWT Authentication Middleware:
 * Validates signed HS256 JWT Access Token from Authorization header (Bearer <token>).
 * Case-insensitive scheme match per RFC 6750 (SEC-05).
 * Guards against array headers and deactivated accounts (SEC-03).
 */
export async function authenticateJwt(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawHeader = req.headers.authorization;
    const authHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!authHeader) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Authorization header missing or invalid format. Expected "Bearer <token>"',
      });
      return;
    }

    const match = authHeader.match(/^Bearer\s+(\S+)/i);
    if (!match || !match[1]) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Authorization header missing or invalid format. Expected "Bearer <token>"',
      });
      return;
    }

    const token = match[1].trim();
    if (!token) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Bearer token string is empty',
      });
      return;
    }

    const decodedToken = await verifyAccessToken(token);

    const rawIsActive = decodedToken.isActive ?? decodedToken.is_active;
    const isUserActive = rawIsActive === undefined ? true : Boolean(rawIsActive);
    if (!isUserActive) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'User account is deactivated',
      });
      return;
    }

    req.user = {
      ...decodedToken,
      sub: decodedToken.sub || decodedToken.uid,
      uid: decodedToken.uid,
      email: decodedToken.email,
      role: (decodedToken.role as string) || 'CANDIDATE',
      hasRoleClaim: typeof decodedToken.role === 'string' && decodedToken.role.trim().length > 0,
      companyId: (decodedToken.companyId as string) || (decodedToken.company_id as string) || null,
      tokenVersion: decodedToken.tokenVersion ?? 0,
      isActive: isUserActive,
    };

    next();
  } catch (error: any) {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid or expired JWT access token',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
}

/**
 * Optional JWT Authentication Middleware:
 * Inspects Authorization header if provided and populates req.user.
 * If absent or invalid, seamlessly allows request to proceed as anonymous guest.
 */
export async function optionalAuthenticateJwt(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawHeader = req.headers.authorization;
    const authHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!authHeader) {
      return next();
    }

    const match = authHeader.match(/^Bearer\s+(\S+)/i);
    if (!match || !match[1]) {
      return next();
    }

    const token = match[1].trim();
    if (!token) {
      return next();
    }

    const decodedToken = await verifyAccessToken(token);
    const rawIsActive = decodedToken.isActive ?? decodedToken.is_active;
    const isUserActive = rawIsActive === undefined ? true : Boolean(rawIsActive);

    if (isUserActive) {
      req.user = {
        ...decodedToken,
        sub: decodedToken.sub || decodedToken.uid,
        uid: decodedToken.uid,
        email: decodedToken.email,
        role: (decodedToken.role as string) || 'CANDIDATE',
        hasRoleClaim: typeof decodedToken.role === 'string' && decodedToken.role.trim().length > 0,
        companyId: (decodedToken.companyId as string) || null,
        tokenVersion: decodedToken.tokenVersion ?? 0,
        isActive: isUserActive,
      };
    }
  } catch {
    // Allow unauthenticated guest requests cleanly
  }
  next();
}

/**
 * Role hierarchy levels for RBAC (SEC-06):
 * SUPER_ADMIN (40) > ADMIN (30) > HR (20) > CANDIDATE (10)
 */
const ROLE_HIERARCHY: Record<string, number> = {
  SUPER_ADMIN: 40,
  ADMIN: 30,
  HR: 20,
  HR_MANAGER: 20,
  RECRUITER: 20,
  INTERVIEWER: 20,
  CANDIDATE: 10,
};

/**
 * Role-Based Access Control (RBAC) Middleware:
 * Restricts access to endpoints based on allowed roles and hierarchy.
 */
export function requireRole(allowedRoles: string[]) {
  const normalizedAllowed = allowedRoles.map((r) => r.toUpperCase());

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Authentication required prior to role verification',
      });
      return;
    }

    if (req.user.isActive === false || (req.user as any).is_active === false) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'User account is deactivated',
      });
      return;
    }

    const userRole = (req.user.role || 'CANDIDATE').toUpperCase();

    if (normalizedAllowed.includes(userRole)) {
      next();
      return;
    }

    const userLevel = ROLE_HIERARCHY[userRole] ?? 0;
    const minAllowedLevel = Math.min(
      ...normalizedAllowed.map((r) => ROLE_HIERARCHY[r] ?? Infinity)
    );

    if (minAllowedLevel !== Infinity && userLevel >= minAllowedLevel) {
      next();
      return;
    }

    res.status(403).json({
      error: 'Forbidden',
      message: `Forbidden: User role "${userRole}" is not permitted to access this resource`,
      allowedRoles: normalizedAllowed,
    });
  };
}
