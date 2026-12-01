-- 0038: Shared scores and Verified Daily rows accept the generation 2 successors.
-- Apply with DATABASE_ADMIN_URL after migration 0037. Do not apply from app startup.
--
-- Problem: ADR 0069 starts each new Run on a generation 2 successor revision.
-- Migration 0037 lists only generation 1 revisions in the score check, so a
-- successor score insert fails. Migration 0018 allows only daily_version = 1
-- in both Verified Daily tables, so a version 2 Daily row fails too.
--
-- Fix: replace score_entries_ruleset_partition_check with the 0037 set plus
-- one successor per Region (classic-v2 in all five). Then replace the unnamed
-- 0018 column check on verified_daily_submissions and verified_daily_entries
-- with a named check that allows daily_version 1 and 2. A DO block finds the
-- old check by its definition, not by an assumed name, so a re-run is safe.
-- Every 0037 revision stays, because its scores keep their own partition.
--
-- DO NOT wrap this file in a transaction, and do not apply it with `psql -1`.
-- Each ADD is NOT VALID, so it takes ACCESS EXCLUSIVE for a catalogue change
-- only. Each VALIDATE then scans under SHARE UPDATE EXCLUSIVE, and reads and
-- writes continue. Each DROP and ADD is one statement, so no moment exists
-- without the check. See docs/migration-safety.md.
--
-- Rollback (an agent never runs it): re-add the 0037 score set and the
-- daily_version = 1 checks with the same two steps. A successor score row or
-- a daily_version 2 row makes that VALIDATE fail, so move or delete those
-- rows first.

SET lock_timeout = '3s';

ALTER TABLE score_entries
  DROP CONSTRAINT IF EXISTS score_entries_ruleset_partition_check,
  ADD CONSTRAINT score_entries_ruleset_partition_check CHECK (
    (atlas_region_id = 'foundation' AND ruleset_revision IN (
      'classic-v1',
      'echo-hush-v1',
      'classic-v2',
      'echo-hush-v2'
    ))
    OR (atlas_region_id = 'developing' AND ruleset_revision IN (
      'classic-v1',
      'windways-v1',
      'windways-v2',
      'classic-v2',
      'windways-v3'
    ))
    OR (atlas_region_id = 'capable' AND ruleset_revision IN (
      'classic-v1',
      'echo-bridges-v1',
      'classic-v2',
      'echo-bridges-v2'
    ))
    OR (atlas_region_id = 'advanced' AND ruleset_revision IN (
      'classic-v1',
      'tide-doors-v1',
      'classic-v2',
      'tide-doors-v2'
    ))
    OR (atlas_region_id = 'mastery' AND ruleset_revision IN (
      'classic-v1',
      'warden-bells-v1',
      'classic-v2',
      'warden-bells-v2'
    ))
  ) NOT VALID;

ALTER TABLE score_entries
  VALIDATE CONSTRAINT score_entries_ruleset_partition_check;

DO $$
DECLARE
  old_check text;
BEGIN
  SELECT conname INTO old_check
  FROM pg_catalog.pg_constraint
  WHERE conrelid = 'public.verified_daily_submissions'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) = 'CHECK ((daily_version = 1))';
  IF old_check IS NOT NULL THEN
    EXECUTE format(
      'ALTER TABLE public.verified_daily_submissions DROP CONSTRAINT %I, ADD CONSTRAINT verified_daily_submissions_daily_version_check CHECK (daily_version IN (1, 2)) NOT VALID',
      old_check
    );
  ELSIF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.verified_daily_submissions'::regclass
      AND conname = 'verified_daily_submissions_daily_version_check'
  ) THEN
    ALTER TABLE public.verified_daily_submissions
      ADD CONSTRAINT verified_daily_submissions_daily_version_check CHECK (daily_version IN (1, 2)) NOT VALID;
  ELSIF EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.verified_daily_submissions'::regclass
      AND conname = 'verified_daily_submissions_daily_version_check'
      AND pg_get_constraintdef(oid) LIKE '%(daily_version = 1)%'
  ) THEN
    RAISE EXCEPTION 'verified_daily_submissions_daily_version_check still allows version 1 only; its definition did not match.';
  END IF;
END
$$;

DO $$
DECLARE
  old_check text;
BEGIN
  SELECT conname INTO old_check
  FROM pg_catalog.pg_constraint
  WHERE conrelid = 'public.verified_daily_entries'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) = 'CHECK ((daily_version = 1))';
  IF old_check IS NOT NULL THEN
    EXECUTE format(
      'ALTER TABLE public.verified_daily_entries DROP CONSTRAINT %I, ADD CONSTRAINT verified_daily_entries_daily_version_check CHECK (daily_version IN (1, 2)) NOT VALID',
      old_check
    );
  ELSIF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.verified_daily_entries'::regclass
      AND conname = 'verified_daily_entries_daily_version_check'
  ) THEN
    ALTER TABLE public.verified_daily_entries
      ADD CONSTRAINT verified_daily_entries_daily_version_check CHECK (daily_version IN (1, 2)) NOT VALID;
  ELSIF EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.verified_daily_entries'::regclass
      AND conname = 'verified_daily_entries_daily_version_check'
      AND pg_get_constraintdef(oid) LIKE '%(daily_version = 1)%'
  ) THEN
    RAISE EXCEPTION 'verified_daily_entries_daily_version_check still allows version 1 only; its definition did not match.';
  END IF;
END
$$;

ALTER TABLE verified_daily_submissions
  VALIDATE CONSTRAINT verified_daily_submissions_daily_version_check;

ALTER TABLE verified_daily_entries
  VALIDATE CONSTRAINT verified_daily_entries_daily_version_check;
