const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Pool } = require('pg');
require('dotenv').config();

function resolveHashPassword() {
  try {
    return require('../dist/services/passwordService').hashPassword;
  } catch {
    try {
      return require('../src/services/passwordService').hashPassword;
    } catch {
      return (password) =>
        new Promise((resolve, reject) => {
          const salt = crypto.randomBytes(16).toString('hex');
          crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
            if (err) return reject(err);
            resolve(`scrypt:${salt}:${derivedKey.toString('hex')}`);
          });
        });
    }
  }
}

const hashPassword = resolveHashPassword();

const MIGRATION_LOCK_ID = 849203948;

function resolveSslConfig() {
  const buildSsl = () => {
    const ca = process.env.DB_SSL_CA
      ? process.env.DB_SSL_CA.replace(/\\n/g, '\n')
      : undefined;
    const rejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false';
    return ca ? { rejectUnauthorized, ca } : { rejectUnauthorized };
  };

  if (process.env.DB_SSL === 'true') {
    return buildSsl();
  }
  if (process.env.DB_SSL === 'false') {
    return undefined;
  }
  if (
    process.env.DATABASE_URL &&
    (process.env.DATABASE_URL.includes('sslmode=require') || process.env.RENDER === 'true')
  ) {
    return buildSsl();
  }
  return undefined;
}

function createPool() {
  const ssl = resolveSslConfig();
  if (process.env.DATABASE_URL) {
    return new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl,
    });
  }
  return new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    database: process.env.DB_NAME || 'smart_ats_db',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres',
    ssl,
  });
}

