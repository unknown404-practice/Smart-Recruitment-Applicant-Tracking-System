import path from 'path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const entrypoint = require('../../scripts/render-entrypoint');

describe('Render Production Entrypoint (scripts/render-entrypoint.js)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  describe('resolveSslConfig', () => {
    it('returns rejectUnauthorized: false when DB_SSL=true', () => {
      process.env.DB_SSL = 'true';
      expect(entrypoint.resolveSslConfig()).toEqual({ rejectUnauthorized: false });
    });

    it('returns undefined when DB_SSL=false even if RENDER=true', () => {
      process.env.DB_SSL = 'false';
      process.env.RENDER = 'true';
      process.env.DATABASE_URL = 'postgresql://user:pass@host/db?sslmode=require';
      expect(entrypoint.resolveSslConfig()).toBeUndefined();
    });

    it('auto-enables SSL on Render when DATABASE_URL is set and DB_SSL is unset', () => {
      delete process.env.DB_SSL;
      process.env.RENDER = 'true';
      process.env.DATABASE_URL = 'postgresql://user:pass@dpg-123-a/smart_ats_db';
      expect(entrypoint.resolveSslConfig()).toEqual({ rejectUnauthorized: false });
    });

    it('auto-enables SSL when DATABASE_URL contains sslmode=require', () => {
      delete process.env.DB_SSL;
      delete process.env.RENDER;
      process.env.DATABASE_URL = 'postgresql://user:pass@host/db?sslmode=require';
      expect(entrypoint.resolveSslConfig()).toEqual({ rejectUnauthorized: false });
    });
  });

  describe('resolveMigrationsDir', () => {
    it('resolves the repository database/migrations directory', () => {
      const dir = entrypoint.resolveMigrationsDir();
      expect(dir).toBeTruthy();
      expect(path.basename(dir)).toBe('migrations');
    });
  });

  describe('runMigrations', () => {
    it('acquires advisory lock, applies pending migrations transactionally, and unlocks', async () => {
      const executedQueries: string[] = [];
      const mockClient = {
        query: jest.fn(async (sql: string) => {
          executedQueries.push(sql);
          if (sql.includes('SELECT version FROM schema_migrations')) {
            // Mark all but the last migration as already applied
            return {
              rows: [
                { version: '001_users_companies.sql' },
                { version: '002_jobs_candidates_applications.sql' },
                { version: '003_interviews_offers_notifications.sql' },
                { version: '004_schema_hardening.sql' },
                { version: '005_job_composite_indexes.sql' },
                { version: '006_candidate_search_indexes.sql' },
                { version: '006_interview_interviewer_and_conflicts.sql' },
                { version: '007_candidate_profile_location.sql' },
                { version: '008_interview_scheduling.sql' },
                { version: '009_interview_reschedule_and_scorecards.sql' },
                { version: '010_notifications_enhancement.sql' },
                { version: '011_offer_templates_and_snapshots.sql' },
                { version: '012_offer_candidate_ownership_security.sql' },
                { version: '012_onboarding_tasks.sql' },
                { version: '013_unified_activity_log.sql' },
                { version: '014_hiring_analytics_functions.sql' },
              ],
              rowCount: 16,
            };
          }
          return { rows: [], rowCount: 0 };
        }),
        release: jest.fn(),
      };
      const mockPool = {
        connect: jest.fn().mockResolvedValue(mockClient),
      };

      await entrypoint.runMigrations(mockPool);

      expect(executedQueries[0]).toContain('pg_advisory_lock');
      expect(executedQueries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS schema_migrations'))).toBe(true);
      expect(executedQueries.some((q) => q === 'BEGIN')).toBe(true);
      expect(executedQueries.some((q) => q.includes('015_jwt_authentication.sql') || q.includes('password_hash'))).toBe(
        true
      );
      expect(executedQueries.some((q) => q === 'COMMIT')).toBe(true);
      expect(executedQueries[executedQueries.length - 1]).toContain('pg_advisory_unlock');
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it('rolls back transaction and releases advisory lock if a migration fails', async () => {
      const executedQueries: string[] = [];
      const mockClient = {
        query: jest.fn(async (sql: string) => {
          executedQueries.push(sql);
          if (sql.includes('SELECT version FROM schema_migrations')) {
            return { rows: [{ version: '001_users_companies.sql' }], rowCount: 1 };
          }
          if (sql.includes('CREATE TABLE IF NOT EXISTS jobs')) {
            throw new Error('simulated SQL failure');
          }
          return { rows: [], rowCount: 0 };
        }),
        release: jest.fn(),
      };
      const mockPool = {
        connect: jest.fn().mockResolvedValue(mockClient),
      };

      await expect(entrypoint.runMigrations(mockPool)).rejects.toThrow('simulated SQL failure');
      expect(executedQueries).toContain('ROLLBACK');
      expect(executedQueries[executedQueries.length - 1]).toContain('pg_advisory_unlock');
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });
  });

  describe('ensureSeedUsers', () => {
    it('skips seeding when SEED_DEMO_USERS=false', async () => {
      process.env.SEED_DEMO_USERS = 'false';
      const mockPool = { query: jest.fn() };

      await entrypoint.ensureSeedUsers(mockPool);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('seeds default company and demo users with ON CONFLICT DO NOTHING and backfills missing hashes', async () => {
      delete process.env.SEED_DEMO_USERS;
      const queries: Array<{ sql: string; params: unknown[] }> = [];
      const mockPool = {
        query: jest.fn(async (sql: string, params: unknown[] = []) => {
          queries.push({ sql, params });
          if (sql.includes('SELECT id, password_hash FROM users')) {
            if (params[0] === 'hr@ats.local') {
              return { rows: [{ id: 'hr-uuid', password_hash: null }], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 1 };
        }),
      };

      await entrypoint.ensureSeedUsers(mockPool);

      expect(queries.some((q) => q.sql.includes('INSERT INTO companies'))).toBe(true);
      const userInserts = queries.filter((q) => q.sql.includes('INSERT INTO users'));
      expect(userInserts).toHaveLength(2); // admin and candidate
      for (const ins of userInserts) {
        expect(ins.sql).toContain('ON CONFLICT DO NOTHING');
      }
      const userUpdates = queries.filter((q) => q.sql.includes('UPDATE users SET password_hash'));
      expect(userUpdates).toHaveLength(1);
      expect(userUpdates[0].params[1]).toBe('hr-uuid');
    });
  });
});
