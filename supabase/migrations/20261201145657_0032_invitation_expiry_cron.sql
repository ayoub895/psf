-- Migration 0032 - secure hourly invitation expiry scheduling.
--
-- Redemption-time expiry remains authoritative. This job only performs the
-- housekeeping transition (sent -> expired) and appends one lifecycle event.
-- The normal app.expire_invitations() RPC is intentionally not called here:
-- it requires a signed-in Platform Owner (auth.uid()), which pg_cron does not
-- have. Instead, a narrowly executable SECURITY DEFINER helper is created.
--
-- Safety: the helper is owned by postgres and EXECUTE is revoked from every
-- API/client role. The cron job is registered only when pg_cron is already
-- installed; this migration never enables an extension or changes app data
-- other than expiring invitations whose seven-day deadline has passed.

create or replace function app_private.expire_invitations_scheduled()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
begin
  with expired as (
    update public.invitations
       set status = 'expired'
     where status = 'sent'
       and expires_at <= now()
    returning id, expires_at
  )
  insert into public.invitation_events (invitation_id, event_type, detail)
  select expired.id, 'expired', jsonb_build_object('expires_at', expired.expires_at)
    from expired;

  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

alter function app_private.expire_invitations_scheduled() owner to postgres;
revoke all on function app_private.expire_invitations_scheduled()
  from public, anon, authenticated, service_role;
grant execute on function app_private.expire_invitations_scheduled() to postgres;

comment on function app_private.expire_invitations_scheduled() is
  'Internal pg_cron-only invitation expiry sweep. Client roles cannot execute this function.';

do $schedule$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (
      select 1 from cron.job
       where jobname = 'performance-sportive-expire-invitations'
    ) then
      perform cron.unschedule('performance-sportive-expire-invitations');
    end if;

    perform cron.schedule(
      'performance-sportive-expire-invitations',
      '0 * * * *',
      'select app_private.expire_invitations_scheduled();'
    );
  end if;
end;
$schedule$;
