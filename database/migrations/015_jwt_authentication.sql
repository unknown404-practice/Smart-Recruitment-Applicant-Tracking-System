-- ==============================================================================
-- Migration: 015_jwt_authentication.sql
-- Description: Replaces external Firebase auth dependency with native JWT & scrypt credentials
-- ==============================================================================

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS password_hash TEXT,
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

-- Keep legacy unique identifier column auto-populated for native JWT accounts
ALTER TABLE users
  ALTER COLUMN firebase_uid SET DEFAULT ('jwt_' || gen_random_uuid()::text);

CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
