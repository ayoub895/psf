-- =============================================================================
-- Migration 0022 - Definitive Supervisor removal / Platform Owner consolidation
--
-- PENDING EXPLICIT APPROVAL: do not apply to production without owner approval.
--
-- Goals:
-- 1. Remove Supervisor as an active/assignable role from application-facing
--    paths, checks, RPCs, policies, and permission catalog.
-- 2. Transfer platform permissions to platform_owner.
-- 3. Preserve the single Platform Owner identity:
--    ayoubmalleh772@gmail.com / daf76198-448d-43c9-924a-6445178d429a
-- 4. Preserve all institutions, users, memberships, invitations, audit logs,
--    and history. No destructive data deletion.
--
-- Notes:
-- - PostgreSQL enum labels cannot be removed safely in-place; the legacy enum
--   value `supervisor` may remain in type public.app_role but must be unusable.
-- - Historical migrations remain unchanged. This migration is forward-only.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 0. Safety check: expected Platform Owner profile exists.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from public.profiles
    where id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
      and lower(btrim(email)) = 'ayoubmalleh772@gmail.com'
  ) then
    raise exception 'Platform Owner profile ayoubmalleh772@gmail.com (daf76198-448d-43c9-924a-6445178d429a) not found; aborting without changes';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Profile/platform role normalization. Only the fixed owner may be platform_owner.
-- ---------------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_platform_role_check;

update public.profiles
set platform_role = 'platform_owner'::public.app_role,
    updated_at = now()
where id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
  and lower(btrim(email)) = 'ayoubmalleh772@gmail.com';

update public.profiles
set platform_role = null,
    updated_at = now()
where platform_role in ('supervisor'::public.app_role, 'platform_owner'::public.app_role)
  and not (
    id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
    and lower(btrim(email)) = 'ayoubmalleh772@gmail.com'
  );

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

comment on column public.profiles.platform_role is
  'Only ayoubmalleh772@gmail.com may hold platform_owner. Supervisor is removed and not assignable.';

-- ---------------------------------------------------------------------------
-- 2. Membership/invitation role constraints: supervisor not assignable.
-- ---------------------------------------------------------------------------
alter table public.institution_memberships
  drop constraint if exists institution_memberships_no_supervisor_role;
alter table public.institution_memberships
  drop constraint if exists institution_memberships_no_platform_role;
alter table public.institution_memberships
  add constraint institution_memberships_no_platform_role
  check (role not in ('supervisor'::public.app_role, 'platform_owner'::public.app_role));

alter table public.invitations
  drop constraint if exists invitations_role_check;
alter table public.invitations
  add constraint invitations_role_check
  check (role not in ('supervisor'::public.app_role, 'platform_owner'::public.app_role));

-- ---------------------------------------------------------------------------
-- 3. Platform Owner institution access table (rename legacy supervisor table).
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'supervisor_institution_access'
  ) and not exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'platform_owner_institution_access'
  ) then
    alter table public.supervisor_institution_access rename to platform_owner_institution_access;
  elsif exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'supervisor_institution_access'
  ) and exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'platform_owner_institution_access'
  ) then
    insert into public.platform_owner_institution_access (user_id, institution_id, granted_by, created_at)
    select s.user_id, s.institution_id, s.granted_by, coalesce(s.created_at, now())
    from public.supervisor_institution_access s
    on conflict do nothing;
  end if;
end;
$$;

-- If neither table existed (unexpected), create the canonical table.
create table if not exists public.platform_owner_institution_access (
  user_id uuid not null references public.profiles(id) on delete cascade,
  institution_id uuid not null references public.institutions(id) on delete cascade,
  granted_by uuid null references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, institution_id)
);

-- Normalize indexes/constraints names where possible.
alter index if exists supervisor_institution_access_pkey rename to platform_owner_institution_access_pkey;
alter index if exists supervisor_institution_access_unique rename to platform_owner_institution_access_unique;
alter index if exists supervisor_institution_access_user_idx rename to platform_owner_institution_access_user_idx;
alter index if exists supervisor_institution_access_institution_idx rename to platform_owner_institution_access_institution_idx;
alter index if exists supervisor_access_grantor_idx rename to platform_owner_access_grantor_idx;

