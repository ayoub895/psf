-- =============================================================================
-- Migration 0013 — Add the single Platform Owner role value.
-- Additive only. Run as its own migration so PostgreSQL commits the enum value
-- before migration 0014 references it.
-- =============================================================================

alter type public.app_role add value if not exists 'platform_owner';
