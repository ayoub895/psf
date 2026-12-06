-- Migration 0017 — Platform Owner institution scope repair (ADDITIVE, idempotent).
--
-- Purpose:
--   Ensure the fixed Platform Owner has explicit institution scope for legacy
--   institutions that are readable by RLS but missing from the owner-visible
--   access set because created_by is NULL and no explicit supervisor access row
--   exists. This fixes the reported empty institution selector without creating
--   memberships, without creating fake users, and without changing existing
--   institution ownership attribution.
--
-- Safety:
--   - Additive only: INSERTs only, no DELETE/UPDATE of business data.
--   - Idempotent: ON CONFLICT DO NOTHING.
--   - No table/column/policy/constraint deletion or recreation.
--   - Does not change the Platform Owner identity or role model.
--   - Does not grant access to non-owner identities.
--
-- IMPORTANT: Do not apply to the live Supabase project without explicit human
-- approval after preflight evidence review.

do $repair$
declare
  v_owner_id uuid := 'daf76198-448d-43c9-924a-6445178d429a'::uuid;
  v_owner_email text := 'ayoubmalleh772@gmail.com';
begin
  -- Abort loudly if the fixed Platform Owner identity is not present/consistent.
  if not exists (
    select 1
    from public.profiles p
    where p.id = v_owner_id
      and lower(btrim(p.email)) = v_owner_email
      and p.platform_role = 'platform_owner'::public.app_role
  ) then
    raise exception 'Platform Owner identity is missing or inconsistent; aborting 0017 without changes';
  end if;

  -- Grant explicit access only for institutions that are currently unscoped for
  -- the Platform Owner by creator attribution. created_by IS NULL is the known
  -- legacy gap; created_by = owner is included as a harmless explicit-scope
  -- reinforcement for idempotent repair.
  insert into public.supervisor_institution_access (user_id, institution_id, granted_by)
  select v_owner_id, i.id, null
  from public.institutions i
  where (i.created_by is null or i.created_by = v_owner_id)
    and not exists (
      select 1
      from public.supervisor_institution_access s
      where s.user_id = v_owner_id
        and s.institution_id = i.id
    )
  on conflict (user_id, institution_id) do nothing;
end;
$repair$;
