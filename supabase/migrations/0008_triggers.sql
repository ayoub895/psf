-- =============================================================================
-- Migration 0008 — Triggers: timestamps, validation, lineage, append-only guards
-- and audit capture. Depends on: 0007_authorization_functions.sql
-- =============================================================================

create or replace function app_private.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  NEW.updated_at := now();
  return NEW;
end;
$$;

-- -----------------------------------------------------------------------------
-- Timestamp maintenance
-- -----------------------------------------------------------------------------
drop trigger if exists trg_set_updated_at on public.institutions;
create trigger trg_set_updated_at before update on public.institutions
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.profiles;
create trigger trg_set_updated_at before update on public.profiles
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.institution_memberships;
create trigger trg_set_updated_at before update on public.institution_memberships
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.sections;
create trigger trg_set_updated_at before update on public.sections
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.training_years;
create trigger trg_set_updated_at before update on public.training_years
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.test_definitions;
create trigger trg_set_updated_at before update on public.test_definitions
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.students;
create trigger trg_set_updated_at before update on public.students
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.results;
create trigger trg_set_updated_at before update on public.results
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.attendance;
create trigger trg_set_updated_at before update on public.attendance
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.conversations;
create trigger trg_set_updated_at before update on public.conversations
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.programs;
create trigger trg_set_updated_at before update on public.programs
  for each row execute function app_private.set_updated_at();
drop trigger if exists trg_set_updated_at on public.coach_notebook;
create trigger trg_set_updated_at before update on public.coach_notebook
  for each row execute function app_private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Cross-institution lineage guard. Prevents a row from referencing a student,
-- section, year or conversation belonging to another institution.
-- -----------------------------------------------------------------------------
create or replace function app_private.assert_institution_lineage()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := to_jsonb(NEW);
  v_owner uuid;
  v_key text;
begin
  if v_row ? 'student_id' and v_row->>'student_id' is not null then
    select s.institution_id into v_owner from public.students s
      where s.id = (v_row->>'student_id')::uuid;
    if v_owner is null or v_owner <> NEW.institution_id then
      raise exception 'student does not belong to the target institution' using errcode = '23514';
    end if;
  end if;

  if v_row ? 'section_id' and v_row->>'section_id' is not null then
    select s.institution_id into v_owner from public.sections s
      where s.id = (v_row->>'section_id')::uuid;
    if v_owner is null or v_owner <> NEW.institution_id then
      raise exception 'section does not belong to the target institution' using errcode = '23514';
    end if;
  end if;

  if v_row ? 'training_year_id' and v_row->>'training_year_id' is not null then
    -- New records may reference only a live, non-archived, non-deletion-pending
    -- year. Updates to historical records may reference a year that has since
    -- been permanently deleted, whose UUID survives in year_deletion_archive.
    select y.institution_id into v_owner from public.training_years y
      where y.id = (v_row->>'training_year_id')::uuid
        and (TG_OP <> 'INSERT' or (not y.archived and not y.deletion_pending));
    if v_owner is null and TG_OP <> 'INSERT' then
      select a.institution_id into v_owner from public.year_deletion_archive a
        where a.original_year_id = (v_row->>'training_year_id')::uuid;
    end if;
    if v_owner is null or v_owner <> NEW.institution_id then
      raise exception 'training year does not belong to the target institution' using errcode = '23514';
    end if;
  end if;

  if v_row ? 'conversation_id' and v_row->>'conversation_id' is not null then
    select c.institution_id into v_owner from public.conversations c
      where c.id = (v_row->>'conversation_id')::uuid;
    if v_owner is null or v_owner <> NEW.institution_id then
      raise exception 'conversation does not belong to the target institution' using errcode = '23514';
    end if;
  end if;

  if v_row ? 'barme_id' and v_row->>'barme_id' is not null and v_row->>'barme_system' = 'sur20' then
    select b.institution_id into v_owner from public.sur20_barmes b
      where b.id = (v_row->>'barme_id')::uuid;
    if v_owner is null or v_owner <> NEW.institution_id then
      raise exception 'BAREME version does not belong to the target institution' using errcode = '23514';
    end if;
  end if;

  return NEW;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'students', 'student_notes', 'results', 'attendance', 'sessions',
    'hooper', 'measurements', 'rehab_handled', 'test_cancellations',
    'conversation_participants', 'messages', 'coach_notebook'
  ]
  loop
    execute format('drop trigger if exists trg_assert_institution_lineage on public.%I', t);
    execute format(
      'create trigger trg_assert_institution_lineage before insert or update on public.%I '
      || 'for each row execute function app_private.assert_institution_lineage()', t
    );
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Specific validation triggers
-- -----------------------------------------------------------------------------
create or replace function app_private.validate_student_birth_date()
returns trigger language plpgsql set search_path = '' as $$
begin
  if NEW.birth_date is not null and NEW.birth_date > current_date then
    raise exception 'birth date cannot be in the future' using errcode = '23514';
  end if;
  return NEW;
