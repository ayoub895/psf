-- Migration 0020: Platform Owner hardening and clean-install compatibility fixes
-- Forward-only, non-destructive. Preserves historical migrations and data.
--
-- PURPOSE
-- 1. Keep Platform Owner as the sole active platform-level identity.
-- 2. Harden direct RPC execution for invitation expiry.
-- 3. Provide a platform-owner-named audit RPC while preserving supervisor_audit.
-- 4. Enrich app.my_context() so institutional roles receive correct role/permissions
--    for Edge Function permission checks, without weakening RLS.

begin;

-- ---------------------------------------------------------------------------
-- expire_invitations: direct RPC must enforce platform authorization internally.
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
  if app_private.current_role() is distinct from 'supervisor'::public.app_role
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

-- ---------------------------------------------------------------------------
-- Platform Owner audit RPC. supervisor_audit is preserved for compatibility.
-- ---------------------------------------------------------------------------
create or replace function app.platform_owner_audit(p_institution_id uuid)
returns table(occurred_at timestamptz, action text, entity_type text, entity_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query select * from app.supervisor_audit(p_institution_id);
end;
$$;

grant execute on function app.platform_owner_audit(uuid) to authenticated;

comment on function app.platform_owner_audit(uuid) is
  'Platform-owner named compatibility wrapper. Delegates to app.supervisor_audit, which retains the historical internal sentinel name.';

-- ---------------------------------------------------------------------------
-- my_context: preserve platform owner behavior and expose institutional role/
-- permissions for active single/multi-institution members. RLS/RPCs remain the
-- authoritative per-institution enforcement.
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
  v_internal_role public.app_role := app_private.current_role();
  v_public_role public.app_role := case
    when v_internal_role = 'supervisor'::public.app_role
      then 'platform_owner'::public.app_role
    else v_internal_role
  end;
  v_active boolean := app_private.is_active_user();
  v_memberships jsonb := '[]'::jsonb;
  v_role public.app_role := v_public_role;
  v_permissions jsonb := '[]'::jsonb;
begin
  if v_internal_role = 'supervisor'::public.app_role then
    v_permissions := coalesce(
      (select to_jsonb(rp.permissions)
       from app_private.role_permissions rp
       where rp.role = v_internal_role),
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

commit;
