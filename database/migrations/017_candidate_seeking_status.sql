-- Forward-only migration 017: Persist candidate job-search availability (seeking_status)
ALTER TABLE candidate_profiles
  ADD COLUMN IF NOT EXISTS seeking_status VARCHAR(30) NOT NULL DEFAULT 'ACTIVELY_LOOKING'
  CHECK (seeking_status IN ('ACTIVELY_LOOKING', 'OPEN_TO_OFFERS', 'NOT_LOOKING'));
