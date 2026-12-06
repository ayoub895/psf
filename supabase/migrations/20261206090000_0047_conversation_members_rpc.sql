-- =============================================================================
-- Migration 0047 — conversation member directory RPC.
-- =============================================================================
-- Conversation pickers need peer name/role/avatar for the caller's own
-- institution(s). The profiles RLS already returns peer profiles, but the
-- memberships RLS only returns another user's membership to users with
-- users.write, so a coach snapshot cannot tell a peer's institution or role.
-- This narrow SECURITY DEFINER directory returns ONLY active director/admin/
-- coach members of institutions the caller can already access: user id, display
-- name, institution role, institution id, avatar path and account status.
-- It exposes no e-mail, password or unrelated profile fields.
-- Prepared locally only; apply to a hosted project only after explicit review.
-- =============================================================================

create or replace function app.conversation_members()
returns table (
  user_id uuid,
  full_name text,
  role public.app_role,
  institution_id uuid,
  avatar_path text,
  account_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.is_active_user() then
    raise exception 'active membership required' using errcode = '42501';
  end if;
  return query
  select
    m.user_id,
    p.full_name,
    m.role,
    m.institution_id,
    p.avatar_path,
    coalesce(p.account_status, 'active')
  from public.institution_memberships m
  join public.profiles p on p.id = m.user_id
  where m.status = 'active'
    and m.role in ('director'::public.app_role, 'admin'::public.app_role, 'coach'::public.app_role)
    and coalesce(p.account_status, 'active') = 'active'
    and app_private.can_access_institution(m.institution_id);
end;
$$;

revoke all on function app.conversation_members() from public, anon;
grant execute on function app.conversation_members() to authenticated;

comment on function app.conversation_members() is
  'Directory of active institution members the caller may start conversations with; scoped by accessible_institution_ids().';
