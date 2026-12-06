-- Migration 0040 — idempotent invitation acceptance.
--
-- 0038 made invitation acceptance immediate. This migration keeps that
-- behaviour and adds a safe retry path for the real failure mode where the
-- browser loses the response after the database committed:
--
--   * the first call activates the membership and marks the invitation accepted;
--   * a retry with the same token and the same authenticated recipient returns
--     the same institution instead of failing with "already used";
--   * a different authenticated email is still rejected before any write.
--
-- It does not delete invitations, profiles or memberships, does not require
-- email_confirmed_at, and does not reintroduce Platform Owner approval.
-- Existing 0038 installations are NOT re-applied; this file replaces only the
-- two functions involved, so it is safe for an already-migrated project.

create or replace function app_private.validate_membership_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_approver_role public.app_role;
begin
  if new.status = 'active' then
    if current_setting('app.invitation_acceptance', true) = 'on'
       and auth.uid() is not null
       and auth.uid() = new.user_id then
      null;
    else
      if new.email_verified_at is null then
        raise exception 'membership cannot be activated without verified email identity' using errcode = '23514';
      end if;
      select p.platform_role into v_approver_role
      from public.profiles p where p.id = new.approved_by;
      if v_approver_role is distinct from 'platform_owner'::public.app_role then
        raise exception 'only the Platform Owner may approve a membership' using errcode = '42501';
      end if;
    end if;
  end if;

  if new.status = 'rejected' then
    select p.platform_role into v_approver_role
    from public.profiles p where p.id = new.rejected_by;
    if v_approver_role is distinct from 'platform_owner'::public.app_role then
      raise exception 'only the Platform Owner may reject a membership' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

comment on function app_private.validate_membership_transition() is
  'Allows immediate activation only inside app.accept_invitation for the authenticated invited user; other active/rejected transitions require Platform Owner authority.';

create or replace function app.accept_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations;
  v_user auth.users;
  v_profile_id uuid;
  v_membership public.institution_memberships;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_token is null or btrim(p_token) = '' then
    raise exception 'invitation token required' using errcode = '22023';
  end if;

  -- Lock the row even when already accepted so two concurrent retries cannot
  -- race each other. Unlike 0038, the status/expiry filters are evaluated after
  -- the authenticated recipient is known.
  select * into v_inv
  from public.invitations
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  for update;

  if not found then
    raise exception 'invalid, expired or already used invitation' using errcode = '42501';
  end if;

  select * into v_user from auth.users where id = auth.uid();
  if not found or v_user.email is null or lower(v_user.email) <> v_inv.email then
    raise exception 'authenticated email does not match the invitation' using errcode = '42501';
  end if;

  -- Idempotent retry after a committed first attempt. Return exactly the same
  -- institution only when the same recipient already has the active membership.
  if v_inv.status = 'accepted' then
    select * into v_membership
    from public.institution_memberships
    where user_id = auth.uid()
      and institution_id = v_inv.institution_id
      and status = 'active';
    if found then
      return v_inv.institution_id;
    end if;
    raise exception 'invitation already accepted without an active membership' using errcode = '42501';
  end if;

  if v_inv.status <> 'sent' then
    raise exception 'invalid, expired or already used invitation' using errcode = '42501';
  end if;
  if v_inv.expires_at <= now() then
    raise exception 'invitation expired' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.profiles pr
    where pr.email = v_inv.email and pr.id <> auth.uid()
  ) then
    raise exception 'email already belongs to another account' using errcode = '23505';
  end if;

  select id into v_profile_id from public.profiles where id = auth.uid();
  if v_profile_id is null then
    insert into public.profiles (id, email, full_name)
    values (auth.uid(), v_inv.email, v_inv.name)
    returning id into v_profile_id;
  elsif (select lower(email) from public.profiles where id = auth.uid()) <> v_inv.email then
    raise exception 'profile email does not match the invitation' using errcode = '42501';
  end if;

  -- A pre-existing active membership is not silently overwritten through an
  -- invitation. The only exception is the retry path above, after the first
  -- transaction has already marked this invitation accepted.
  select * into v_membership
  from public.institution_memberships
  where user_id = auth.uid()
    and institution_id = v_inv.institution_id
    and status = 'active';
  if found then
    raise exception 'an active membership already exists for this institution' using errcode = '23505';
  end if;

  perform set_config('app.invitation_acceptance', 'on', true);

  insert into public.institution_memberships (
    user_id, institution_id, role, status, email_verified_at,
    approved_by, approved_at, rejected_by, rejected_at, rejection_reason
  ) values (
    auth.uid(), v_inv.institution_id, v_inv.role, 'active', null,
    null, null, null, null, null
  )
  on conflict (user_id, institution_id) do update
    set role = excluded.role,
        status = 'active',
        email_verified_at = null,
        approved_by = null,
        approved_at = null,
        rejected_by = null,
        rejected_at = null,
        rejection_reason = null;

  perform set_config('app.invitation_acceptance', 'off', true);

  update public.invitations
  set status = 'accepted', accepted_at = now()
  where id = v_inv.id;

  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  values (
    v_inv.id,
    'accepted',
    auth.uid(),
    jsonb_build_object('institution_id', v_inv.institution_id, 'membership_status', 'active')
  );

  return v_inv.institution_id;
end;
$$;

comment on function app.accept_invitation(text) is
  'Redeems a valid invitation once and activates the invited institution membership immediately; a retry by the same authenticated recipient returns the same institution without creating duplicates.';

grant execute on function app.accept_invitation(text) to authenticated;
