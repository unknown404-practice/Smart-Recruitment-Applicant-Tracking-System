import { syncUserClaims, isValidAtsRole, getUserClaims, revokeUserSessions } from './claimsSyncService';

const mockQuery = jest.fn();

jest.mock('../config/database', () => ({
  query: (...args: any[]) => mockQuery(...args),
}));

describe('Claims Sync Service (JWT / DB Session Rotation)', () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  describe('isValidAtsRole', () => {
    it('should validate allowed ATS roles', () => {
      expect(isValidAtsRole('ADMIN')).toBe(true);
      expect(isValidAtsRole('CANDIDATE')).toBe(true);
      expect(isValidAtsRole('HR_MANAGER')).toBe(true);
      expect(isValidAtsRole('INVALID_ROLE')).toBe(false);
    });
  });

  describe('syncUserClaims', () => {
    it('should validate and normalize claims for valid user and role', async () => {
      const result = await syncUserClaims('user-123', 'admin', 'comp-999');

      expect(result.success).toBe(true);
      expect(result.claims.role).toBe('ADMIN');
      expect(result.claims.companyId).toBe('comp-999');
    });

    it('should throw an error for an invalid role', async () => {
      await expect(syncUserClaims('user-123', 'SUPERMAN')).rejects.toThrow(/Invalid role/);
    });

    it('should throw an error if UID is missing', async () => {
      await expect(syncUserClaims('', 'ADMIN')).rejects.toThrow(/valid user identifier is required/);
    });
  });

  describe('getUserClaims & revokeUserSessions', () => {
    it('should retrieve existing database authorization claims', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            role: 'HR',
            company_id: 'comp-456',
            is_active: true,
            token_version: 2,
          },
        ],
      });

      const claims = await getUserClaims('user-123');
      expect(claims).toEqual({
        role: 'HR',
        companyId: 'comp-456',
        isActive: true,
        tokenVersion: 2,
      });
    });

    it('should revoke refresh sessions by incrementing token_version', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      await revokeUserSessions('user-123');
      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining('token_version = COALESCE(token_version, 0) + 1'),
        ['user-123']
      );
    });
  });
});
