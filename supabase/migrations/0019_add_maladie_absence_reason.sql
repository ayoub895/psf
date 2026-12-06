-- 0019_add_maladie_absence_reason.sql
-- Migration 0019 — Add maladie absence reason (additive, local-only)
-- Additive migration (LOCAL ONLY — NOT EXECUTED on Supabase remote).
-- Purpose: add the new "maladie" absence reason required by owner decision 2026-11-27.
-- Safety:
--   - ADD VALUE IF NOT EXISTS is additive; no existing data is modified or deleted.
--   - Existing values (ordinary, permission, exempt, duty) remain valid.
--   - Legacy "ordinary" records remain readable and are NOT converted.
--   - No destructive SQL (no DROP/TRUNCATE/DELETE/RESET).
--   - This file was created locally and MUST NOT be executed on production/remote
--     without explicit owner authorization and a reviewed rollout plan.

BEGIN;

ALTER TYPE public.absence_reason ADD VALUE IF NOT EXISTS 'maladie';

COMMIT;
