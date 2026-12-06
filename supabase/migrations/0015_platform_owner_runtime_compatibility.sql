-- Migration 0015 — Complete Platform Owner runtime compatibility.
-- Additive upgrade for the already-existing hosted project. No table or user data
-- is deleted. Only the single Platform Owner identity may approve/reject members
-- or receive explicit institution-access grants.

create or replace function app_private.validate_membership_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_is_platform_owner boolean;
begin
  if NEW.status = 'active' then
    if NEW.email_verified_at is null then
      raise exception 'membership cannot be activated without verified email identity' using errcode = '23514';
    end if;
    select exists (
      select 1 from public.profiles p
      where p.id = NEW.approved_by
        and p.platform_role = 'platform_owner'::public.app_role
        and p.id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
        and lower(btrim(p.email)) = 'ayoubmalleh772@gmail.com'
    ) into v_is_platform_owner;
    if not v_is_platform_owner then
      raise exception 'only the Platform Owner may approve a membership' using errcode = '42501';
    end if;
  end if;

  if NEW.status = 'rejected' then
    select exists (
      select 1 from public.profiles p
      where p.id = NEW.rejected_by
        and p.platform_role = 'platform_owner'::public.app_role
        and p.id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
        and lower(btrim(p.email)) = 'ayoubmalleh772@gmail.com'
    ) into v_is_platform_owner;
    if not v_is_platform_owner then
      raise exception 'only the Platform Owner may reject a membership' using errcode = '42501';
    end if;
  end if;
  return NEW;
end;
$$;

create or replace function app_private.validate_supervisor_access_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = NEW.user_id
      and p.platform_role = 'platform_owner'::public.app_role
      and p.id = 'daf76198-448d-43c9-924a-6445178d429a'::uuid
      and lower(btrim(p.email)) = 'ayoubmalleh772@gmail.com'
  ) then
    raise exception 'institution access grants are reserved for the Platform Owner' using errcode = '23514';
  end if;
  return NEW;
end;
$$;

create or replace function app.cancel_invitation(p_invitation_id uuid, p_reason text default ''::text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations;
begin
  select * into v_inv from public.invitations where id = p_invitation_id;
  if not found or v_inv.status <> 'sent' then
    raise exception 'only a live invitation can be cancelled' using errcode = '42501';
  end if;
  if v_inv.institution_id is null
     or not app_private.can_access_institution(v_inv.institution_id)
     or not (
       (
         app_private.current_role() = 'supervisor'::public.app_role
         and app_private.has_permission('platform.invitations.write')
       )
       or app_private.has_permission('invitations.write', v_inv.institution_id)
     ) then
    raise exception 'not authorized to cancel invitations' using errcode = '42501';
  end if;
  update public.invitations
  set status = 'cancelled',
      cancelled_at = now(),
      token_hash = encode(extensions.digest(encode(extensions.gen_random_bytes(32),'hex'),'sha256'),'hex')
  where id = p_invitation_id;
  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  values (p_invitation_id, 'cancelled', auth.uid(), jsonb_build_object('reason', p_reason));
end;
$$;

create or replace function app.resend_invitation(p_invitation_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations;
  v_token text;
begin
  select * into v_inv from public.invitations where id = p_invitation_id;
  if not found or v_inv.status <> 'sent' then
    raise exception 'only a live invitation can be resent' using errcode = '42501';
  end if;
  if v_inv.institution_id is null
     or not app_private.can_access_institution(v_inv.institution_id)
     or not (
       (
         app_private.current_role() = 'supervisor'::public.app_role
         and app_private.has_permission('platform.invitations.write')
       )
       or app_private.has_permission('invitations.write', v_inv.institution_id)
     ) then
    raise exception 'not authorized to resend invitations' using errcode = '42501';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  update public.invitations
  set token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex'),
      expires_at = now() + interval '7 days',
      last_sent_at = now(),
      resend_count = resend_count + 1
  where id = p_invitation_id;
  insert into public.invitation_events (invitation_id, event_type, actor_id)
  values (p_invitation_id, 'resent', auth.uid());
  return v_token;
end;
$$;

comment on function app_private.validate_membership_transition() is
  'Only the single Platform Owner identity may approve or reject a membership; invited memberships remain pending until this decision.';
comment on function app_private.validate_supervisor_access_role() is
  'Only the single Platform Owner identity may receive explicit institution access grants.';