end;
$$;
drop trigger if exists trg_students_validate_birth_date on public.students;
create trigger trg_students_validate_birth_date before insert or update on public.students
  for each row execute function app_private.validate_student_birth_date();

create or replace function app_private.validate_supervisor_access_role()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_role public.app_role;
begin
  select p.platform_role into v_role from public.profiles p where p.id = NEW.user_id;
  if v_role is distinct from 'supervisor'::public.app_role then
    raise exception 'explicit institution access is only valid for supervisors' using errcode = '23514';
  end if;
  return NEW;
end;
$$;
drop trigger if exists trg_supervisor_access_role on public.supervisor_institution_access;
create trigger trg_supervisor_access_role before insert or update on public.supervisor_institution_access
  for each row execute function app_private.validate_supervisor_access_role();

create or replace function app_private.validate_membership_transition()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_approver_role public.app_role;
begin
  if NEW.status = 'active' then
    if NEW.email_verified_at is null then
      raise exception 'membership cannot be activated without verified email identity' using errcode = '23514';
    end if;
    select p.platform_role into v_approver_role from public.profiles p where p.id = NEW.approved_by;
    if v_approver_role is distinct from 'supervisor'::public.app_role then
      raise exception 'only a supervisor may approve a membership' using errcode = '42501';
    end if;
  end if;
  if NEW.status = 'rejected' then
    select p.platform_role into v_approver_role from public.profiles p where p.id = NEW.rejected_by;
    if v_approver_role is distinct from 'supervisor'::public.app_role then
      raise exception 'only a supervisor may reject a membership' using errcode = '42501';
    end if;
  end if;
  return NEW;
end;
$$;
drop trigger if exists trg_membership_transition on public.institution_memberships;
create trigger trg_membership_transition before insert or update on public.institution_memberships
  for each row execute function app_private.validate_membership_transition();

create or replace function app_private.protect_active_barme()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (OLD.active or OLD.archived) and OLD.levels is distinct from NEW.levels then
    raise exception 'active or archived BAREME levels are immutable; create a new version' using errcode = '23514';
  end if;
  return NEW;
end;
$$;
drop trigger if exists trg_protect_active_barme on public.sur20_barmes;
create trigger trg_protect_active_barme before update on public.sur20_barmes
  for each row execute function app_private.protect_active_barme();

create or replace function app_private.require_retention_archive()
returns trigger language plpgsql set search_path = '' as $$
begin
  if TG_TABLE_NAME = 'training_years'
     and (not OLD.archived or not OLD.deletion_pending) then
    raise exception 'training year must be archived and requested for deletion before removal' using errcode = '23514';
  end if;
  if TG_TABLE_NAME = 'programs' and not OLD.archived then
    raise exception 'program must be archived before permanent removal' using errcode = '23514';
  end if;
  return OLD;
end;
$$;
drop trigger if exists trg_require_retention_archive on public.training_years;
create trigger trg_require_retention_archive before delete on public.training_years
  for each row execute function app_private.require_retention_archive();
drop trigger if exists trg_require_retention_archive on public.programs;
create trigger trg_require_retention_archive before delete on public.programs
  for each row execute function app_private.require_retention_archive();

