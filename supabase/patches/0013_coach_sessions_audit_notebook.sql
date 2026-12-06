-- =============================================================================
-- Hosted additive patch 0013 — coach session/audit permissions
-- Target: existing Performance Sportive project sfgoqejvbyrbboxluult
-- Depends on the hosted role_permissions table and scoped authorization helpers.
-- Apply only after review and after migration 0012_atomic_institution_creation.sql.
-- Applied to the hosted project on 2026-11-24 and recorded as migration 20261124195559.
-- =============================================================================

begin;

-- Coaches may log their own sessions and read the institution audit log.
update app_private.role_permissions rp
set permissions = array(
  select distinct permission
  from unnest(rp.permissions || array['sessions.write', 'audit.read']::text[]) as item(permission)
  order by permission
),
updated_at = now()
where rp.role = 'coach';

-- A coach may create a session only for their own authenticated identity.
drop policy if exists sessions_insert on public.sessions;
create policy sessions_insert on public.sessions for insert to authenticated
with check (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('sessions.write', institution_id)
  and (
    app_private.role_for_institution(institution_id) <> 'coach'::public.app_role
    or coach_id = auth.uid()
  )
);

-- Institution audit is visible to roles with audit.read (including coaches).
-- Supervisors use the separate metadata-only RPC below.
drop policy if exists audit_select on public.audit_log;
create policy audit_select on public.audit_log for select to authenticated
using (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('audit.read', institution_id)
  and app_private.current_role() is distinct from 'supervisor'::public.app_role
);

-- Supervisor audit is metadata-only and limited to explicitly accessible
-- institutions. Private student/result/attendance/message entities are omitted.
create or replace function app.supervisor_audit(p_institution_id uuid)
returns table(occurred_at timestamptz, action text, entity_type text, entity_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app_private.current_role() is distinct from 'supervisor'::public.app_role
     or not app_private.has_permission('platform.audit.read') then
    raise exception 'platform audit permission required' using errcode = '42501';
  end if;

  if p_institution_id is not null
     and not app_private.can_access_institution(p_institution_id) then
    raise exception 'explicit institution access required' using errcode = '42501';
  end if;

  return query
  select a.occurred_at, a.action, a.entity_type, a.entity_id
  from public.audit_log a
  where (
    (p_institution_id is null
      and a.institution_id is null
      and a.entity_type in ('database', 'institution'))
    or
    (p_institution_id is not null
      and a.institution_id = p_institution_id
      and a.entity_type in ('institution', 'training_year', 'sur20_barme', 'barme', 'section', 'test_definition', 'training_program'))
  )
  order by a.occurred_at desc;
end;
$$;

comment on function app.supervisor_audit(uuid) is
  'Supervisor metadata-only audit view; requires explicit/creator-derived institution scope and excludes private record entities.';

commit;
