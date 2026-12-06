-- =============================================================================
-- Migration 0012 — Atomic institution creation and creator-derived access.
-- Depends on: 0011_storage_and_seeds.sql
--
-- APPLIED TO HOSTED PROJECT 2026-11-24 (migration 20261124195454).
-- This file does not modify earlier migrations, does not drop a table/column/
-- policy/constraint, and performs no migration-time deletion of application data.
-- The runtime revoke_supervisor_access RPC deletes only the specific access grant
-- requested by an authorised supervisor.
--
-- Verified by read-only hosted catalog inspection on 2026-11-24:
--   * profiles.platform_role exists; profiles.role does not.
--   * app_private.current_role() reads profiles.platform_role only.
--   * app_private.role_for_institution(uuid) determines institution roles.
--   * app_private.accessible_institution_ids()/can_access_institution(uuid) exist.
--   * institutions.created_by exists and references profiles.id.
--   * supervisor_institution_access has CHECK (granted_by IS NULL OR granted_by <> user_id).
--   * trg_institution_creator_access on institutions calls
--     app_private.grant_creator_access_to_new_institution() and currently attempts
--     a self-grant (user_id = auth.uid(), granted_by = auth.uid()).
--   * trg_institution_seed_defaults on institutions calls
--     app_private.seed_new_institution_defaults().
--   * app.seed_institution_defaults(uuid) is already scoped and idempotent.
--   * institutions_update allows institutions.write scoped to institution OR
--     platform.institutions.write; director has institutions.write.
--   * supervisor has platform.institutions.write/users.write/invitations.write/audit.read.
--   * Hosted migration history has only three timestamp-based records.
--
-- This correction keeps the atomic create_institution architecture but aligns it
-- to the hosted authorization model. It does not replace current_role(), does
-- not rewrite unrelated membership/invitation/audit policies, and does not
-- remove director institution-update permission.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Neutralize the broken creator self-grant trigger function.
--    The existing trigger trg_institution_creator_access remains in place.
--    Its function must not insert a supervisor_institution_access row for the
--    authenticated creator, because that violates the self-grant CHECK.
-- -----------------------------------------------------------------------------
create or replace function app_private.grant_creator_access_to_new_institution()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Creator access is derived from institutions.created_by. No self-grant row.
  return NEW;
end;
$$;

comment on function app_private.grant_creator_access_to_new_institution() is
  'Neutralized: creator access is derived from institutions.created_by; no supervisor_institution_access self-grant row is inserted.';

-- -----------------------------------------------------------------------------
-- 2. Creator-derived access helpers. current_role() remains platform-only.
-- -----------------------------------------------------------------------------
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
  -- Supervisors receive explicitly granted institutions.
  select s.institution_id
  from public.supervisor_institution_access s
  where s.user_id = auth.uid()
    and app_private.current_role() = 'supervisor'::public.app_role
  union
  -- Supervisors also receive institutions they created. This is derived from
  -- created_by, never from a self-granted supervisor_institution_access row.
  select i.id
  from public.institutions i
  where i.created_by = auth.uid()
    and app_private.current_role() = 'supervisor'::public.app_role
$$;

comment on function app_private.accessible_institution_ids() is
  'Supervisor access: explicit supervisor_institution_access rows plus institutions.created_by. Non-supervisors: active memberships only.';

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
      from app_private.accessible_institution_ids() as accessible(value)
      where accessible.value = p_institution_id
    )
$$;

comment on function app_private.can_access_institution(uuid) is
  'Institution access check uses accessible_institution_ids(), including creator-derived supervisor access.';

create or replace function app_private.role_for_institution(p_institution_id uuid)
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when app_private.current_role() = 'supervisor'::public.app_role
      and (
        exists (
          select 1
          from public.supervisor_institution_access s
          where s.user_id = auth.uid()
            and s.institution_id = p_institution_id
        )
        or exists (
          select 1
          from public.institutions i
          where i.id = p_institution_id
            and i.created_by = auth.uid()
        )
      )
    then 'supervisor'::public.app_role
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

comment on function app_private.role_for_institution(uuid) is
  'Supervisor role for explicitly granted or creator-derived institutions; otherwise active membership role for the requested institution.';

-- -----------------------------------------------------------------------------
-- 3. Protect created_by and support creator lookup.
-- -----------------------------------------------------------------------------
create or replace function app_private.protect_institution_created_by()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if TG_OP = 'UPDATE' and OLD.created_by is distinct from NEW.created_by then
    raise exception 'institution creator is immutable' using errcode = '42501';
  end if;
  return NEW;
end;
$$;

create or replace trigger trg_protect_institution_created_by
before update on public.institutions
for each row execute function app_private.protect_institution_created_by();

create index if not exists institutions_created_by_idx
  on public.institutions (created_by);

-- -----------------------------------------------------------------------------
-- 4. Institution RLS: close direct insert; preserve director update permission.
-- -----------------------------------------------------------------------------
alter policy institutions_insert on public.institutions
  to authenticated
  with check (false);

alter policy institutions_update on public.institutions
  to authenticated
  using (
    app_private.is_active_user()
    and app_private.can_access_institution(id)
    and (
      app_private.has_permission('institutions.write', id)
      or app_private.has_permission('platform.institutions.write')
    )
  )
  with check (
    app_private.is_active_user()
    and app_private.can_access_institution(id)
    and (
      app_private.has_permission('institutions.write', id)
      or app_private.has_permission('platform.institutions.write')
    )
  );

