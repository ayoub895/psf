-- =============================================================================
-- Hosted additive patch 0014 — sessions policy initplan optimization
-- Target: existing Performance Sportive project sfgoqejvbyrbboxluult
-- Prepared after the Supabase Performance Advisor identified the new sessions
-- policy as the only additional auth_rls_initplan finding from patch 0013.
-- Applied to the hosted project on 2026-11-24 and recorded as migration 20261124195641.
-- =============================================================================

begin;

drop policy if exists sessions_insert on public.sessions;
create policy sessions_insert on public.sessions for insert to authenticated
with check (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('sessions.write', institution_id)
  and (
    app_private.role_for_institution(institution_id) <> 'coach'::public.app_role
    or coach_id = (select auth.uid())
  )
);

commit;
