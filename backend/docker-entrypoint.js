const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Pool } = require('pg');
const { hashPassword } = require('./dist/services/passwordService');

function resolveSslConfig() {
  if (process.env.DB_SSL !== 'true') return undefined;
  const ca = process.env.DB_SSL_CA ? process.env.DB_SSL_CA.replace(/\\n/g, '\n') : undefined;
  const rejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false';
  return ca ? { rejectUnauthorized, ca } : { rejectUnauthorized };
}

function createPool() {
  if (process.env.DATABASE_URL) {
    return new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: resolveSslConfig(),
    });
  }
  return new Pool({
    host: process.env.DB_HOST || 'postgres',
    port: Number(process.env.DB_PORT) || 5432,
    database: process.env.DB_NAME || 'smart_ats_db',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres',
  });
}

async function waitForDatabase(pool) {
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      console.log(`[Docker Entrypoint] Waiting for PostgreSQL (${attempt}/30): ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new Error('PostgreSQL did not become ready within 60 seconds.');
}

async function runMigrations(pool) {
  const migrationsDir = path.resolve('/app/database/migrations');
  if (!fs.existsSync(migrationsDir)) {
    console.log('[Docker Entrypoint] No migrations directory found; skipping.');
    return;
  }

  const client = await pool.connect();
  const ATS_MIGRATION_LOCK_ID = 849203948;
  let lockAcquired = false;

  try {
    await client.query('SELECT pg_advisory_lock($1);', [ATS_MIGRATION_LOCK_ID]);
    lockAcquired = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    const appliedRes = await client.query('SELECT version FROM schema_migrations ORDER BY version ASC;');
    const appliedSet = new Set(appliedRes.rows.map((r) => r.version));

    if (appliedSet.size === 0) {
      const usersTableCheck = await client.query(`SELECT to_regclass('public.users') AS tbl;`);
      if (usersTableCheck.rows[0]?.tbl) {
        const passwordColCheck = await client.query(`
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'password_hash';
        `);
        for (const f of files) {
          if (
            (f === '015_jwt_authentication.sql' && passwordColCheck.rowCount === 0) ||
            f === '016_hardening_and_parity.sql'
          ) {
            continue;
          }
          await client.query(
            'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING;',
            [f]
          );
          appliedSet.add(f);
        }
        console.log('[Docker Entrypoint] Detected existing initialized schema; synced schema_migrations.');
      }
    }

    for (const file of files) {
      if (appliedSet.has(file)) {
        continue;
      }
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      console.log(`[Docker Entrypoint] Applying migration: ${file}`);
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING;',
          [file]
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    }
  } finally {
    if (lockAcquired) {
      await client.query('SELECT pg_advisory_unlock($1);', [ATS_MIGRATION_LOCK_ID]).catch(() => {});
    }
    client.release();
  }
}

async function ensureSeedUsers(pool) {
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
         ON CONFLICT (email) DO NOTHING;`,
        [acct.uid, acct.email, acct.fullName, acct.role, acct.companyId, pwHash]
      );
      console.log(`[Docker Entrypoint] Seeded demo user: ${acct.email} (${acct.role})`);
    } else if (!existing.rows[0].password_hash) {
      const pwHash = await hashPassword(acct.password);
      await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2;', [
        pwHash,
        existing.rows[0].id,
      ]);
      console.log(`[Docker Entrypoint] Backfilled password hash for ${acct.email}`);
    }
  }
}

async function bootstrap() {
  const uploadDir = process.env.UPLOAD_DIR || '/app/uploads';
  fs.mkdirSync(uploadDir, { recursive: true, mode: 0o750 });

  const pool = createPool();
  try {
    await waitForDatabase(pool);
    await runMigrations(pool);
    await ensureSeedUsers(pool);
  } finally {
    await pool.end();
  }

  console.log('[Docker Entrypoint] Starting Express server (dist/server.js)...');
  const child = spawn('node', ['dist/server.js'], { stdio: 'inherit' });
  const forwardSignal = (sig) => {
    child.kill(sig);
  };
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

bootstrap().catch((err) => {
  console.error('[Docker Entrypoint] Fatal startup error:', err);
  process.exit(1);
});
