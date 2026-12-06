-- =============================================================================
-- Migration 0037 - Comprehensive training-year archive and permanent deletion.
-- Depends on: 20261205120000_0036_repair_app_schema_usage.sql
--
-- This migration is additive and idempotent. It does not execute any cleanup by
-- itself; it only defines the audited RPCs and the limited append-only bypass
-- that those RPCs use inside their own transaction.
--
-- Business rules enforced here (not in the browser):
--   * Only platform_owner and director may archive or permanently delete a
--     training year. A director is restricted to their own institution.
--   * An active year cannot be archived. It must be closed first.
--   * Archiving removes every student-linked row for that year: students,
--     results, result status history, attendance, sessions, Hooper,
--     measurements, notes, rehabilitation markers, test cancellations and
--     student-linked coach-notebook entries. It also removes the audit rows
--     that contain those student payloads. Only the administrative year row
--     (label, dates, status, counts, actor, timestamp) remains.
--   * Permanent deletion removes the archived year row and any retention
--     archive row for that year. No copy of the year or its student data is
--     left in an archive table.
--   * Other years, the institution, profiles, memberships, invitations,
--     sections, BAREME versions, institutional programs and institutional
--     Storage buckets are never touched.
--
-- Storage note: the current schema has no student-file bucket. The only
-- buckets are institution-logos and training-programs, both institutional and
-- outside the year scope. No Storage object is deleted here.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Administrative archive metadata on the live year row.
-- -----------------------------------------------------------------------------
alter table public.training_years
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references public.profiles(id) on delete set null,
  add column if not exists archive_reason text not null default '',
  add column if not exists archive_counts jsonb not null default '{}'::jsonb;

comment on column public.training_years.archived_at is
  'When the comprehensive student-data cleanup archive was performed.';
comment on column public.training_years.archived_by is
  'Actor who performed the comprehensive archive.';
comment on column public.training_years.archive_reason is
  'Optional administrative reason for the archive. Contains no student data.';
comment on column public.training_years.archive_counts is
  'Administrative counts removed at archive time. Contains no student identifiers or sports values.';

