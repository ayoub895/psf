-- =============================================================================
-- Migration 0014 — Replace the user-facing Supervisor role with Platform Owner.
--
-- Owner identity is fixed to ayoubmalleh772@gmail.com. Existing supervisor
-- platform-role rows are cleared except for that account, which is migrated to
-- platform_owner. No institution, membership, student, result, attendance,
-- invitation, audit, notebook, or storage data is deleted.
--
-- The old enum value and internal authorization sentinel remain only as a
-- compatibility implementation detail for existing audited RPC/RLS functions.
-- app.my_context() exposes platform_owner to the application. No other account
-- can acquire platform-owner authority by changing a client-side role field.
-- =============================================================================

do $$
begin
  if not exists (
    select 1 from public.profiles
    where id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
      and lower(btrim(email)) = 'ayoubmalleh772@gmail.com'
  ) then
    raise exception 'Platform Owner profile ayoubmalleh772@gmail.com was not found; aborting without changes';
  end if;
end;
$$;

alter table public.profiles
  drop constraint if exists profiles_platform_role_check;

update public.profiles
set platform_role = null,
    updated_at = now()
where platform_role = 'supervisor'::public.app_role
  and not (id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
           and lower(btrim(email)) = 'ayoubmalleh772@gmail.com');

update public.profiles
set platform_role = 'platform_owner'::public.app_role,
    updated_at = now()
where id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
  and lower(btrim(email)) = 'ayoubmalleh772@gmail.com';

alter table public.profiles
  add constraint profiles_platform_role_check
  check (
    platform_role is null
    or (
      platform_role = 'platform_owner'::public.app_role
      and id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
      and lower(btrim(email)) = 'ayoubmalleh772@gmail.com'
    )
  );

alter table public.institution_memberships
  drop constraint if exists institution_memberships_no_supervisor_role;
alter table public.institution_memberships
  add constraint institution_memberships_no_platform_role
  check (role not in ('supervisor'::public.app_role, 'platform_owner'::public.app_role));

alter table public.invitations
  drop constraint if exists invitations_role_check;
alter table public.invitations
  add constraint invitations_role_check
  check (role not in ('supervisor'::public.app_role, 'platform_owner'::public.app_role));

-- Existing RLS and RPC functions use the historical enum sentinel internally.
-- Only the exact owner profile can resolve to that sentinel.
create or replace function app_private.current_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p.platform_role = 'platform_owner'::public.app_role
      and p.id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
      and lower(btrim(p.email)) = 'ayoubmalleh772@gmail.com'
      then 'supervisor'::public.app_role
    else null::public.app_role
  end
  from public.profiles p
  where p.id = auth.uid()
$$;

-- Present the new role to clients while resolving permissions through the
-- existing, already-audited platform permission catalog.
create or replace function app.my_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_internal_role public.app_role := app_private.current_role();
  v_public_role public.app_role := case
    when v_internal_role = 'supervisor'::public.app_role
      then 'platform_owner'::public.app_role
    else v_internal_role
  end;
begin
  return jsonb_build_object(
    'user_id', auth.uid(),
    'role', v_public_role,
    'active', app_private.is_active_user(),
    'institution_ids', coalesce(
      (select jsonb_agg(x) from app_private.accessible_institution_ids() x), '[]'::jsonb
    ),
    'permissions', coalesce(
      (select to_jsonb(rp.permissions)
       from app_private.role_permissions rp
       where rp.role = v_internal_role),
      '[]'::jsonb
    )
  );
end;
$$;

grant execute on function app.my_context() to authenticated;

comment on column public.profiles.platform_role is
  'Only ayoubmalleh772@gmail.com may hold platform_owner. The former supervisor role is no longer assignable; legacy SQL authorization maps the owner to its internal compatibility sentinel.';


-- Explicit, auditable self-service scope for the single Platform Owner.
-- This does not grant access automatically: each institution must be selected.
-- granted_by is NULL because the access-table constraint intentionally forbids
-- a user from appearing as their own grantor.
create or replace function app.platform_owner_set_institution_access(
  p_institution_id uuid,
  p_granted boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app_private.current_role() is distinct from 'supervisor'::public.app_role
     or not app_private.has_permission('platform.users.write') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_institution_id is null or not exists (
    select 1 from public.institutions where id = p_institution_id
  ) then
    raise exception 'institution not found' using errcode = 'P0002';
  end if;

  if coalesce(p_granted, false) then
    insert into public.supervisor_institution_access (user_id, institution_id, granted_by)
    values (auth.uid(), p_institution_id, null)
    on conflict (user_id, institution_id) do nothing;
  else
    delete from public.supervisor_institution_access
    where user_id = auth.uid() and institution_id = p_institution_id;
  end if;
end;
$$;

revoke all on function app.platform_owner_set_institution_access(uuid, boolean) from public, anon;
grant execute on function app.platform_owner_set_institution_access(uuid, boolean) to authenticated;
comment on function app.platform_owner_set_institution_access(uuid, boolean) is
  'The single Platform Owner explicitly grants or revokes their own access to one institution; no institution-wide access is implicit.';
