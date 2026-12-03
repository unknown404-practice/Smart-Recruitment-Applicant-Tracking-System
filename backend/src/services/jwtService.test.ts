import {
  signAccessToken,
  signRefreshToken,
  signAuthTokens,
  verifyAccessToken,
  verifyRefreshToken,
} from './jwtService';
import { hashPassword, verifyPassword } from './passwordService';

describe('JWT & Password Cryptography Services', () => {
  const sampleClaims = {
    sub: '11111111-1111-4111-8111-111111111111',
    uid: 'jwt_11111111-1111-4111-8111-111111111111',
    email: 'hr@example.com',
    role: 'HR',
    companyId: 'a0000000-0000-0000-0000-000000000001',
    tokenVersion: 0,
    isActive: true,
    fullName: 'Helen Recruiter',
  };

  describe('Password Hashing (scrypt)', () => {
    it('hashes and verifies matching passwords cleanly with per-user salts', async () => {
      const hashA = await hashPassword('StrongPass123!');
      const hashB = await hashPassword('StrongPass123!');

      expect(hashA).toMatch(/^scrypt:[a-f0-9]+:[a-f0-9]+$/);
      expect(hashA).not.toBe(hashB);
      expect(await verifyPassword('StrongPass123!', hashA)).toBe(true);
      expect(await verifyPassword('WrongPass999!', hashA)).toBe(false);
    });
  });

  describe('JWT Signing & Strict Verification', () => {
    it('signs and verifies access tokens with role and companyId claims', async () => {
      const token = signAccessToken(sampleClaims);
      const decoded = await verifyAccessToken(token);

      expect(decoded.uid).toBe(sampleClaims.uid);
      expect(decoded.email).toBe('hr@example.com');
      expect(decoded.role).toBe('HR');
      expect(decoded.companyId).toBe(sampleClaims.companyId);
      expect(decoded.tokenType).toBe('access');
    });

    it('enforces strict separation between access and refresh token types', async () => {
      const { accessToken, refreshToken } = signAuthTokens(sampleClaims);

      await expect(verifyRefreshToken(accessToken)).rejects.toThrow();
      await expect(verifyAccessToken(refreshToken)).rejects.toThrow();

      const decodedRefresh = await verifyRefreshToken(refreshToken);
      expect(decodedRefresh.tokenType).toBe('refresh');
    });

    it('rejects alg=none unsigned tokens and tampered signatures', async () => {
      const token = signRefreshToken(sampleClaims);
      const [, payload] = token.split('.');
      const unsignedHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      await expect(verifyRefreshToken(`${unsignedHeader}.${payload}.`)).rejects.toThrow(
        /Unsupported JWT signing algorithm|Incomplete/
      );

      const tampered = `${token.slice(0, -4)}zzzz`;
      await expect(verifyRefreshToken(tampered)).rejects.toThrow(/Invalid JWT signature/);
    });
  });
});