alter table public.platform_owner_institution_access
  drop constraint if exists supervisor_access_not_self_granted;
alter table public.platform_owner_institution_access
  drop constraint if exists platform_owner_access_not_self_granted;
alter table public.platform_owner_institution_access
  add constraint platform_owner_access_not_self_granted
  check (granted_by is null or granted_by <> user_id);

create index if not exists platform_owner_institution_access_user_idx
  on public.platform_owner_institution_access (user_id);
create index if not exists platform_owner_institution_access_institution_idx
  on public.platform_owner_institution_access (institution_id);

comment on table public.platform_owner_institution_access is
  'Explicit per-institution grants for the single Platform Owner. No implicit global institutional write access.';

-- ---------------------------------------------------------------------------
-- 4. Role permissions: platform_owner is authoritative; supervisor removed.
-- ---------------------------------------------------------------------------
-- app_private.role_permissions already exists (0002).

delete from app_private.role_permissions where role = 'supervisor'::public.app_role;

insert into app_private.role_permissions (role, permissions)
values (
  'platform_owner'::public.app_role,
  array[
    'platform.institutions.write',
    'platform.users.write',
    'platform.invitations.write',
    'platform.audit.read',
    'reports.view',
    'years.view'
  ]::text[]
)
on conflict (role) do update
set permissions = excluded.permissions;

-- Preserve existing institutional role permissions if present; otherwise seed defaults.
insert into app_private.role_permissions (role, permissions)
values
  ('director'::public.app_role, array[
    'students.read','students.write','results.read','results.write','results.status.write',
    'attendance.read','attendance.write','sessions.read','sessions.write','programs.read','programs.write',
    'reports.read','reports.view','years.read','years.write','tests.read','barme.read','barme.write',
    'sur20.read','sur20.write','institutions.read','institutions.write','users.read','users.write',
    'invitations.read','invitations.write','hooper.read','hooper.write','measurements.read','measurements.write',
    'communications.read','communications.write','audit.read'
  ]::text[]),
  ('admin'::public.app_role, array[
    'students.read','students.write','results.read','results.write','attendance.read','attendance.write',
    'sessions.read','sessions.write','programs.read','reports.read','reports.view','years.read','tests.read',
    'barme.read','sur20.read','institutions.read','users.read','users.write','invitations.read','invitations.write',
    'hooper.read','measurements.read','communications.read','communications.write','audit.read'
  ]::text[]),
  ('coach'::public.app_role, array[
    'students.read','results.read','attendance.read','attendance.write','sessions.read','sessions.write',
    'programs.read','reports.read','reports.view','years.read','tests.read','barme.read','sur20.read',
    'hooper.read','hooper.write','measurements.read','communications.read','notebook.read','notebook.write'
  ]::text[])
on conflict (role) do nothing;

-- ---------------------------------------------------------------------------
-- 5. Core authorization helpers become platform_owner-native.
-- ---------------------------------------------------------------------------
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
    then 'platform_owner'::public.app_role
    else null::public.app_role
  end
  from public.profiles p
  where p.id = auth.uid()
$$;

create or replace function app_private.is_platform_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.current_role() = 'platform_owner'::public.app_role
$$;

create or replace function app_private.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and coalesce(p.account_status, 'active') = 'active'
      and (
        app_private.is_platform_owner()
        or exists (
          select 1
          from public.institution_memberships m
          where m.user_id = p.id
            and m.status = 'active'
        )
      )
  )
$$;

create or replace function app_private.accessible_institution_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select i.id
  from public.institutions i
  where app_private.is_platform_owner()
     or exists (
       select 1
       from public.platform_owner_institution_access a
       where a.user_id = auth.uid() and a.institution_id = i.id
     )
     or i.created_by = auth.uid()
     or exists (
       select 1
       from public.institution_memberships m
       where m.user_id = auth.uid()
         and m.institution_id = i.id
         and m.status = 'active'
     )
