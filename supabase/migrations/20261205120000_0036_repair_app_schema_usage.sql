-- =============================================================================
-- Migration 0036 — mirror the hosted PostgREST app-schema usage repair.
--
-- The hosted project `sfgoqejvbyrbboxluult` required the platform role
-- `authenticator` to have USAGE on schema `app` before PostgREST could reach
-- the `app.*` RPC surface. The repair was applied on the hosted project as
-- `repair_app_schema_usage_for_postgrest_authenticator` and verified read-only
-- on 2026-12-05: `authenticator` and `authenticated` both have USAGE on `app`,
-- `app` is present in `pgrst.db_schemas`, and `authenticated` can execute
-- `app.my_context()` and `app.accept_invitation(text)`.
--
-- This migration records the same repair in the local chain so a clean install
-- is reproducible. It is additive and idempotent:
--   * no table, row, policy, function, trigger or role membership is changed;
--   * no data is deleted;
--   * `authenticator` is a Supabase platform role, so the guard keeps the
--     migration portable to environments where that role does not exist.
--
-- Exposure of `app` in the Data API (`pgrst.db_schemas`) is a project-level
-- setting, not a SQL object. It is documented in
-- `supabase/docs/FRONTEND_INTEGRATION.md` and `supabase/docs/EDGE_FUNCTIONS.md`.
-- =============================================================================

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute 'grant usage on schema app to authenticator';
  end if;
end;
$$;