function resolveMigrationsDir() {
  const candidates = [
    path.resolve(__dirname, '../../database/migrations'),
    path.resolve(process.cwd(), '../database/migrations'),
    path.resolve(process.cwd(), 'database/migrations'),
    '/app/database/migrations',
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function waitForDatabase(pool) {
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      console.log(`[Render Entrypoint] Waiting for PostgreSQL (${attempt}/30): ${err.message}`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  throw new Error('PostgreSQL did not become ready within 60 seconds.');
}

async function runMigrations(pool) {
  const migrationsDir = resolveMigrationsDir();
  if (!migrationsDir) {
    console.log('[Render Entrypoint] No migrations directory found; skipping.');
    return;
  }

  const client = await pool.connect();
  let lockAcquired = false;

  try {
    await client.query('SELECT pg_advisory_lock($1);', [MIGRATION_LOCK_ID]);
    lockAcquired = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const appliedRes = await client.query('SELECT version FROM schema_migrations ORDER BY version ASC;');
    const appliedSet = new Set(appliedRes.rows.map((r) => r.version));

    // Sync if DB was previously initialized via docker_schema_migrations or raw SQL
    if (appliedSet.size === 0) {
      const dockerMigCheck = await client.query(`SELECT to_regclass('public.docker_schema_migrations') AS tbl;`);
      if (dockerMigCheck.rows[0]?.tbl) {
        const dockerApplied = await client.query('SELECT filename FROM docker_schema_migrations;');
        for (const row of dockerApplied.rows) {
          await client.query(
            'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING;',
            [row.filename]
          );
          appliedSet.add(row.filename);
        }
      }
    }

    const files = fs
      .readdirSync(migrationsDir)
      .filter((file) => file.endsWith('.sql'))
      .sort();

    if (appliedSet.size === 0) {
      const usersTableCheck = await client.query(`SELECT to_regclass('public.users') AS tbl;`);
      if (usersTableCheck.rows[0]?.tbl) {
        const passwordColCheck = await client.query(`
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'password_hash';
        `);
        for (const file of files) {
          if (file === '015_jwt_authentication.sql' && passwordColCheck.rowCount === 0) {
            continue;
          }
          await client.query(
            'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING;',
            [file]
          );
          appliedSet.add(file);
        }
        console.log('[Render Entrypoint] Detected existing initialized schema; synced schema_migrations.');
      }
    }

    const pending = files.filter((file) => !appliedSet.has(file));
    if (pending.length === 0) {
      console.log('[Render Entrypoint] Database schema is up to date.');
      return;
    }

    for (const file of pending) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      console.log(`[Render Entrypoint] Applying migration: ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING;', [
          file,
        ]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
    console.log(`[Render Entrypoint] Applied ${pending.length} migration(s) cleanly.`);
  } finally {
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1);', [MIGRATION_LOCK_ID]);
      } catch (unlockErr) {
        console.warn('[Render Entrypoint] Failed to release advisory lock:', unlockErr.message);
      }
    }
    client.release();
  }
}

async function ensureSeedUsers(pool) {
  if (process.env.SEED_DEMO_USERS === 'false') {
    console.log('[Render Entrypoint] SEED_DEMO_USERS=false; skipping demo user seeding.');
    return;
  }

  const defaultCompanyId = 'a0000000-0000-0000-0000-000000000001';
  await pool.query(
    `INSERT INTO companies (id, name, domain, settings)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO NOTHING;`,
    [
      defaultCompanyId,
      'Acme Corporation',
      'acme.local',
      JSON.stringify({ timezone: 'UTC', defaultCurrency: 'USD', autoScreening: true }),
    ]
  );

  const demoAccounts = [
    {
      uid: 'seed-admin-001',
      email: 'admin@ats.local',
      fullName: 'System Admin',
      role: 'ADMIN',
      companyId: defaultCompanyId,
      password: 'AdminPassword123!',
    },
    {
      uid: 'seed-hr-001',
      email: 'hr@ats.local',
      fullName: 'HR Manager',
      role: 'HR',
      companyId: defaultCompanyId,
      password: 'HrPassword123!',
    },
    {
      uid: 'seed-candidate-001',
      email: 'candidate@ats.local',
      fullName: 'Alex Candidate',
      role: 'CANDIDATE',
      companyId: null,
      password: 'CandidatePassword123!',
    },
  ];

  for (const acct of demoAccounts) {
    const existing = await pool.query(
      'SELECT id, password_hash FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1;',
      [acct.email]
    );
    if (existing.rowCount === 0) {
      const pwHash = await hashPassword(acct.password);
      await pool.query(
        `INSERT INTO users (firebase_uid, email, full_name, role, company_id, password_hash, is_active, token_version)
         VALUES ($1, $2, $3, $4, $5, $6, true, 0)
         ON CONFLICT DO NOTHING;`,
        [acct.uid, acct.email, acct.fullName, acct.role, acct.companyId, pwHash]
      );
      console.log(`[Render Entrypoint] Seeded demo user: ${acct.email} (${acct.role})`);
    } else if (!existing.rows[0].password_hash) {
      const pwHash = await hashPassword(acct.password);
      await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2;', [
        pwHash,
        existing.rows[0].id,
      ]);
      console.log(`[Render Entrypoint] Backfilled password hash for ${acct.email}`);
    }
  }
}

async function bootstrap() {
  const migrateOnly = process.argv.includes('--migrate-only');

  if (process.env.UPLOAD_DIR) {
    const resolvedUploadDir = path.resolve(process.env.UPLOAD_DIR);
    fs.mkdirSync(resolvedUploadDir, { recursive: true, mode: 0o750 });
  }

  const pool = createPool();
  try {
    await waitForDatabase(pool);
    await runMigrations(pool);
    await ensureSeedUsers(pool);
  } finally {
    await pool.end();
  }

  if (migrateOnly) {
    console.log('[Render Entrypoint] Migration check complete (--migrate-only).');
    return;
  }

  console.log('[Render Entrypoint] Starting Express server (dist/server.js)...');
  const child = spawn(process.execPath, [path.resolve(__dirname, '../dist/server.js')], {
    stdio: 'inherit',
  });

  const forwardSignal = (sig) => {
    if (!child.killed) {
      child.kill(sig);
    }
  };
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));
  process.on('SIGINT', () => forwardSignal('SIGINT'));

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error('[Render Entrypoint] Fatal startup error:', err);
    process.exit(1);
  });
}

module.exports = {
  MIGRATION_LOCK_ID,
  resolveSslConfig,
  resolveMigrationsDir,
  waitForDatabase,
  runMigrations,
  ensureSeedUsers,
  bootstrap,
};
