import crypto from 'crypto';

export type JwtTokenType = 'access' | 'refresh';

export interface JwtUserClaims {
  sub: string;
  uid: string;
  email: string;
  role: string;
  companyId?: string | null;
  tokenVersion?: number;
  isActive?: boolean;
  fullName?: string;
}

export interface DecodedJwtPayload extends JwtUserClaims {
  tokenType: JwtTokenType;
  jti: string;
  iat: number;
  exp: number;
  [key: string]: unknown;
}

const DEFAULT_DEV_ACCESS_SECRET = 'smart-ats-dev-jwt-access-secret-32chars-min';
const DEFAULT_DEV_REFRESH_SECRET = 'smart-ats-dev-jwt-refresh-secret-32chars-min';

const ACCESS_TTL_SECONDS = parseInt(process.env.JWT_ACCESS_TTL_SECONDS || '3600', 10); // 1 hour
const REFRESH_TTL_SECONDS = parseInt(process.env.JWT_REFRESH_TTL_SECONDS || '604800', 10); // 7 days

function getJwtSecret(type: JwtTokenType): string {
  const isStrictEnv =
    process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test';

  const accessSecret = process.env.JWT_SECRET?.trim() || '';
  const refreshSecret = process.env.JWT_REFRESH_SECRET?.trim() || '';

  if (isStrictEnv) {
    if (accessSecret.length < 32 || refreshSecret.length < 32) {
      throw new Error(
        'JWT_SECRET and JWT_REFRESH_SECRET must both be configured with at least 32 characters outside development/test.'
      );
    }
    if (accessSecret === refreshSecret) {
      throw new Error(
        'JWT_REFRESH_SECRET must be distinct from JWT_SECRET outside development/test.'
      );
    }
    return type === 'access' ? accessSecret : refreshSecret;
  }

  const configured =
    type === 'access' ? accessSecret : refreshSecret || accessSecret;
  if (configured.length >= 16) {
    return configured;
  }

  return type === 'access' ? DEFAULT_DEV_ACCESS_SECRET : DEFAULT_DEV_REFRESH_SECRET;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLength), 'base64');
}

function signToken(
  claims: JwtUserClaims,
  tokenType: JwtTokenType,
  ttlSeconds: number
): string {
  const secret = getJwtSecret(tokenType);
  const nowSeconds = Math.floor(Date.now() / 1000);

  const header = { alg: 'HS256', typ: 'JWT' };
  const payload: DecodedJwtPayload = {
    sub: claims.sub,
    uid: claims.uid,
    email: claims.email,
    role: (claims.role || 'CANDIDATE').toUpperCase(),
    companyId: claims.companyId ?? null,
    tokenVersion: claims.tokenVersion ?? 0,
    isActive: claims.isActive !== false,
    fullName: claims.fullName,
    tokenType,
    jti: crypto.randomUUID(),
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const signature = crypto.createHmac('sha256', secret).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

function verifyToken(token: string, expectedType: JwtTokenType): DecodedJwtPayload {
  if (!token || typeof token !== 'string') {
    throw new Error('Authentication token is missing');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT token format');
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  if (!encodedHeader || !encodedPayload || !encodedSignature) {
    throw new Error('Incomplete JWT token segments');
  }

  let header: { alg?: string; typ?: string };
  try {
    header = JSON.parse(base64UrlDecode(encodedHeader).toString('utf8'));
  } catch {
    throw new Error('Invalid JWT header encoding');
  }

  // Strictly enforce HS256 to block alg:none and key-confusion attacks
  if (header.alg !== 'HS256') {
    throw new Error('Unsupported JWT signing algorithm');
  }

  const secret = getJwtSecret(expectedType);
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(signingInput).digest();
  const actualSig = base64UrlDecode(encodedSignature);

  if (
    actualSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(actualSig, expectedSig)
  ) {
    throw new Error('Invalid JWT signature');
  }

  let payload: DecodedJwtPayload;
  try {
    payload = JSON.parse(base64UrlDecode(encodedPayload).toString('utf8'));
  } catch {
    throw new Error('Invalid JWT payload encoding');
  }

  if (payload.tokenType !== expectedType) {
    throw new Error(`Invalid token type: expected ${expectedType}`);
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) {
    throw new Error('JWT token has expired');
  }

  if (!payload.uid || !payload.email) {
    throw new Error('JWT payload missing required subject identity');
  }

  return payload;
}

export function signAccessToken(claims: JwtUserClaims): string {
  return signToken(claims, 'access', ACCESS_TTL_SECONDS);
}

export function signRefreshToken(claims: JwtUserClaims): string {
  return signToken(claims, 'refresh', REFRESH_TTL_SECONDS);
}

export function signAuthTokens(claims: JwtUserClaims): {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
} {
  return {
    accessToken: signAccessToken(claims),
    refreshToken: signRefreshToken(claims),
    expiresIn: ACCESS_TTL_SECONDS,
  };
}

export async function verifyAccessToken(token: string): Promise<DecodedJwtPayload> {
  return verifyToken(token, 'access');
}

export async function verifyRefreshToken(token: string): Promise<DecodedJwtPayload> {
  return verifyToken(token, 'refresh');
}