-- -----------------------------------------------------------------------------
-- 2. Least-privilege year management predicate.
--    platform_owner and director only; director is institution-scoped by
--    can_access_institution(). Admin and coach always fail closed.
-- -----------------------------------------------------------------------------
create or replace function app_private.can_manage_year(p_institution_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.is_active_user()
    and app_private.can_access_institution(p_institution_id)
    and app_private.role_for_institution(p_institution_id) in (
      'platform_owner'::public.app_role,
      'director'::public.app_role
    )
$$;

comment on function app_private.can_manage_year(uuid) is
  'True only for an active platform_owner or director with access to the institution.';

-- -----------------------------------------------------------------------------
-- 3. Append-only bypass for retention cleanup only.
--    The GUC is transaction-local and is set only inside the SECURITY DEFINER
--    cleanup RPCs below. Normal UPDATE/DELETE attempts still fail closed.
-- -----------------------------------------------------------------------------
create or replace function app_private.prevent_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if TG_OP = 'DELETE'
     and current_setting('app.retention_cleanup', true) = 'on' then
    return OLD;
  end if;
  raise exception '% is append-only', TG_TABLE_NAME using errcode = '42501';
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Read-only counts used by the UI before an archive/delete decision.
--    The counts contain aggregate integers only; no student identifier or
--    sports value is returned.
-- -----------------------------------------------------------------------------
create or replace function app_private.year_cleanup_counts(p_year_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select id from public.students where training_year_id = p_year_id
  ), r as (
    select id from public.results
    where training_year_id = p_year_id or student_id in (select id from s)
  ), a as (
    select id from public.attendance
    where training_year_id = p_year_id or student_id in (select id from s)
  ), ss as (
    select id from public.sessions where training_year_id = p_year_id
  ), h as (
    select id from public.hooper
    where training_year_id = p_year_id or student_id in (select id from s)
  ), m as (
    select id from public.measurements
    where training_year_id = p_year_id or student_id in (select id from s)
  ), n as (
    select id from public.student_notes where student_id in (select id from s)
  ), rh as (
    select id from public.rehab_handled where student_id in (select id from s)
  ), tc as (
    select id from public.test_cancellations where training_year_id = p_year_id
  ), cn as (
    select id from public.coach_notebook where student_id in (select id from s)
  ), rsh as (
    select id from public.result_status_history
    where result_id in (select id from r) or student_id in (select id from s)
  )
  select jsonb_build_object(
    'students', (select count(*) from s),
    'results', (select count(*) from r),
    'resultStatusHistory', (select count(*) from rsh),
    'attendance', (select count(*) from a),
    'sessions', (select count(*) from ss),
    'hooper', (select count(*) from h),
    'measurements', (select count(*) from m),
    'notes', (select count(*) from n),
    'rehabHandled', (select count(*) from rh),
    'testCancellations', (select count(*) from tc),
    'coachNotebook', (select count(*) from cn),
    'auditEntries', (
      select count(*) from public.audit_log al
      where (al.entity_type in ('students', 'student') and al.entity_id in (select id from s))
         or (al.entity_type = 'student_notes' and al.entity_id in (select id from n))
         or (al.entity_type in ('results', 'test_result')
             and (al.entity_id in (select id from r)
                  or (al.entity_type = 'test_result' and al.entity_id = p_year_id)))
         or (al.entity_type = 'attendance' and al.entity_id in (select id from a))
         or (al.entity_type = 'sessions' and al.entity_id in (select id from ss))
         or (al.entity_type = 'hooper' and al.entity_id in (select id from h))
         or (al.entity_type = 'measurements' and al.entity_id in (select id from m))
         or (al.entity_type = 'rehab_handled' and al.entity_id in (select id from rh))
         or (al.entity_type = 'test_cancellations' and al.entity_id in (select id from tc))
         or (al.entity_type = 'coach_notebook' and al.entity_id in (select id from cn))
    )
  )
$$;

-- -----------------------------------------------------------------------------
-- 5. Comprehensive cleanup of every student-linked row for one year.
--    Must be called with app.retention_cleanup = 'on'. Returns the aggregate
--    counts actually in scope; auditEntries is corrected to the exact number
--    of audit rows removed.
-- -----------------------------------------------------------------------------
create or replace function app_private.cleanup_year_student_data(p_year_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_students uuid[];
  v_results uuid[];
  v_attendance uuid[];
  v_sessions uuid[];
  v_hooper uuid[];
  v_measurements uuid[];
  v_notes uuid[];
  v_rehab uuid[];
  v_cancellations uuid[];
  v_notebook uuid[];
  v_history uuid[];
  v_audit integer := 0;
  v_counts jsonb;
begin
  v_counts := app_private.year_cleanup_counts(p_year_id);

  select coalesce(array_agg(id), '{}') into v_students
  from public.students where training_year_id = p_year_id;

  select coalesce(array_agg(id), '{}') into v_results
  from public.results
  where training_year_id = p_year_id or student_id = any(v_students);

  select coalesce(array_agg(id), '{}') into v_attendance
  from public.attendance
  where training_year_id = p_year_id or student_id = any(v_students);

  select coalesce(array_agg(id), '{}') into v_sessions
  from public.sessions where training_year_id = p_year_id;

  select coalesce(array_agg(id), '{}') into v_hooper
  from public.hooper
  where training_year_id = p_year_id or student_id = any(v_students);

  select coalesce(array_agg(id), '{}') into v_measurements
  from public.measurements
  where training_year_id = p_year_id or student_id = any(v_students);

  select coalesce(array_agg(id), '{}') into v_notes
  from public.student_notes where student_id = any(v_students);

  select coalesce(array_agg(id), '{}') into v_rehab
  from public.rehab_handled where student_id = any(v_students);

  select coalesce(array_agg(id), '{}') into v_cancellations
  from public.test_cancellations where training_year_id = p_year_id;

  select coalesce(array_agg(id), '{}') into v_notebook
  from public.coach_notebook where student_id = any(v_students);

  select coalesce(array_agg(id), '{}') into v_history
  from public.result_status_history
  where result_id = any(v_results) or student_id = any(v_students);

  -- FK-safe order: every child row is removed before its parent student.
  delete from public.coach_notebook where id = any(v_notebook);
  delete from public.student_notes where id = any(v_notes);
  delete from public.rehab_handled where id = any(v_rehab);
  delete from public.result_status_history where id = any(v_history);
  delete from public.results where id = any(v_results);
  delete from public.attendance where id = any(v_attendance);
  delete from public.sessions where id = any(v_sessions);
  delete from public.hooper where id = any(v_hooper);
  delete from public.measurements where id = any(v_measurements);
  delete from public.test_cancellations where id = any(v_cancellations);
  delete from public.students where id = any(v_students);

  -- The deletes above fire trg_write_audit. Remove every audit payload that
  -- still identifies a student, a result, a health record or a session.
  delete from public.audit_log al
  where (al.entity_type in ('students', 'student') and al.entity_id = any(v_students))
     or (al.entity_type = 'student_notes' and al.entity_id = any(v_notes))
     or (al.entity_type in ('results', 'test_result')
         and (al.entity_id = any(v_results)
              or (al.entity_type = 'test_result' and al.entity_id = p_year_id)))
     or (al.entity_type = 'attendance' and al.entity_id = any(v_attendance))
     or (al.entity_type = 'sessions' and al.entity_id = any(v_sessions))
     or (al.entity_type = 'hooper' and al.entity_id = any(v_hooper))
     or (al.entity_type = 'measurements' and al.entity_id = any(v_measurements))
     or (al.entity_type = 'rehab_handled' and al.entity_id = any(v_rehab))
     or (al.entity_type = 'test_cancellations' and al.entity_id = any(v_cancellations))
     or (al.entity_type = 'coach_notebook' and al.entity_id = any(v_notebook));
  get diagnostics v_audit = row_count;

  v_counts := jsonb_set(v_counts, '{auditEntries}', to_jsonb(v_audit), true);
  return v_counts;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Public read-only count RPC. Permission is checked before any count.
-- -----------------------------------------------------------------------------
create or replace function app.year_cleanup_counts(p_year_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_year public.training_years;
begin
  select * into v_year from public.training_years where id = p_year_id;
  if not found or not app_private.can_manage_year(v_year.institution_id) then
    raise exception 'year not found or out of scope' using errcode = '42501';
  end if;
  return app_private.year_cleanup_counts(p_year_id);
end;
$$;

comment on function app.year_cleanup_counts(uuid) is
  'Aggregate cleanup counts for an authorised platform_owner or director. No student data is returned.';

-- -----------------------------------------------------------------------------
-- 7. Archive: close first, remove every student-linked row, keep only the
--    administrative year row with counts. Idempotent.
-- -----------------------------------------------------------------------------
create or replace function app.archive_training_year(p_year_id uuid, p_reason text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_year public.training_years;
  v_was_archived boolean;
  v_existing_counts jsonb;
  v_removed jsonb;
  v_counts jsonb;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into v_year from public.training_years where id = p_year_id;
  if not found or not app_private.can_manage_year(v_year.institution_id) then
    raise exception 'year not found or out of scope' using errcode = '42501';
  end if;
  if v_year.status = 'active' then
    raise exception 'an active year cannot be archived; close it first' using errcode = '23514';
  end if;

  v_was_archived := v_year.archived;
  v_existing_counts := v_year.archive_counts;

  perform set_config('app.retention_cleanup', 'on', true);
  v_removed := app_private.cleanup_year_student_data(p_year_id);
  perform set_config('app.retention_cleanup', 'off', true);

  if v_was_archived and v_existing_counts <> '{}'::jsonb then
    v_counts := v_existing_counts;
  else
    v_counts := v_removed;
  end if;

  update public.training_years
  set archived = true,
      status = 'archived'::public.year_status,
      archived_at = coalesce(archived_at, now()),
      archived_by = coalesce(archived_by, auth.uid()),
      archive_reason = case when v_reason = '' then archive_reason else v_reason end,
      archive_counts = v_counts,
      updated_at = now()
  where id = p_year_id;

  insert into public.audit_log (
    institution_id, actor_id, actor_name, actor_context_missing,
    action, entity_type, entity_id, new_value
  ) values (
    v_year.institution_id,
    app_private.audit_actor_id(),
    app_private.audit_actor_name(),
    app_private.audit_context_missing(),
    'archive',
    'training_year',
    p_year_id,
    jsonb_build_object(
      'label', v_year.label,
      'counts', v_counts,
      'reason', v_reason,
      'student_data_removed', true
    )
  );

  return jsonb_build_object(
    'ok', true,
    'year_id', p_year_id,
    'label', v_year.label,
    'counts', v_counts,
    'removed_now', v_removed,
    'already_archived', v_was_archived
  );
end;
$$;

comment on function app.archive_training_year(uuid, text) is
  'Archives a closed year after removing every student-linked row. platform_owner/director only.';

-- -----------------------------------------------------------------------------
-- 8. Permanent deletion: remove the archived year row and any retention
--    archive row. No archive copy survives. platform_owner/director only.
-- -----------------------------------------------------------------------------
drop function if exists app.permanently_delete_year(uuid, text);

create or replace function app.permanently_delete_year(
  p_year_id uuid,
  p_confirmation text,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_year public.training_years;
  v_removed jsonb;
  v_counts jsonb;
  v_archive_rows integer := 0;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if p_confirmation is distinct from 'PERMANENT_DELETE' then
    raise exception 'permanent year deletion requires exact confirmation' using errcode = '42501';
  end if;

  select * into v_year from public.training_years where id = p_year_id;
  if not found or not app_private.can_manage_year(v_year.institution_id) then
    raise exception 'year not found or out of scope' using errcode = '42501';
  end if;
  if not v_year.archived or not v_year.deletion_pending then
    raise exception 'year must be archived with a pending deletion request' using errcode = '23514';
  end if;

  v_counts := case
    when v_year.archive_counts <> '{}'::jsonb then v_year.archive_counts
    else app_private.year_cleanup_counts(p_year_id)
  end;

  perform set_config('app.retention_cleanup', 'on', true);
  v_removed := app_private.cleanup_year_student_data(p_year_id);
  delete from public.year_deletion_archive where original_year_id = p_year_id;
  get diagnostics v_archive_rows = row_count;
  perform set_config('app.retention_cleanup', 'off', true);

  delete from public.training_years where id = p_year_id;

  insert into public.audit_log (
    institution_id, actor_id, actor_name, actor_context_missing,
    action, entity_type, entity_id, new_value
  ) values (
    v_year.institution_id,
    app_private.audit_actor_id(),
    app_private.audit_actor_name(),
    app_private.audit_context_missing(),
    'permanent_delete',
    'training_year',
    p_year_id,
    jsonb_build_object(
      'label', v_year.label,
      'counts', v_counts,
      'removed_now', v_removed,
      'reason', v_reason,
      'archive_rows_removed', v_archive_rows,
      'archive_copy_retained', false
    )
  );

  return jsonb_build_object(
    'ok', true,
    'year_id', p_year_id,
    'label', v_year.label,
    'counts', v_counts,
    'removed_now', v_removed,
    'archive_rows_removed', v_archive_rows
  );
end;
$$;

comment on function app.permanently_delete_year(uuid, text, text) is
  'Permanently deletes an archived year with a pending deletion request and removes any retention archive copy. platform_owner/director only.';

-- -----------------------------------------------------------------------------
-- 9. Deletion request: only after archive, only platform_owner/director.
-- -----------------------------------------------------------------------------
create or replace function app.request_year_deletion(p_year_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_year public.training_years;
begin
  select * into v_year from public.training_years where id = p_year_id;
  if not found or not app_private.can_manage_year(v_year.institution_id) then
    raise exception 'year not found or out of scope' using errcode = '42501';
  end if;
  if v_year.status = 'active' then
    raise exception 'an active year cannot be requested for deletion' using errcode = '23514';
  end if;
  if not v_year.archived then
    raise exception 'year must be archived before a deletion request' using errcode = '23514';
  end if;
  update public.training_years
  set deletion_pending = true,
      deletion_requested_by = auth.uid(),
      deletion_requested_at = now()
  where id = p_year_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 10. Execution privileges. Private helpers stay private.
-- -----------------------------------------------------------------------------
revoke all on function app_private.can_manage_year(uuid) from public;
revoke all on function app_private.can_manage_year(uuid) from anon;
revoke all on function app_private.can_manage_year(uuid) from authenticated;
revoke all on function app_private.year_cleanup_counts(uuid) from public;
revoke all on function app_private.year_cleanup_counts(uuid) from anon;
revoke all on function app_private.year_cleanup_counts(uuid) from authenticated;
revoke all on function app_private.cleanup_year_student_data(uuid) from public;
revoke all on function app_private.cleanup_year_student_data(uuid) from anon;
revoke all on function app_private.cleanup_year_student_data(uuid) from authenticated;

revoke all on function app.year_cleanup_counts(uuid) from public;
revoke all on function app.year_cleanup_counts(uuid) from anon;
grant execute on function app.year_cleanup_counts(uuid) to authenticated;

revoke all on function app.archive_training_year(uuid, text) from public;
revoke all on function app.archive_training_year(uuid, text) from anon;
grant execute on function app.archive_training_year(uuid, text) to authenticated;

revoke all on function app.permanently_delete_year(uuid, text, text) from public;
revoke all on function app.permanently_delete_year(uuid, text, text) from anon;
grant execute on function app.permanently_delete_year(uuid, text, text) to authenticated;

revoke all on function app.request_year_deletion(uuid) from public;
revoke all on function app.request_year_deletion(uuid) from anon;
grant execute on function app.request_year_deletion(uuid) to authenticated;
