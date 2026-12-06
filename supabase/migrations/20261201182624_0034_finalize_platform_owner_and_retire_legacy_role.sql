-- Migration 0034 — finalize the hosted Platform Owner authorization model.
-- Removes all runtime Supervisor compatibility objects, aligns the SQL helpers
-- with the verified live catalog, and makes the historical enum slot unusable.
-- Existing account/institution/student/result/attendance/audit rows are preserved.
-- If a legacy access table still contains rows, this migration aborts rather than
-- discarding them. If a non-owner Supervisor profile or pending role row remains,
-- it also aborts for explicit reconciliation instead of silently remapping it.

begin;

-- 1. Protect legacy records before removing compatibility objects.
do $$
declare
  v_rel regclass;
  v_count bigint;
begin
  if exists (
    select 1 from public.profiles
    where platform_role::text = 'supervisor'
      and not (
        id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
        and lower(btrim(email)) = 'ayoubmalleh772@gmail.com'
      )
  ) then
    raise exception 'non-owner Supervisor profile remains; refusing implicit role remapping';
  end if;

  if exists (select 1 from public.institution_memberships where role::text = 'supervisor')
     or exists (select 1 from public.invitations where role::text = 'supervisor') then
    raise exception 'Supervisor membership/invitation rows remain; refusing to rewrite historical role data';
  end if;

  foreach v_rel in array array[
    to_regclass('public.supervisor_institution_access'),
    to_regclass('public.platform_owner_institution_access')
  ] loop
    if v_rel is not null then
      execute format('select count(*) from %s', v_rel) into v_count;
      if v_count > 0 then
        raise exception 'legacy institution access table % contains % rows; refusing to delete access history', v_rel, v_count;
      end if;
    end if;
  end loop;
end
$$;

-- 2. Replace policy/constraint expressions that still mention the retired role.
create temporary table _ps_legacy_policies on commit drop as
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where (coalesce(qual, '') ilike '%supervisor%'
    or coalesce(with_check, '') ilike '%supervisor%')
  and schemaname = 'public'
  and tablename not in ('supervisor_institution_access', 'platform_owner_institution_access');

do $$
declare r record;
begin
  for r in select * from _ps_legacy_policies loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end
$$;

create temporary table _ps_legacy_constraints on commit drop as
select n.nspname as schemaname, c.relname as tablename, con.conname,
       pg_get_constraintdef(con.oid) as definition
from pg_constraint con
join pg_class c on c.oid = con.conrelid
join pg_namespace n on n.oid = c.relnamespace
where con.contype = 'c'
  and n.nspname = 'public'
  and pg_get_constraintdef(con.oid) ilike '%supervisor%'
  and c.relname not in ('institution_memberships', 'invitations');

do $$
declare r record;
begin
  for r in select * from _ps_legacy_constraints loop
    execute format('alter table %I.%I drop constraint %I', r.schemaname, r.tablename, r.conname);
  end loop;
end
$$;

