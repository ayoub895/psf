-- =============================================================================
-- INSTITUTION CREATION — REAL POSTGRESQL/RLS INTEGRATION TEST PLAN
--
-- STATUS: NOT EXECUTED.
--
-- This file is not run by `npm test`, `node scripts/verify-static.mjs`, or
-- `node supabase/tests/run-static-checks.mjs`. It is prepared for a disposable
-- local PostgreSQL/Supabase database after 0012 has been reviewed and applied.
-- It must never be pointed at the hosted project.
--
-- Preconditions:
--   * disposable database with the reviewed migration chain applied;
--   * auth schema/users/claims created by the test harness;
--   * each scenario runs in its own transaction and rolls back.
-- =============================================================================

-- Scenario 1: authorized supervisor creates an institution
-- As supervisor A with platform.institutions.write:
--   select * from app.create_institution('ATOMIC1', 'مؤسسة ذرية', 'Atomique', 'Atomic');
-- Expected:
--   * one institutions row with code ATOMIC1 and created_by = supervisor A;
--   * four test_definitions rows and two inactive SUR20 draft rows;
--   * no supervisor_institution_access self-grant row for supervisor A.

-- Scenario 2: creator gets access through created_by and role_for_institution
-- As supervisor A after scenario 1:
--   select app_private.can_access_institution(:inst_a);
--   select app_private.role_for_institution(:inst_a);
--   select count(*) from public.supervisor_institution_access
--     where user_id = :supervisor_a and institution_id = :inst_a;
-- Expected: can_access_institution = true, role_for_institution = 'supervisor', count = 0.

-- Scenario 3: neutralized creator-access trigger does not violate self-grant CHECK
-- Insert an institution through the normal path that fires trg_institution_creator_access.
-- Expected: no self-grant row is inserted and no CHECK violation occurs.

-- Scenario 4: existing seed trigger/defaults work with creator-derived access
-- After institution creation, verify test_definitions/sur20_barmes exist once.
-- Call app.seed_institution_defaults(:inst_a) again.
-- Expected: idempotent; row counts remain stable.

-- Scenario 5: seed failure rolls back institution creation
-- In a disposable transaction, force seed failure (e.g. temporary constraint on test_definitions.key).
-- Call app.create_institution('ROLLBACK1', 'تراجع').
-- Expected: function raises; institution and default rows are absent after rollback.

-- Scenario 6: unauthorized/missing permission
-- As director/admin/coach, or supervisor missing platform.institutions.write:
--   select * from app.create_institution('DENIED1', 'مؤسسة مرفوضة');
-- Expected: SQLSTATE 42501 and no rows.

-- Scenario 7: supervisor cannot access unrelated institution
-- Create institution B as supervisor B. As supervisor A:
--   select count(*) from public.institutions where id = :inst_b;
--   select app.supervisor_audit(:inst_b);
-- Expected: zero readable rows / 42501 as appropriate; no cross-institution access.

-- Scenario 8: supervisor cannot grant/revoke outside authorized scope
-- As supervisor A targeting institution B:
--   select app.grant_supervisor_access(:supervisor_c, :inst_b);
--   select app.revoke_supervisor_access(:supervisor_c, :inst_b);
-- Expected: SQLSTATE 42501 "institution not found or out of scope".

-- Scenario 9: director institution-update permission remains supported
-- As director with active membership and institutions.write on their institution:
--   update public.institutions set name_fr = 'Directeur' where id = :inst_director;
-- Expected: permitted by institutions_update policy; platform-only requirement is not enforced.

-- Scenario 10: current_role remains platform-only
-- As a user with active institution membership but platform_role NULL:
--   select app_private.current_role();
-- Expected: NULL/platform role only as hosted semantics define; no inference from first institution membership.

-- Scenario 11: direct insert and created_by reassignment are blocked
-- As authenticated client:
--   insert into public.institutions (code, name_ar, created_by) values ('BYPASS1', 'تجاوز', auth.uid());
--   update public.institutions set created_by = :other_user where id = :inst_a;
-- Expected: insert denied by RLS/privilege; update raises SQLSTATE 42501.