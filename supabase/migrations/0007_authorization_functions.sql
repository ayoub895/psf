-- =============================================================================
-- Migration 0007 — Authoritative authorization helpers.
-- Depends on: 0006_audit_and_retention.sql
--
-- All helpers are SECURITY DEFINER with an empty search_path. They are owned by
-- the migrating (postgres) role, so they can read profile/membership tables
-- without recursively applying their RLS policies. This is the single source
-- of truth for role, permission and institution-scope decisions.
-- =============================================================================

create or replace function app_private.normalize_role_text(p_role text)
returns public.app_role
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_role is null then
    return null;
  end if;
  if lower(btrim(p_role)) = 'manager' then
    return 'director'::public.app_role;
  end if;
  return lower(btrim(p_role))::public.app_role;
exception
  when invalid_text_representation then return null;
end;
$$;

comment on function app_private.normalize_role_text(text) is
  'Legacy manager normalizes to director. No fifth role can be created.';

create or replace function app_private.current_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.platform_role
  from public.profiles p
  where p.id = auth.uid()
$$;

create or replace function app_private.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p where p.id = auth.uid()
  )
  and (
    app_private.current_role() = 'supervisor'
    or exists (
      select 1 from public.institution_memberships m
      where m.user_id = auth.uid() and m.status = 'active'
    )
  )
$$;

comment on function app_private.is_active_user() is
  'Pending and rejected memberships fail closed. Supervisors are platform users without requiring an institution membership.';

create or replace function app_private.has_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select p_permission = any(rp.permissions)
      from app_private.role_permissions rp
      where rp.role = app_private.current_role()
    ),
    false
  )
  and app_private.is_active_user()
$$;

create or replace function app_private.accessible_institution_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  -- Institution roles are pinned to their own active membership.
  select m.institution_id
  from public.institution_memberships m
  where m.user_id = auth.uid()
    and m.status = 'active'
    and app_private.current_role() is distinct from 'supervisor'::public.app_role
  union
  -- Supervisors receive only explicitly granted institutions.
  select s.institution_id
  from public.supervisor_institution_access s
  where s.user_id = auth.uid()
$$;

comment on function app_private.accessible_institution_ids() is
  'Supervisor has no automatic institution access; explicit grant is mandatory.';

create or replace function app_private.can_access_institution(p_institution_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_institution_id is not null
    and app_private.is_active_user()
    and exists (
      select 1
      from app_private.accessible_institution_ids() x
      where x = p_institution_id
    )
$$;

create or replace function app_private.role_for_institution(p_institution_id uuid)
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when app_private.current_role() = 'supervisor'::public.app_role then
      case when exists (
        select 1 from public.supervisor_institution_access s
        where s.user_id = auth.uid() and s.institution_id = p_institution_id
      ) then 'supervisor'::public.app_role else null::public.app_role end
    else (
      select m.role
      from public.institution_memberships m
      where m.user_id = auth.uid()
        and m.institution_id = p_institution_id
        and m.status = 'active'
      limit 1
    )
  end
$$;

create or replace function app_private.has_permission(
  p_permission text,
  p_institution_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.is_active_user()
    and app_private.can_access_institution(p_institution_id)
    and coalesce((
      select p_permission = any(rp.permissions)
      from app_private.role_permissions rp
      where rp.role = app_private.role_for_institution(p_institution_id)
    ), false)
$$;

comment on function app_private.role_for_institution(uuid) is
  'Returns the authenticated user role only within the requested active institution; platform role remains separate.';
comment on function app_private.has_permission(text, uuid) is
  'Institution-scoped permission check. Never infers an institution role from profiles.platform_role.';

create or replace function app_private.can_invite_role(
  p_target_role public.app_role,
  p_institution_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    app_private.is_active_user()
    and p_target_role <> 'supervisor'
    and p_institution_id is not null
    and app_private.can_access_institution(p_institution_id)
    and case
      when app_private.current_role() = 'supervisor'::public.app_role
        then p_target_role in ('director', 'admin', 'coach')
      when app_private.role_for_institution(p_institution_id) = 'director'::public.app_role
        then p_target_role in ('admin', 'coach')
      when app_private.role_for_institution(p_institution_id) = 'admin'::public.app_role
        then p_target_role = 'coach'
      else false
    end
$$;

create or replace function app_private.audit_actor_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    auth.uid(),
    nullif(current_setting('app.actor_id', true), '')::uuid
  )
$$;

create or replace function app_private.audit_actor_name()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.full_name
  from public.profiles p
  where p.id = app_private.audit_actor_id()
$$;

create or replace function app_private.audit_context_missing()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.audit_actor_id() is null
$$;

comment on function app_private.audit_context_missing() is
  'Missing authentication context is recorded explicitly instead of forging a system identity.';