revoke insert on public.institutions from authenticated, anon;

-- -----------------------------------------------------------------------------
-- 5. Preserve scoped seed authorization. The existing INSERT trigger
--    trg_institution_seed_defaults also initializes defaults; explicit calls
--    remain idempotent and safe.
-- -----------------------------------------------------------------------------
create or replace function app.seed_institution_defaults(p_institution_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_key text;
begin
  if not app_private.can_access_institution(p_institution_id)
     or not (
       app_private.has_permission('institutions.write', p_institution_id)
       or (
         app_private.current_role() = 'supervisor'::public.app_role
         and app_private.has_permission('platform.institutions.write')
       )
     ) then
    raise exception 'not authorized to seed this institution' using errcode = '42501';
  end if;

  foreach v_key in array array['hold', 'forearm', 'abs', 'navette']
  loop
    insert into public.test_definitions (institution_id, key, enabled, seconds)
    values (p_institution_id, v_key, true, v_key = 'hold')
    on conflict (institution_id, key) do nothing;
  end loop;

  insert into public.sur20_barmes (institution_id, gender, version, label, levels, warnings, active, archived)
  values
    (p_institution_id, 'male', 1, 'SUR20 homme — brouillon', '{}'::jsonb, '[]'::jsonb, false, false),
    (p_institution_id, 'female', 1, 'SUR20 femme — brouillon', '{}'::jsonb, '[]'::jsonb, false, false)
  on conflict (institution_id, gender, version) do nothing;
end;
$$;

comment on function app.seed_institution_defaults(uuid) is
  'Idempotent institution bootstrap. Requires can_access_institution and institution-scoped institutions.write or supervisor platform.institutions.write.';

-- -----------------------------------------------------------------------------
-- 6. Atomic institution creation RPC.
--    The INSERT fires existing institution triggers in the same transaction,
--    including trg_institution_seed_defaults when present on the hosted DB.
-- -----------------------------------------------------------------------------
create or replace function app.create_institution(
  p_code text,
  p_name_ar text,
  p_name_fr text default '',
  p_name_en text default ''
)
returns public.institutions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_name_ar text := btrim(coalesce(p_name_ar, ''));
  v_name_fr text := btrim(coalesce(p_name_fr, ''));
  v_name_en text := btrim(coalesce(p_name_en, ''));
  v_institution public.institutions;
begin
  if v_actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if app_private.current_role() is distinct from 'supervisor'::public.app_role
     or not app_private.is_active_user()
     or not app_private.has_permission('platform.institutions.write') then
    raise exception 'platform institution creation permission required' using errcode = '42501';
  end if;

  if v_code = '' or v_name_ar = '' then
    raise exception 'institution code and Arabic name are required' using errcode = '22023';
  end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9._-]{1,39}$' then
    raise exception 'institution code format is invalid' using errcode = '22023';
  end if;
  if char_length(v_name_ar) > 120
     or char_length(v_name_fr) > 120
     or char_length(v_name_en) > 120 then
    raise exception 'institution name is too long' using errcode = '22001';
  end if;

  begin
    insert into public.institutions (code, name_ar, name_fr, name_en, created_by)
    values (v_code, v_name_ar, v_name_fr, v_name_en, v_actor)
    returning * into v_institution;
  exception
    when unique_violation then
      raise exception 'institution code already exists' using errcode = '23505';
  end;

  -- The hosted DB also has trg_institution_seed_defaults; this explicit call is
  -- idempotent and keeps the RPC self-sufficient when that trigger is absent.
  perform app.seed_institution_defaults(v_institution.id);

  return v_institution;
end;
$$;

comment on function app.create_institution(text, text, text, text) is
  'Atomic platform-supervisor institution creation. Creator access is derived from created_by; defaults are seeded idempotently in the same transaction.';

revoke all on function app.create_institution(text, text, text, text)
  from public, anon, authenticated;
grant execute on function app.create_institution(text, text, text, text)
  to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Supervisor grant/revoke hardening: institution scope required.
-- -----------------------------------------------------------------------------
create or replace function app.grant_supervisor_access(p_user_id uuid, p_institution_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app_private.current_role() <> 'supervisor'::public.app_role
     or not app_private.has_permission('platform.users.write') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user_id is null or p_institution_id is null then
    raise exception 'user and institution are required' using errcode = '22023';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'self-grant is not allowed' using errcode = '42501';
  end if;
  if not app_private.can_access_institution(p_institution_id) then
    raise exception 'institution not found or out of scope' using errcode = '42501';
  end if;

  insert into public.supervisor_institution_access (user_id, institution_id, granted_by)
  values (p_user_id, p_institution_id, auth.uid())
  on conflict do nothing;
end;
$$;

create or replace function app.revoke_supervisor_access(p_user_id uuid, p_institution_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app_private.current_role() <> 'supervisor'::public.app_role
     or not app_private.has_permission('platform.users.write') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user_id is null or p_institution_id is null then
    raise exception 'user and institution are required' using errcode = '22023';
  end if;
  if not app_private.can_access_institution(p_institution_id) then
    raise exception 'institution not found or out of scope' using errcode = '42501';
  end if;

  delete from public.supervisor_institution_access
  where user_id = p_user_id and institution_id = p_institution_id;
end;
$$;
