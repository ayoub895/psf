-- Migration 0021 — preserve invitation expiry and Platform Owner program scope.
-- Reconstructed local source for hosted migration 20261129004440.
-- Purpose from the hosted migration ledger: preserve invitation expiry and
-- Platform Owner least-privilege program scope. The original hosted SQL body
-- is not exposed by Supabase's migration ledger; this file expresses the
-- verified end-state invariants without inventing historical statements.

begin;

update app_private.role_permissions
set permissions = array_remove(permissions, 'programs.write')
where role::text = 'platform_owner'
  and permissions @> array['programs.write'];

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'invitations'
      and column_name = 'expires_at'
  ) then
    raise exception 'invitation expiry column is missing';
  end if;
  if to_regprocedure('app.expire_invitations()') is null then
    raise exception 'application invitation expiry RPC is missing';
  end if;
  if exists (
    select 1 from app_private.role_permissions
    where role::text = 'platform_owner'
      and permissions @> array['programs.write']
  ) then
    raise exception 'Platform Owner must not receive programs.write';
  end if;
end
$$;

commit;
