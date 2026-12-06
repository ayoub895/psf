-- Migration 0018 — Platform Owner all-institution visibility and platform-wide invitations (ADDITIVE, idempotent).
--
-- Purpose:
--   1. Give the fixed Platform Owner read visibility over every institution in
--      the platform snapshot, without requiring explicit supervisor_institution_access
--      rows and without granting institutional write permissions.
--   2. Ensure platform-wide invitation listing remains available to the Platform Owner.
--   3. Reinforce owner-only approval/rejection RPC checks.
--
-- Safety:
--   - Additive only: CREATE OR REPLACE functions/policies; no DROP TABLE/COLUMN,
--     no DELETE/UPDATE of business data, no role/identity changes.
--   - Idempotent.
--   - Preserves the server-side split between can_access_institution (read scope)
--     and role_for_institution/has_permission (institutional mutation scope).
--   - Private coach notebook remains owner-only through existing RLS.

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
  -- The fixed Platform Owner has platform-wide READ visibility over all
  -- institutions. This does not grant role_for_institution/has_permission for
  -- institutions without an explicit supervisor_institution_access row.
  select i.id
  from public.institutions i
  where app_private.current_role() = 'supervisor'::public.app_role
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.platform_role = 'platform_owner'::public.app_role
        and p.id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
        and lower(btrim(p.email)) = 'ayoubmalleh772@gmail.com'
    )
$$;

comment on function app_private.accessible_institution_ids() is
  'Institution roles: active membership institutions. Platform Owner: all institutions for read visibility, plus explicit grants for institutional mutation scope. Other supervisors: explicit grants only.';

-- Invitations: Platform Owner can read all invitations across all institutions.
drop policy if exists invitations_select on public.invitations;
create policy invitations_select on public.invitations for select to authenticated
using (
  app_private.is_active_user()
  and (
    app_private.current_role() = 'supervisor'
    or invited_by = auth.uid()
    or (app_private.can_access_institution(institution_id)
        and app_private.has_permission('invitations.write', institution_id))
  )
);

drop policy if exists invitation_events_select on public.invitation_events;
create policy invitation_events_select on public.invitation_events for select to authenticated
using (
  exists (
    select 1 from public.invitations i
    where i.id = public.invitation_events.invitation_id
      and (
        app_private.current_role() = 'supervisor'
        or i.invited_by = auth.uid()
        or (app_private.can_access_institution(i.institution_id)
            and app_private.has_permission('invitations.write', i.institution_id))
      )
  )
);

-- Reinforce owner-only approval/rejection. The trigger in 0015 already enforces
-- the exact Platform Owner identity; these RPCs remain explicit and idempotent.
create or replace function app.approve_membership(p_membership_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mem public.institution_memberships;
begin
  if auth.uid() is distinct from 'daf76198-448d-43c9-924a-6445178d429a'::uuid
     or app_private.current_role() is distinct from 'supervisor'::public.app_role
     or not app_private.has_permission('platform.users.write')
     or not exists (
       select 1 from public.profiles p
       where p.id = auth.uid()
         and p.platform_role = 'platform_owner'::public.app_role
         and lower(btrim(p.email)) = 'ayoubmalleh772@gmail.com'
     ) then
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
declare
  v_mem public.institution_memberships;
begin
  if auth.uid() is distinct from 'daf76198-448d-43c9-924a-6445178d429a'::uuid
     or app_private.current_role() is distinct from 'supervisor'::public.app_role
     or not app_private.has_permission('platform.users.write')
     or not exists (
       select 1 from public.profiles p
       where p.id = auth.uid()
         and p.platform_role = 'platform_owner'::public.app_role
         and lower(btrim(p.email)) = 'ayoubmalleh772@gmail.com'
     ) then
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

revoke all on function app.approve_membership(uuid) from public, anon;
grant execute on function app.approve_membership(uuid) to authenticated;
revoke all on function app.reject_membership(uuid, text) from public, anon;
grant execute on function app.reject_membership(uuid, text) to authenticated;