-- -----------------------------------------------------------------------------
-- Append-only guards. No client role can update or delete these records.
-- -----------------------------------------------------------------------------
create or replace function app_private.prevent_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception '% is append-only', TG_TABLE_NAME using errcode = '42501';
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'audit_log', 'result_status_history', 'invitation_events',
    'barme_cleanup_log', 'year_deletion_archive', 'program_deletion_archive'
  ]
  loop
    execute format('drop trigger if exists trg_append_only on public.%I', t);
    execute format(
      'create trigger trg_append_only before update or delete on public.%I '
      || 'for each row execute function app_private.prevent_mutation()', t
    );
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Audit payload redaction. Message bodies and invitation hashes are never
-- copied into audit rows. The private coach notebook is excluded from audit
-- entirely below, so its text and metadata never leave owner-only storage.
-- -----------------------------------------------------------------------------
create or replace function app_private.audit_payload(p_table text, p_data jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
begin
  if p_data is null then return null; end if;
  case p_table
    when 'messages' then return p_data - 'body';
    when 'invitations' then return p_data - 'token_hash';
    else return p_data;
  end case;
end;
$$;

-- -----------------------------------------------------------------------------
-- Audit capture. SECURITY DEFINER so the insert is not blocked by RLS.
-- -----------------------------------------------------------------------------
create or replace function app_private.write_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_action text;
  v_institution uuid;
  v_entity_id uuid;
begin
  if TG_OP = 'DELETE' then
    v_old := app_private.audit_payload(TG_TABLE_NAME, to_jsonb(OLD));
    v_new := null;
    v_action := 'delete';
  elsif TG_OP = 'UPDATE' then
    v_old := app_private.audit_payload(TG_TABLE_NAME, to_jsonb(OLD));
    v_new := app_private.audit_payload(TG_TABLE_NAME, to_jsonb(NEW));
    v_action := 'update';
  else
    v_old := null;
    v_new := app_private.audit_payload(TG_TABLE_NAME, to_jsonb(NEW));
    v_action := 'insert';
  end if;

  v_institution := coalesce(
    nullif(v_new->>'institution_id', '')::uuid,
    nullif(v_old->>'institution_id', '')::uuid
  );
  v_entity_id := coalesce(
    nullif(v_new->>'id', '')::uuid,
    nullif(v_old->>'id', '')::uuid
  );

  insert into public.audit_log (
    institution_id, actor_id, actor_name, actor_context_missing,
    action, entity_type, entity_id, old_value, new_value, occurred_at
  ) values (
    v_institution,
    app_private.audit_actor_id(),
    app_private.audit_actor_name(),
    app_private.audit_context_missing(),
    v_action,
    TG_TABLE_NAME,
    v_entity_id,
    v_old,
    v_new,
    now()
  );

  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'institutions', 'profiles', 'institution_memberships', 'supervisor_institution_access',
    'invitations', 'sections', 'training_years', 'test_definitions', 'sur20_barmes',
    'students', 'student_notes', 'test_cancellations', 'results', 'attendance',
    'sessions', 'rehab_handled', 'hooper', 'measurements', 'conversations',
    'conversation_participants', 'messages', 'programs'
    -- coach_notebook is intentionally omitted: private notebook writes produce
    -- no audit row, preserving owner-only privacy as in the domain layer.
  ]
  loop
    execute format('drop trigger if exists trg_write_audit on public.%I', t);
    execute format(
      'create trigger trg_write_audit after insert or update or delete on public.%I '
      || 'for each row execute function app_private.write_audit()', t
    );
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Result status history. Appended only when the status actually changes.
-- -----------------------------------------------------------------------------
create or replace function app_private.record_result_status_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if TG_OP = 'INSERT' or OLD.status is distinct from NEW.status then
    insert into public.result_status_history (
      institution_id, result_id, student_id, test_key,
      previous_status, new_status, reason,
      actor_id, actor_name, actor_context_missing, occurred_at
    ) values (
      NEW.institution_id, NEW.id, NEW.student_id, NEW.test_key,
      case when TG_OP = 'INSERT' then null else OLD.status end,
      NEW.status,
      nullif(current_setting('app.status_reason', true), ''),
      app_private.audit_actor_id(),
      app_private.audit_actor_name(),
      app_private.audit_context_missing(),
      now()
    );
  end if;
  return NEW;
end;
$$;
drop trigger if exists trg_result_status_history on public.results;
create trigger trg_result_status_history after insert or update on public.results
  for each row execute function app_private.record_result_status_change();
