-- =============================================================================
-- Migration 0041 - Platform Owner read-only institutions + sessions/attendance
-- operational CRUD policies.
-- =============================================================================
-- Context:
--   * 0012 allowed the Platform Owner to UPDATE every institutions row through
--     platform.institutions.write (the 0009 policy was widened there). The
--     Platform Owner must never change institution data (name/logo/...):
--     institution creation remains the audited app.create_institution RPC,
--     while every direct UPDATE now requires the institution-scoped
--     institutions.write permission (Director only).
--   * Sessions had INSERT but no UPDATE/DELETE. Coaches must be able to edit
--     and delete their own sessions only; Director/Admin may manage every
--     session of their institution. The role check mirrors sessions_insert.
--   * Attendance had INSERT/UPDATE but no DELETE. Attendance CRUD within the
--     same institution is a core feature; DELETE uses attendance.write and
--     institution scope (RLS already limits SELECT/INSERT/UPDATE the same way).
--
-- Additive and non-destructive: no row is deleted and no data is rewritten.

-- -----------------------------------------------------------------------------
-- 1. institutions: remove the Platform Owner platform-write branch.
-- -----------------------------------------------------------------------------
drop policy if exists institutions_update on public.institutions;
create policy institutions_update on public.institutions for update to authenticated
using (
  app_private.is_active_user()
  and app_private.can_access_institution(id)
  and app_private.has_permission('institutions.write', id)
)
with check (
  app_private.is_active_user()
  and app_private.can_access_institution(id)
  and app_private.has_permission('institutions.write', id)
);

-- -----------------------------------------------------------------------------
-- 2. sessions: update and delete, with coach ownership.
-- -----------------------------------------------------------------------------
drop policy if exists sessions_update on public.sessions;
create policy sessions_update on public.sessions for update to authenticated
using (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('sessions.write', institution_id)
  and (
    app_private.role_for_institution(institution_id) is distinct from 'coach'::public.app_role
    or coach_id = (select auth.uid())
  )
)
with check (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('sessions.write', institution_id)
  and (
    app_private.role_for_institution(institution_id) is distinct from 'coach'::public.app_role
    or coach_id = (select auth.uid())
  )
);

drop policy if exists sessions_delete on public.sessions;
create policy sessions_delete on public.sessions for delete to authenticated
using (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('sessions.write', institution_id)
  and (
    app_private.role_for_institution(institution_id) is distinct from 'coach'::public.app_role
    or coach_id = (select auth.uid())
  )
);

grant update, delete on public.sessions to authenticated;

-- -----------------------------------------------------------------------------
-- 3. attendance: delete inside the same institution.
-- -----------------------------------------------------------------------------
drop policy if exists attendance_delete on public.attendance;
create policy attendance_delete on public.attendance for delete to authenticated
using (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('attendance.write', institution_id)
);

grant delete on public.attendance to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Make the new columns visible to the API roles.
--    sessions.updated_at is added in this migration so the domain can persist
--    an edit timestamp. The column is created idempotently.
-- -----------------------------------------------------------------------------
alter table public.sessions add column if not exists updated_at timestamptz not null default now();

comment on policy institutions_update on public.institutions is
  'Institutional updates require institutions.write (Director). The read-only Platform Owner keeps platform.institutions.write for the creation RPC only.';
comment on policy sessions_update on public.sessions is
  'sessions.write within the institution; coaches only update sessions they own (coach_id = auth.uid()).';
comment on policy sessions_delete on public.sessions is
  'sessions.write within the institution; coaches only delete sessions they own (coach_id = auth.uid()).';
comment on policy attendance_delete on public.attendance is
  'Attendance CRUD inside the same institution; attendance.write is required.';