-- 3. Rewrite any remaining function bodies before renaming the enum label.
-- Functions tied to the old access table are replaced explicitly below.
do $$
declare r record; v_definition text;
begin
  for r in
    select n.nspname, p.proname, p.oid,
           pg_get_functiondef(p.oid) as definition
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where p.prokind = 'f'
      and n.nspname in ('app', 'app_private')
      and pg_get_functiondef(p.oid) ilike '%supervisor%'
      and pg_get_functiondef(p.oid) not ilike '%supervisor_institution_access%'
      and p.proname not in ('grant_supervisor_access', 'revoke_supervisor_access', 'supervisor_audit', 'validate_supervisor_access_role')
  loop
    v_definition := replace(r.definition, '''supervisor''::public.app_role', '''platform_owner''::public.app_role');
    v_definition := replace(v_definition, '''supervisor''::app_role', '''platform_owner''::app_role');
    v_definition := replace(v_definition, '''supervisor''', '''platform_owner''');
    execute v_definition;
  end loop;
end
$$;

-- 4. Remove legacy view, RPC stubs, trigger helper and empty access tables.
do $$
declare v_kind "char";
begin
  select c.relkind into v_kind
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'supervisor_institution_access';
  if v_kind = 'v' then
    execute 'drop view public.supervisor_institution_access';
  elsif v_kind = 'm' then
    execute 'drop materialized view public.supervisor_institution_access';
  elsif v_kind in ('r','p') then
    execute 'drop table public.supervisor_institution_access';
  end if;

  if to_regclass('public.platform_owner_institution_access') is not null then
    execute 'drop table public.platform_owner_institution_access';
  end if;
end
$$;

drop function if exists app.grant_supervisor_access(uuid, uuid);
drop function if exists app.revoke_supervisor_access(uuid, uuid);
drop function if exists app.supervisor_audit(uuid);
drop function if exists app.platform_owner_set_institution_access(uuid, boolean);
drop function if exists app_private.validate_supervisor_access_role();

-- 5. Retire the old enum label. The renamed tombstone is not present in any
-- assignable-role constraint, membership/invitation row, or permission catalog.
do $$
begin
  if exists (
    select 1 from pg_enum e
    join pg_type t on t.oid = e.enumtypid
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'app_role' and e.enumlabel = 'supervisor'
  ) then
    alter type public.app_role rename value 'supervisor' to 'retired_role_20261129';
  end if;
end
$$;

-- The only profile allowed to hold platform_role is the fixed Platform Owner.
update public.profiles
set platform_role = 'platform_owner'::public.app_role,
    updated_at = now()
where id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
  and lower(btrim(email)) = 'ayoubmalleh772@gmail.com';

update public.profiles
set platform_role = null,
    updated_at = now()
where platform_role::text = 'retired_role_20261129';

delete from app_private.role_permissions where role::text in ('supervisor', 'retired_role_20261129');

alter table public.institution_memberships
  drop constraint if exists institution_memberships_no_platform_role;
alter table public.institution_memberships
  add constraint institution_memberships_no_platform_role
  check (role in ('director'::public.app_role, 'admin'::public.app_role, 'coach'::public.app_role));

alter table public.invitations
  drop constraint if exists invitations_role_check;
alter table public.invitations
  add constraint invitations_role_check
  check (role in ('director'::public.app_role, 'admin'::public.app_role, 'coach'::public.app_role));

-- 6. Exact authorization helpers from the inspected hosted catalog.
create or replace function app_private.current_role()
returns public.app_role
language sql stable security definer set search_path = ''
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

create or replace function app_private.is_active_user()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.account_status = 'active'
  )
  and (
    app_private.current_role() = 'platform_owner'::public.app_role
    or exists (
      select 1 from public.institution_memberships m
      where m.user_id = auth.uid() and m.status = 'active'
    )
  )
$$;

create or replace function app_private.accessible_institution_ids()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select i.id
  from public.institutions i
  where app_private.current_role() = 'platform_owner'::public.app_role
  union
  select m.institution_id
  from public.institution_memberships m
  where m.user_id = auth.uid()
    and m.status = 'active'
    and app_private.current_role() is distinct from 'platform_owner'::public.app_role
$$;

create or replace function app_private.can_access_institution(p_institution_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_institution_id is not null
    and app_private.is_active_user()
    and exists (
      select 1 from app_private.accessible_institution_ids() accessible(value)
      where accessible.value = p_institution_id
    )
$$;

create or replace function app_private.role_for_institution(p_institution_id uuid)
returns public.app_role
language sql stable security definer set search_path = ''
as $$
  select case
    when app_private.current_role() = 'platform_owner'::public.app_role
      and app_private.can_access_institution(p_institution_id)
      then 'platform_owner'::public.app_role
    else (
      select m.role from public.institution_memberships m
      where m.user_id = auth.uid()
        and m.institution_id = p_institution_id
        and m.status = 'active'
      limit 1
    )
  end
$$;

create or replace function app_private.has_permission(p_permission text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select p_permission = any(rp.permissions)
    from app_private.role_permissions rp
    where rp.role = app_private.current_role()
  ), false) and app_private.is_active_user()
$$;

create or replace function app_private.has_permission(p_permission text, p_institution_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app_private.is_active_user()
    and app_private.can_access_institution(p_institution_id)
    and coalesce((
      select p_permission = any(rp.permissions)
      from app_private.role_permissions rp
      where rp.role = app_private.role_for_institution(p_institution_id)
    ), false)
$$;

create or replace function app_private.can_invite_role(p_target_role public.app_role, p_institution_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app_private.is_active_user()
    and p_target_role in ('director'::public.app_role, 'admin'::public.app_role, 'coach'::public.app_role)
    and p_institution_id is not null
    and app_private.can_access_institution(p_institution_id)
    and case
      when app_private.current_role() = 'platform_owner'::public.app_role
        then p_target_role in ('director'::public.app_role, 'admin'::public.app_role, 'coach'::public.app_role)
      when app_private.role_for_institution(p_institution_id) = 'director'::public.app_role
        then p_target_role in ('admin'::public.app_role, 'coach'::public.app_role)
      when app_private.role_for_institution(p_institution_id) = 'admin'::public.app_role
        then p_target_role = 'coach'::public.app_role
      else false
    end
$$;

create or replace function app_private.normalize_role_text(p_role text)
returns public.app_role
language plpgsql immutable set search_path = ''
as $$
declare v_role text := lower(btrim(coalesce(p_role, '')));
begin
  if v_role = 'manager' then v_role := 'director'; end if;
  if v_role not in ('director', 'admin', 'coach') then return null; end if;
  return v_role::public.app_role;
end
$$;

-- Replace any stale table-dependent creation/context/approval functions with
-- the exact Platform Owner-only hosted implementations.
create or replace function app.create_institution(p_code text, p_name_ar text, p_name_fr text default '', p_name_en text default '')
returns public.institutions
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_name_ar text := btrim(coalesce(p_name_ar, ''));
  v_name_fr text := btrim(coalesce(p_name_fr, ''));
  v_name_en text := btrim(coalesce(p_name_en, ''));
  v_institution public.institutions;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if app_private.current_role() is distinct from 'platform_owner'::public.app_role
     or not app_private.is_active_user()
     or not app_private.has_permission('platform.institutions.write') then
    raise exception 'platform institution creation permission required' using errcode = '42501';
  end if;
  if v_code = '' or v_name_ar = '' then raise exception 'institution code and Arabic name are required' using errcode = '22023'; end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9._-]{1,39}$' then raise exception 'institution code format is invalid' using errcode = '22023'; end if;
  if char_length(v_name_ar) > 120 or char_length(v_name_fr) > 120 or char_length(v_name_en) > 120 then
    raise exception 'institution name is too long' using errcode = '22001';
  end if;
  begin
    insert into public.institutions (code, name_ar, name_fr, name_en, created_by)
    values (v_code, v_name_ar, v_name_fr, v_name_en, v_actor)
    returning * into v_institution;
  exception when unique_violation then
    raise exception 'institution code already exists' using errcode = '23505';
  end;
  perform app.seed_institution_defaults(v_institution.id);
  return v_institution;
end
$$;

create or replace function app.my_context()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_internal_role public.app_role := app_private.current_role();
  v_public_role public.app_role := v_internal_role;
  v_active boolean := app_private.is_active_user();
  v_memberships jsonb := '[]'::jsonb;
  v_role public.app_role := v_public_role;
  v_permissions jsonb := '[]'::jsonb;
begin
  if v_internal_role = 'platform_owner'::public.app_role then
    v_permissions := coalesce((
      select to_jsonb(rp.permissions) from app_private.role_permissions rp where rp.role = v_internal_role
    ), '[]'::jsonb);
  elsif v_uid is not null then
    select coalesce(jsonb_agg(jsonb_build_object('institution_id', m.institution_id, 'role', m.role, 'status', m.status)), '[]'::jsonb)
    into v_memberships
    from public.institution_memberships m
    where m.user_id = v_uid and m.status = 'active';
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
      where m.user_id = v_uid and m.status = 'active'
    ) p;
  end if;
  return jsonb_build_object(
    'user_id', v_uid,
    'role', v_role,
    'active', v_active,
    'institution_ids', coalesce((select jsonb_agg(x) from app_private.accessible_institution_ids() x), '[]'::jsonb),
    'permissions', coalesce(v_permissions, '[]'::jsonb),
    'institution_roles', coalesce(v_memberships, '[]'::jsonb)
  );
end
$$;

create or replace function app.approve_membership(p_membership_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_mem public.institution_memberships;
begin
  if auth.uid() is distinct from 'daf76198-448d-43c9-924a-6445178d429a'::uuid
     or app_private.current_role() is distinct from 'platform_owner'::public.app_role
     or not app_private.has_permission('platform.users.write')
     or not exists (select 1 from public.profiles p where p.id = auth.uid()
       and p.platform_role = 'platform_owner'::public.app_role
       and lower(btrim(p.email)) = 'ayoubmalleh772@gmail.com') then
    raise exception 'only the Platform Owner may approve membership' using errcode = '42501';
  end if;
  select * into v_mem from public.institution_memberships where id = p_membership_id;
  if not found or v_mem.status <> 'pending' then raise exception 'membership is not pending' using errcode = '42501'; end if;
  if v_mem.email_verified_at is null then raise exception 'email identity is not verified' using errcode = '42501'; end if;
  update public.institution_memberships set status = 'active', approved_by = auth.uid(), approved_at = now() where id = p_membership_id;
  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  select i.id, 'approval_granted', auth.uid(), jsonb_build_object('membership_id', p_membership_id)
  from public.invitations i
  where i.email = (select email from public.profiles where id = v_mem.user_id)
    and i.institution_id = v_mem.institution_id and i.status = 'accepted';
end
$$;

create or replace function app.reject_membership(p_membership_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_mem public.institution_memberships;
begin
  if auth.uid() is distinct from 'daf76198-448d-43c9-924a-6445178d429a'::uuid
     or app_private.current_role() is distinct from 'platform_owner'::public.app_role
     or not app_private.has_permission('platform.users.write')
     or not exists (select 1 from public.profiles p where p.id = auth.uid()
       and p.platform_role = 'platform_owner'::public.app_role
       and lower(btrim(p.email)) = 'ayoubmalleh772@gmail.com') then
    raise exception 'only the Platform Owner may reject membership' using errcode = '42501';
  end if;
  select * into v_mem from public.institution_memberships where id = p_membership_id;
  if not found or v_mem.status <> 'pending' then raise exception 'membership is not pending' using errcode = '42501'; end if;
  if p_reason is null or btrim(p_reason) = '' then raise exception 'rejection reason is required' using errcode = '22023'; end if;
  update public.institution_memberships
  set status = 'rejected', rejected_by = auth.uid(), rejected_at = now(), rejection_reason = btrim(p_reason)
  where id = p_membership_id;
  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  select i.id, 'approval_rejected', auth.uid(), jsonb_build_object('membership_id', p_membership_id, 'reason', p_reason)
  from public.invitations i
  where i.email = (select email from public.profiles where id = v_mem.user_id)
    and i.institution_id = v_mem.institution_id and i.status = 'accepted';
end
$$;

-- 7. Restore policy and constraint definitions with Platform Owner semantics.
do $$
declare
  r record;
  v_roles text;
  v_name text;
  v_qual text;
  v_check text;
  v_sql text;
begin
  for r in select * from _ps_legacy_constraints loop
    v_name := replace(r.conname, 'supervisor', 'platform_owner');
    v_sql := replace(r.definition, '''supervisor''::public.app_role', '''platform_owner''::public.app_role');
    v_sql := replace(v_sql, '''supervisor''', '''platform_owner''');
    execute format('alter table %I.%I add constraint %I %s', r.schemaname, r.tablename, v_name, v_sql);
  end loop;

  for r in select * from _ps_legacy_policies loop
    v_name := replace(r.policyname, 'supervisor', 'platform_owner');
    v_roles := array_to_string(array(select quote_ident(x::text) from unnest(r.roles) x), ', ');
    v_qual := replace(r.qual, '''supervisor''::public.app_role', '''platform_owner''::public.app_role');
    v_qual := replace(v_qual, '''supervisor''', '''platform_owner''');
    v_check := replace(r.with_check, '''supervisor''::public.app_role', '''platform_owner''::public.app_role');
    v_check := replace(v_check, '''supervisor''', '''platform_owner''');
    execute format('drop policy if exists %I on %I.%I', v_name, r.schemaname, r.tablename);
    v_sql := format('create policy %I on %I.%I as %s for %s to %s', v_name, r.schemaname, r.tablename, r.permissive, r.cmd, v_roles);
    if v_qual is not null then v_sql := v_sql || format(' using (%s)', v_qual); end if;
    if v_check is not null then v_sql := v_sql || format(' with check (%s)', v_check); end if;
    execute v_sql;
  end loop;
end
$$;

-- 8. Keep the one canonical hourly expiry job only.
do $$
declare v_job record;
begin
  if to_regclass('cron.job') is null then raise exception 'pg_cron job catalog is unavailable'; end if;
  for v_job in select jobid from cron.job where jobname = 'performance-sportive-invitation-expiry' loop
    perform cron.unschedule(v_job.jobid);
  end loop;
  if not exists (select 1 from cron.job where jobname = 'performance-sportive-expire-invitations' and active) then
    raise exception 'canonical invitation expiry cron job is missing or inactive';
  end if;
end
$$;

comment on type public.app_role is 'Active roles: platform_owner, director, admin, coach. retired_role_20261129 is a non-assignable historical tombstone.';

commit;
