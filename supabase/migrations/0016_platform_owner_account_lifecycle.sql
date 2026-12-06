-- Migration 0016 — Platform Owner account lifecycle.
-- Additive only: preserves profile UUIDs and every historical FK reference.
-- A final deletion is an irreversible tombstone, not a destructive row delete.

alter table public.profiles
  add column if not exists account_status text not null default 'active',
  add column if not exists suspended_at timestamptz,
  add column if not exists suspended_by uuid references public.profiles(id) on delete set null,
  add column if not exists suspension_reason text,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.profiles(id) on delete set null,
  add column if not exists deletion_reason text;

do $constraint$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_account_status_check'
  ) then
    alter table public.profiles
      add constraint profiles_account_status_check
      check (account_status in ('active', 'suspended', 'deleted'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_account_lifecycle_consistency_check'
  ) then
    alter table public.profiles
      add constraint profiles_account_lifecycle_consistency_check
      check (
        (account_status = 'active' and suspended_at is null and deleted_at is null)
        or (account_status = 'suspended' and suspended_at is not null and deleted_at is null)
        or (account_status = 'deleted' and deleted_at is not null)
      );
  end if;
end;
$constraint$;

create index if not exists profiles_account_status_idx
  on public.profiles (account_status);

-- Redact profile PII from future audit snapshots. Historical audit rows remain
-- untouched; the account lifecycle event still records status/reason metadata.
create or replace function app_private.audit_payload(p_table text, p_data jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $function$
begin
  if p_data is null then return null; end if;
  case p_table
    when 'messages' then return p_data - 'body';
    when 'invitations' then return p_data - 'token_hash';
    when 'profiles' then return p_data - 'email' - 'phone' - 'full_name';
    else return p_data;
  end case;
end;
$function$;

-- Account status is part of the same central gate used by RLS and RPCs.
create or replace function app_private.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.account_status = 'active'
  )
  and (
    app_private.current_role() = 'supervisor'
    or exists (
      select 1 from public.institution_memberships m
      where m.user_id = auth.uid() and m.status = 'active'
    )
  )
$function$;

-- Only the fixed Platform Owner may suspend, restore or tombstone an account.
-- The profile row and UUID are deliberately retained to preserve all FK history,
-- audit references, results, attendance, sessions, messages and private notebooks.
create or replace function app.set_account_status(
  p_user_id uuid,
  p_status text,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_target public.profiles;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
begin
  if auth.uid() <> 'daf76198-448d-43c9-924a-6445178d429a'::uuid
     or app_private.current_role() is distinct from 'supervisor'::public.app_role
     or not exists (
       select 1 from public.profiles owner_profile
       where owner_profile.id = auth.uid()
         and owner_profile.platform_role = 'platform_owner'::public.app_role
         and lower(btrim(owner_profile.email)) = 'ayoubmalleh772@gmail.com'
     ) then
    raise exception 'only the Platform Owner may manage accounts' using errcode = '42501';
  end if;

  if p_user_id is null or p_user_id = auth.uid() then
    raise exception 'invalid target account' using errcode = '22023';
  end if;
  if p_status not in ('active', 'suspended', 'deleted') then
    raise exception 'invalid account status' using errcode = '22023';
  end if;

  select * into v_target
  from public.profiles
  where id = p_user_id
  for update;
  if not found then
    raise exception 'account not found' using errcode = 'P0002';
  end if;
  if v_target.id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
     or v_target.platform_role = 'platform_owner'::public.app_role then
    raise exception 'the Platform Owner account is protected' using errcode = '42501';
  end if;
  if v_target.account_status = 'deleted' and p_status <> 'deleted' then
    raise exception 'a deleted account cannot be restored' using errcode = '23514';
  end if;
  if p_status = 'active' and v_target.account_status <> 'suspended' then
    raise exception 'only a suspended account can be restored' using errcode = '23514';
  end if;
  if p_status = 'suspended' and v_target.account_status <> 'active' then
    raise exception 'only an active account can be suspended' using errcode = '23514';
  end if;

  update public.profiles
  set account_status = p_status,
      suspended_at = case when p_status = 'suspended' then now() else null end,
      suspended_by = case when p_status = 'suspended' then auth.uid() else null end,
      suspension_reason = case when p_status = 'suspended' then nullif(v_reason, '') else null end,
      deleted_at = case when p_status = 'deleted' then now() else deleted_at end,
      deleted_by = case when p_status = 'deleted' then auth.uid() else deleted_by end,
      deletion_reason = case when p_status = 'deleted' then nullif(v_reason, '') else deletion_reason end,
      email = case when p_status = 'deleted' then null else email end,
      full_name = case when p_status = 'deleted' then 'Deleted account' else full_name end,
      phone = case when p_status = 'deleted' then null else phone end,
      updated_at = now()
  where id = p_user_id;

  return jsonb_build_object(
    'user_id', p_user_id,
    'account_status', p_status,
    'changed_at', now(),
    'deleted_identity_retained', p_status = 'deleted'
  );
end;
$function$;

revoke all on function app.set_account_status(uuid, text, text) from public, anon;
grant execute on function app.set_account_status(uuid, text, text) to authenticated;

comment on column public.profiles.account_status is
  'Global account lifecycle gate: active, suspended or deleted. Deleted rows are tombstones retained for historical FK integrity.';
comment on function app.set_account_status(uuid, text, text) is
  'Platform Owner only. Suspends/restores or tombstones accounts without deleting profile UUIDs or historical institutional records.';