$$;

create or replace function app_private.can_access_institution(p_institution_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app_private.accessible_institution_ids() x where x = p_institution_id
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
    when app_private.is_platform_owner() then 'platform_owner'::public.app_role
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

create or replace function app_private.has_permission(p_permission text, p_institution_id uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
begin
  if not app_private.is_active_user() then
    return false;
  end if;
  if app_private.is_platform_owner() then
    v_role := 'platform_owner'::public.app_role;
  elsif p_institution_id is not null then
    v_role := app_private.role_for_institution(p_institution_id);
  else
    return false;
  end if;
  if v_role is null then
    return false;
  end if;
  return exists (
    select 1
    from app_private.role_permissions rp
    where rp.role = v_role
      and p_permission = any(rp.permissions)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Invitation authorization helper (platform_owner-native).
-- ---------------------------------------------------------------------------
create or replace function app_private.can_invite_role(p_target_role public.app_role, p_institution_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor public.app_role;
begin
  if not app_private.is_active_user() then
    return false;
  end if;
  if p_target_role in ('supervisor'::public.app_role, 'platform_owner'::public.app_role) then
    return false;
  end if;
  if app_private.is_platform_owner() then
    return app_private.has_permission('platform.invitations.write');
  end if;
  v_actor := app_private.role_for_institution(p_institution_id);
  if v_actor is null then return false; end if;
  if not app_private.has_permission('invitations.write', p_institution_id) then
    return false;
  end if;
  if v_actor = 'director'::public.app_role then
    return p_target_role in ('director'::public.app_role, 'admin'::public.app_role, 'coach'::public.app_role);
  elsif v_actor = 'admin'::public.app_role then
    return p_target_role = 'coach'::public.app_role;
  end if;
  return false;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Platform Owner audit RPC (supervisor_audit removed from active use).
-- ---------------------------------------------------------------------------
drop function if exists app.platform_owner_audit(uuid);
drop function if exists app.supervisor_audit(uuid);

create or replace function app.platform_owner_audit(p_institution_id uuid)
returns table(occurred_at timestamptz, action text, entity_type text, entity_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.is_platform_owner()
     or not app_private.has_permission('platform.audit.read') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_institution_id is not null and not app_private.can_access_institution(p_institution_id) then
    raise exception 'institution scope violation' using errcode = '42501';
  end if;
  return query
  select a.occurred_at, a.action::text, a.entity_type::text, a.entity_id
  from public.audit_log a
  where (
    p_institution_id is null
    or a.institution_id = p_institution_id
    or a.institution_id is null
  )
  and a.entity_type in ('database', 'institution')
  order by a.occurred_at desc
  limit 500;
end;
$$;

grant execute on function app.platform_owner_audit(uuid) to authenticated;

-- Fail-closed legacy name: no supervisor role exists.
create or replace function app.supervisor_audit(p_institution_id uuid)
returns table(occurred_at timestamptz, action text, entity_type text, entity_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  raise exception 'supervisor_role_removed' using errcode = '42501';
end;
$$;
revoke all on function app.supervisor_audit(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. my_context: platform_owner-native, no supervisor sentinel.
-- ---------------------------------------------------------------------------
create or replace function app.my_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_platform_role public.app_role := app_private.current_role();
  v_active boolean := app_private.is_active_user();
  v_memberships jsonb := '[]'::jsonb;
  v_role public.app_role := v_platform_role;
  v_permissions jsonb := '[]'::jsonb;
begin
  if v_platform_role = 'platform_owner'::public.app_role then
    v_permissions := coalesce(
      (select to_jsonb(rp.permissions)
       from app_private.role_permissions rp
       where rp.role = 'platform_owner'::public.app_role),
      '[]'::jsonb
    );
  elsif v_uid is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
      'institution_id', m.institution_id,
      'role', m.role,
      'status', m.status
    )), '[]'::jsonb)
    into v_memberships
    from public.institution_memberships m
    where m.user_id = v_uid
      and m.status = 'active';

    if jsonb_array_length(v_memberships) = 1 then
      v_role := ((v_memberships->0)->>'role')::public.app_role;
    elsif jsonb_array_length(v_memberships) > 1 then
      v_role := null;
    end if;

    select coalesce(jsonb_agg(distinct perm), '[]'::jsonb)
    into v_permissions
    from (
      select jsonb_array_elements_text(to_jsonb(rp.permissions)) as perm
      from public.institution_memberships m
      join app_private.role_permissions rp on rp.role = m.role
      where m.user_id = v_uid
        and m.status = 'active'
    ) p;
  end if;

  return jsonb_build_object(
    'user_id', v_uid,
    'role', v_role,
    'active', v_active,
    'institution_ids', coalesce(
      (select jsonb_agg(x) from app_private.accessible_institution_ids() x), '[]'::jsonb
    ),
    'permissions', coalesce(v_permissions, '[]'::jsonb),
    'institution_roles', coalesce(v_memberships, '[]'::jsonb)
  );
end;
$$;
grant execute on function app.my_context() to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Membership approval/rejection: Platform Owner only.
-- ---------------------------------------------------------------------------
create or replace function app.approve_membership(p_membership_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_mem public.institution_memberships;
begin
  if not app_private.is_platform_owner() or not app_private.has_permission('platform.users.write') then
    raise exception 'only the Platform Owner may approve membership' using errcode = '42501';
  end if;
  select * into v_mem from public.institution_memberships where id = p_membership_id;
  if not found or v_mem.status <> 'pending' then
    raise exception 'membership is not pending' using errcode = '42501';
  end if;
  if v_mem.email_verified_at is null then
    raise exception 'email identity is not verified' using errcode = '42501';
  end if;
  update public.institution_memberships
  set status = 'active', approved_by = auth.uid(), approved_at = now()
  where id = p_membership_id;
  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  select i.id, 'approval_granted', auth.uid(), jsonb_build_object('membership_id', p_membership_id)
  from public.invitations i
  where i.email = (select email from public.profiles where id = v_mem.user_id)
    and i.institution_id = v_mem.institution_id
    and i.status = 'accepted';
end;
$$;

create or replace function app.reject_membership(p_membership_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_mem public.institution_memberships;
begin
  if not app_private.is_platform_owner() or not app_private.has_permission('platform.users.write') then
    raise exception 'only the Platform Owner may reject membership' using errcode = '42501';
  end if;
  select * into v_mem from public.institution_memberships where id = p_membership_id;
  if not found or v_mem.status <> 'pending' then
    raise exception 'membership is not pending' using errcode = '42501';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'rejection reason is required' using errcode = '22023';
  end if;
  update public.institution_memberships
  set status = 'rejected', rejected_by = auth.uid(), rejected_at = now(), rejection_reason = btrim(p_reason)
  where id = p_membership_id;
  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  select i.id, 'approval_rejected', auth.uid(), jsonb_build_object('membership_id', p_membership_id, 'reason', p_reason)
  from public.invitations i
  where i.email = (select email from public.profiles where id = v_mem.user_id)
    and i.institution_id = v_mem.institution_id
    and i.status = 'accepted';
end;
$$;

grant execute on function app.approve_membership(uuid) to authenticated;
grant execute on function app.reject_membership(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Platform Owner institution access management (replaces supervisor grants).
-- ---------------------------------------------------------------------------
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
  if not app_private.is_platform_owner() or not app_private.has_permission('platform.users.write') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_institution_id is null or not exists (select 1 from public.institutions i where i.id = p_institution_id) then
    raise exception 'institution not found' using errcode = 'P0002';
  end if;

  if coalesce(p_granted, false) then
    insert into public.platform_owner_institution_access (user_id, institution_id, granted_by)
    values (auth.uid(), p_institution_id, null)
    on conflict (user_id, institution_id) do nothing;
  else
    delete from public.platform_owner_institution_access
    where user_id = auth.uid() and institution_id = p_institution_id;
  end if;
end;
$$;

revoke all on function app.platform_owner_set_institution_access(uuid, boolean) from public, anon;
grant execute on function app.platform_owner_set_institution_access(uuid, boolean) to authenticated;

-- Legacy supervisor grant/revoke RPCs removed from active use.
create or replace function app.grant_supervisor_access(p_user_id uuid, p_institution_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin raise exception 'supervisor_role_removed' using errcode = '42501'; end; $$;
create or replace function app.revoke_supervisor_access(p_user_id uuid, p_institution_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin raise exception 'supervisor_role_removed' using errcode = '42501'; end; $$;
revoke all on function app.grant_supervisor_access(uuid, uuid) from public, anon, authenticated;
revoke all on function app.revoke_supervisor_access(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 11. Expiry sweep: Platform Owner only, no supervisor sentinel.
-- ---------------------------------------------------------------------------
create or replace function app.expire_invitations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if not app_private.is_platform_owner()
     or not app_private.has_permission('platform.invitations.write') then
    raise exception 'platform invitation permission required' using errcode = '42501';
  end if;

  insert into public.invitation_events (invitation_id, event_type, detail)
  select i.id, 'expired', jsonb_build_object('expires_at', i.expires_at)
  from public.invitations i
  where i.status = 'sent' and i.expires_at <= now();

  update public.invitations set status = 'expired'
  where status = 'sent' and expires_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
grant execute on function app.expire_invitations() to authenticated;

-- ---------------------------------------------------------------------------
-- 12. RLS / trigger cleanup for renamed access table.
-- ---------------------------------------------------------------------------
alter table public.platform_owner_institution_access enable row level security;

drop trigger if exists trg_supervisor_access_role on public.platform_owner_institution_access;
drop function if exists app_private.validate_supervisor_access_role();

-- Policies: replace supervisor-specific names if they exist.
drop policy if exists supervisor_access_select on public.platform_owner_institution_access;
drop policy if exists platform_owner_access_select on public.platform_owner_institution_access;
create policy platform_owner_access_select on public.platform_owner_institution_access
for select to authenticated
using (
  user_id = auth.uid() and app_private.is_platform_owner()
);

drop policy if exists supervisor_access_insert on public.platform_owner_institution_access;
drop policy if exists supervisor_access_delete on public.platform_owner_institution_access;
drop policy if exists platform_owner_access_insert on public.platform_owner_institution_access;
drop policy if exists platform_owner_access_delete on public.platform_owner_institution_access;
-- Writes go through audited RPCs only.

-- Ensure grants: table should not be directly writable by clients.
revoke all on table public.platform_owner_institution_access from anon, authenticated;
grant select on table public.platform_owner_institution_access to authenticated;

-- ---------------------------------------------------------------------------
-- 13. Defensive cleanup: no profile/membership/invitation row may carry supervisor as active platform role.
-- ---------------------------------------------------------------------------
update public.profiles
set platform_role = null, updated_at = now()
where platform_role = 'supervisor'::public.app_role
  and not (
    id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
    and lower(btrim(email)) = 'ayoubmalleh772@gmail.com'
  );

-- Compatibility view for any legacy SQL objects still referencing the old name.
create or replace view public.supervisor_institution_access as
select user_id, institution_id, granted_by, created_at
from public.platform_owner_institution_access;
comment on view public.supervisor_institution_access is 'Compatibility view; canonical table is platform_owner_institution_access.';

-- The old enum value 'supervisor' remains in pg_enum for compatibility with
-- historical type; it must not be assignable by any new path. Constraints and
-- functions above enforce this.

comment on type public.app_role is
  'Application roles. platform_owner is the only platform-level role; director/admin/coach are institutional. Legacy supervisor enum label may exist but is not assignable.';

commit;
