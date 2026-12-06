-- Migration 0033: remove the duplicate legacy invitation-expiry cron job.
-- Keeps the canonical 0032 job `performance-sportive-expire-invitations`.
-- No application rows, invitations, accounts, or audit history are modified.

begin;

do $$
declare
  v_job record;
begin
  if to_regclass('cron.job') is null then
    raise exception 'pg_cron job catalog is unavailable; refusing to record an unverified cleanup';
  end if;

  for v_job in
    select jobid
    from cron.job
    where jobname = 'performance-sportive-invitation-expiry'
  loop
    perform cron.unschedule(v_job.jobid);
  end loop;

  if not exists (
    select 1
    from cron.job
    where jobname = 'performance-sportive-expire-invitations'
      and active
  ) then
    raise exception 'canonical invitation expiry cron job is missing or inactive';
  end if;

  if exists (
    select 1
    from cron.job
    where active
      and command = 'select app_private.expire_invitations_scheduled();'
      and jobname <> 'performance-sportive-expire-invitations'
  ) then
    raise exception 'another active invitation expiry cron job remains; refusing duplicate schedule';
  end if;
end
$$;

commit;
