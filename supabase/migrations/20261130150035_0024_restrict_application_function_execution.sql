-- Migration 0024 - restrict application function execution (reconstructed from the live schema on 2026-11-30; not the original historical SQL body).
-- Reconstructed from live function ACLs on 2026-11-30.
-- Stage 1: revoke client execution from private helpers; 0025 restores the
-- explicit allow-list needed by authenticated RLS/application paths.
begin;
revoke execute on all functions in schema app_private from public;
revoke execute on all functions in schema app_private from anon;
revoke execute on all functions in schema app_private from authenticated;
revoke execute on all functions in schema app_private from service_role;
commit;
