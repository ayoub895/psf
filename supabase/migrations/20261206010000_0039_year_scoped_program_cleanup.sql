-- Migration 0039 — bind program documents to their training year and clean them
-- with that year. Institution-wide documents with training_year_id IS NULL are
-- intentionally preserved. Physical files are removed through the Storage API
-- before the audited archive RPC is called by the application.

alter table public.programs
  add column if not exists training_year_id uuid
  references public.training_years(id) on delete restrict;

create index if not exists programs_training_year_idx
  on public.programs (training_year_id, uploaded_at desc)
  where training_year_id is not null;

alter table public.program_deletion_archive
  add column if not exists training_year_id uuid;

-- The existing permanent-program RPC stores the complete source row in
-- original_row. This trigger also copies its year relationship into a stable
-- indexed column so year cleanup can remove previously archived metadata.
create or replace function app_private.capture_program_archive_year()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.training_year_id is null then
    new.training_year_id := nullif(new.original_row ->> 'training_year_id', '')::uuid;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_capture_program_archive_year on public.program_deletion_archive;
create trigger trg_capture_program_archive_year
before insert on public.program_deletion_archive
for each row execute function app_private.capture_program_archive_year();

-- A year archive is the only path allowed to hard-delete year-bound programs;
-- the existing retention guard still protects all ordinary program deletion.
create or replace function app_private.require_retention_archive()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'training_years'
     and (not old.archived or not old.deletion_pending) then
    raise exception 'training year must be archived and requested for deletion before removal' using errcode = '23514';
  end if;
  if tg_table_name = 'programs'
     and not old.archived
     and not (
       current_setting('app.retention_cleanup', true) = 'on'
       and old.training_year_id is not null
     ) then
    raise exception 'program must be archived before permanent removal' using errcode = '23514';
  end if;
  return old;
end;
$$;

-- Called when a year is archived and again defensively before permanent year
-- deletion. The retention GUC allows only this SECURITY DEFINER cleanup path to
-- remove append-only archive/audit copies; no student or institution rows are
-- inferred or reassigned.
create or replace function app_private.cleanup_year_program_records(p_year_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_program_ids uuid[];
  v_archive_ids uuid[];
  v_archive_program_ids uuid[];
  v_program_count integer := 0;
  v_archive_count integer := 0;
  v_audit_count integer := 0;
begin
  select coalesce(array_agg(id), '{}') into v_program_ids
  from public.programs where training_year_id = p_year_id;

  select coalesce(array_agg(id), '{}') into v_archive_ids
  from public.program_deletion_archive where training_year_id = p_year_id;

  select coalesce(array_agg(original_program_id), '{}') into v_archive_program_ids
  from public.program_deletion_archive where training_year_id = p_year_id;

  perform set_config('app.retention_cleanup', 'on', true);

  delete from public.programs where id = any(v_program_ids);
  get diagnostics v_program_count = row_count;

  delete from public.program_deletion_archive where id = any(v_archive_ids);
  get diagnostics v_archive_count = row_count;

  delete from public.audit_log
  where entity_type in ('training_program', 'program', 'programs', 'program_deletion_archive')
    and entity_id = any(v_program_ids || v_archive_program_ids || v_archive_ids);
  get diagnostics v_audit_count = row_count;

  perform set_config('app.retention_cleanup', 'off', true);

  return jsonb_build_object(
    'programs', v_program_count,
    'programArchives', v_archive_count,
    'programAuditEntries', v_audit_count
  );
end;
$$;

revoke all on function app_private.cleanup_year_program_records(uuid) from public;
revoke all on function app_private.cleanup_year_program_records(uuid) from anon;
revoke all on function app_private.cleanup_year_program_records(uuid) from authenticated;
revoke all on function app_private.capture_program_archive_year() from public;
revoke all on function app_private.capture_program_archive_year() from anon;
revoke all on function app_private.capture_program_archive_year() from authenticated;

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
  ), p as (
    select id from public.programs where training_year_id = p_year_id
  ), pa as (
    select id, original_program_id from public.program_deletion_archive where training_year_id = p_year_id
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
    'programs', (select count(*) from p),
    'programArchives', (select count(*) from pa),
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
         or (al.entity_type in ('training_program', 'program', 'programs')
             and (al.entity_id in (select id from p)
                  or al.entity_id in (select original_program_id from pa)))
         or (al.entity_type = 'program_deletion_archive'
             and al.entity_id in (select id from pa))
    )
  )
$$;

-- Storage paths are returned only to an authorised Platform Owner or Director.
-- The application removes these objects via Supabase Storage before calling
-- archive_training_year/permanently_delete_year.
create or replace function app.year_program_storage_paths(p_year_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_year public.training_years;
  v_paths text[];
begin
  select * into v_year from public.training_years where id = p_year_id;
  if not found or not app_private.can_manage_year(v_year.institution_id) then
    raise exception 'year not found or out of scope' using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct storage_path), '{}') into v_paths
  from (
    select p.storage_path from public.programs p
    where p.training_year_id = p_year_id and p.storage_path is not null
    union all
    select pa.storage_path from public.program_deletion_archive pa
    where pa.training_year_id = p_year_id and pa.storage_path is not null
  ) paths;
  return v_paths;
end;
$$;

revoke all on function app.year_program_storage_paths(uuid) from public;
revoke all on function app.year_program_storage_paths(uuid) from anon;
grant execute on function app.year_program_storage_paths(uuid) to authenticated;

-- The trigger removes year-linked metadata and its audit/archive copies. It is
-- intentionally separate from the file-byte removal performed by Storage API.
create or replace function app_private.cleanup_year_programs_after_archive()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.archived then
    perform app_private.cleanup_year_program_records(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_cleanup_year_programs_after_archive on public.training_years;
create trigger trg_cleanup_year_programs_after_archive
after update of archived on public.training_years
for each row execute function app_private.cleanup_year_programs_after_archive();

create or replace function app_private.cleanup_year_programs_before_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.archived and old.deletion_pending then
    perform app_private.cleanup_year_program_records(old.id);
  end if;
  return old;
end;
$$;

drop trigger if exists trg_cleanup_year_programs_before_delete on public.training_years;
create trigger trg_cleanup_year_programs_before_delete
before delete on public.training_years
for each row execute function app_private.cleanup_year_programs_before_delete();

revoke all on function app_private.cleanup_year_programs_after_archive() from public;
revoke all on function app_private.cleanup_year_programs_after_archive() from anon;
revoke all on function app_private.cleanup_year_programs_after_archive() from authenticated;
revoke all on function app_private.cleanup_year_programs_before_delete() from public;
revoke all on function app_private.cleanup_year_programs_before_delete() from anon;
revoke all on function app_private.cleanup_year_programs_before_delete() from authenticated;

-- Permit Storage DELETE only for files whose year is being managed by this
-- Platform Owner/Director. General institutional documents remain protected.
drop policy if exists program_year_cleanup_delete on storage.objects;
create policy program_year_cleanup_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'training-programs'
  and (
    exists (
      select 1 from public.programs p
      where p.storage_path = name
        and p.training_year_id is not null
        and app_private.can_manage_year(p.institution_id)
    )
    or exists (
      select 1 from public.program_deletion_archive pa
      where pa.storage_path = name
        and pa.training_year_id is not null
        and app_private.can_manage_year(pa.institution_id)
    )
  )
);

comment on column public.programs.training_year_id is
  'Optional training-year scope. NULL means institution-wide and is preserved when a year is archived.';
comment on function app.year_program_storage_paths(uuid) is
  'Returns private Storage object paths for one year to an authorised Platform Owner/Director only.';
