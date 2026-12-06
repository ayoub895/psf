-- =============================================================================
-- Migration 0009 — Row Level Security. All protected tables are enabled.
-- Depends on: 0008_triggers.sql
--
-- Policies are split by operation. There are no broad FOR ALL grants. Writes
-- that require atomic multi-table work (invitations, approvals, permanent
-- deletion, exports) are deliberately NOT granted here; they go through audited
-- SECURITY DEFINER RPCs in 0010.
-- =============================================================================

create or replace function app_private.is_conversation_participant(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id and cp.user_id = auth.uid()
  )
$$;

-- -----------------------------------------------------------------------------
-- Compatibility: institution_logo_history is referenced by RLS/grants/docs but
-- was missing from the historical migration sequence. Additive, non-destructive.
-- -----------------------------------------------------------------------------
create table if not exists public.institution_logo_history (
  id              uuid primary key default gen_random_uuid(),
  institution_id  uuid not null references public.institutions(id) on delete cascade,
  storage_path    text not null check (length(btrim(storage_path)) > 0),
  replaced_at     timestamptz,
  created_at      timestamptz not null default now(),
  created_by      uuid references public.profiles(id) on delete set null
);
create index if not exists institution_logo_history_institution_idx
  on public.institution_logo_history (institution_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Enable RLS. FORCE is intentionally NOT used: SECURITY DEFINER helpers are
-- owned by the migrating role and would otherwise be unable to read control
-- tables, causing recursive policy evaluation.
-- -----------------------------------------------------------------------------
alter table public.institutions enable row level security;
alter table public.institution_logo_history enable row level security;
alter table public.profiles enable row level security;
alter table public.institution_memberships enable row level security;
alter table public.supervisor_institution_access enable row level security;
alter table public.invitations enable row level security;
alter table public.invitation_events enable row level security;
alter table public.sections enable row level security;
alter table public.training_years enable row level security;
alter table public.test_definitions enable row level security;
alter table public.sur20_barmes enable row level security;
alter table public.legacy_barmes enable row level security;
alter table public.students enable row level security;
alter table public.student_notes enable row level security;
alter table public.test_cancellations enable row level security;
alter table public.results enable row level security;
alter table public.result_status_history enable row level security;
alter table public.attendance enable row level security;
alter table public.sessions enable row level security;
alter table public.rehab_handled enable row level security;
alter table public.hooper enable row level security;
alter table public.measurements enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.messages enable row level security;
alter table public.message_reads enable row level security;
alter table public.programs enable row level security;
alter table public.coach_notebook enable row level security;
alter table public.audit_log enable row level security;
alter table public.year_deletion_archive enable row level security;
alter table public.program_deletion_archive enable row level security;
alter table public.barme_cleanup_log enable row level security;

-- -----------------------------------------------------------------------------
-- Platform identity
-- -----------------------------------------------------------------------------
drop policy if exists institutions_select on public.institutions;
create policy institutions_select on public.institutions for select to authenticated
using (
  app_private.is_active_user()
  and (app_private.current_role() = 'supervisor' or app_private.can_access_institution(id))
);

drop policy if exists institutions_insert on public.institutions;
create policy institutions_insert on public.institutions for insert to authenticated
with check (app_private.has_permission('platform.institutions.write'));

drop policy if exists institutions_update on public.institutions;
create policy institutions_update on public.institutions for update to authenticated
using (app_private.has_permission('platform.institutions.write'))
with check (app_private.has_permission('platform.institutions.write'));

drop policy if exists logo_history_select on public.institution_logo_history;
create policy logo_history_select on public.institution_logo_history for select to authenticated
using (app_private.can_access_institution(institution_id));

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
using (
  id = auth.uid()
  or (
    app_private.is_active_user()
    and (
      app_private.current_role() = 'supervisor'
      or exists (
        select 1 from public.institution_memberships m
        where m.user_id = public.profiles.id
          and m.status = 'active'
          and app_private.can_access_institution(m.institution_id)
      )
    )
  )
);
-- Profile writes are intentionally RPC-only so that role and membership
-- fields cannot be forged by a direct UPDATE.

drop policy if exists memberships_select on public.institution_memberships;
create policy memberships_select on public.institution_memberships for select to authenticated
using (
  user_id = auth.uid()
  or (app_private.is_active_user() and app_private.current_role() = 'supervisor')
  or (app_private.is_active_user() and app_private.can_access_institution(institution_id)
      and app_private.has_permission('users.write', institution_id))
);

drop policy if exists supervisor_access_select on public.supervisor_institution_access;
create policy supervisor_access_select on public.supervisor_institution_access for select to authenticated
using (
  (user_id = auth.uid() and app_private.current_role() = 'supervisor')
  or (app_private.is_active_user() and app_private.can_access_institution(institution_id)
      and app_private.has_permission('users.write', institution_id))
);

drop policy if exists invitations_select on public.invitations;
create policy invitations_select on public.invitations for select to authenticated
using (
  app_private.is_active_user()
  and (
    app_private.current_role() = 'supervisor'
    or invited_by = auth.uid()
    or (app_private.can_access_institution(institution_id)
        and app_private.has_permission('invitations.write', institution_id))
  )
);

drop policy if exists invitation_events_select on public.invitation_events;
create policy invitation_events_select on public.invitation_events for select to authenticated
using (
  exists (
    select 1 from public.invitations i
    where i.id = public.invitation_events.invitation_id
      and (
        app_private.current_role() = 'supervisor'
        or i.invited_by = auth.uid()
        or (app_private.can_access_institution(i.institution_id)
            and app_private.has_permission('invitations.write', i.institution_id))
      )
  )
);

-- -----------------------------------------------------------------------------
-- Institution configuration
-- -----------------------------------------------------------------------------
drop policy if exists sections_select on public.sections;
create policy sections_select on public.sections for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists sections_insert on public.sections;
create policy sections_insert on public.sections for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('sections.write', institution_id));
drop policy if exists sections_update on public.sections;
create policy sections_update on public.sections for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('sections.write', institution_id))
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('sections.write', institution_id));
drop policy if exists sections_delete on public.sections;
create policy sections_delete on public.sections for delete to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('sections.write', institution_id));

drop policy if exists years_select on public.training_years;
create policy years_select on public.training_years for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists years_insert on public.training_years;
create policy years_insert on public.training_years for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('years.write', institution_id));
drop policy if exists years_update on public.training_years;
create policy years_update on public.training_years for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('years.write', institution_id))
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('years.write', institution_id));
-- Permanent year deletion is RPC-only and requires an archive row and audit.

drop policy if exists tests_select on public.test_definitions;
create policy tests_select on public.test_definitions for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists tests_update on public.test_definitions;
create policy tests_update on public.test_definitions for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('tests.write', institution_id))
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('tests.write', institution_id));

drop policy if exists sur20_barmes_select on public.sur20_barmes;
create policy sur20_barmes_select on public.sur20_barmes for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists sur20_barmes_insert on public.sur20_barmes;
create policy sur20_barmes_insert on public.sur20_barmes for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('barme.write', institution_id));
drop policy if exists sur20_barmes_update on public.sur20_barmes;
create policy sur20_barmes_update on public.sur20_barmes for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('barme.write', institution_id))
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('barme.write', institution_id));

drop policy if exists legacy_barmes_select on public.legacy_barmes;
create policy legacy_barmes_select on public.legacy_barmes for select to authenticated
using (app_private.can_access_institution(institution_id));

drop policy if exists students_select on public.students;
create policy students_select on public.students for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists students_insert on public.students;
create policy students_insert on public.students for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('students.write', institution_id));
drop policy if exists students_update on public.students;
create policy students_update on public.students for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('students.write', institution_id))
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('students.write', institution_id));
-- Students are archived by UPDATE status; direct DELETE is not granted.

drop policy if exists student_notes_select on public.student_notes;
create policy student_notes_select on public.student_notes for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists student_notes_insert on public.student_notes;
create policy student_notes_insert on public.student_notes for insert to authenticated
with check (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('notes.write', institution_id)
  and author_id = auth.uid()
);
drop policy if exists student_notes_update on public.student_notes;
create policy student_notes_update on public.student_notes for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('notes.write', institution_id) and author_id = auth.uid())
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('notes.write', institution_id) and author_id = auth.uid());
drop policy if exists student_notes_delete on public.student_notes;
create policy student_notes_delete on public.student_notes for delete to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('notes.write', institution_id) and author_id = auth.uid());

drop policy if exists cancellations_select on public.test_cancellations;
create policy cancellations_select on public.test_cancellations for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists cancellations_insert on public.test_cancellations;
create policy cancellations_insert on public.test_cancellations for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('tests.cancel', institution_id));
drop policy if exists cancellations_delete on public.test_cancellations;
create policy cancellations_delete on public.test_cancellations for delete to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('tests.cancel', institution_id));

-- -----------------------------------------------------------------------------
-- Records
-- -----------------------------------------------------------------------------
drop policy if exists results_select on public.results;
create policy results_select on public.results for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists results_insert on public.results;
create policy results_insert on public.results for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('results.write', institution_id));
drop policy if exists results_update on public.results;
create policy results_update on public.results for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('results.write', institution_id))
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('results.write', institution_id));

drop policy if exists result_history_select on public.result_status_history;
create policy result_history_select on public.result_status_history for select to authenticated
using (app_private.can_access_institution(institution_id));

drop policy if exists attendance_select on public.attendance;
create policy attendance_select on public.attendance for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists attendance_insert on public.attendance;
create policy attendance_insert on public.attendance for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('attendance.write', institution_id));
drop policy if exists attendance_update on public.attendance;
create policy attendance_update on public.attendance for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('attendance.write', institution_id))
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('attendance.write', institution_id));

drop policy if exists sessions_select on public.sessions;
create policy sessions_select on public.sessions for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists sessions_insert on public.sessions;
create policy sessions_insert on public.sessions for insert to authenticated
with check (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('sessions.write', institution_id)
  and (app_private.role_for_institution(institution_id) <> 'coach'::public.app_role or coach_id = (select auth.uid()))
);

drop policy if exists rehab_select on public.rehab_handled;
create policy rehab_select on public.rehab_handled for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists rehab_insert on public.rehab_handled;
create policy rehab_insert on public.rehab_handled for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('attendance.write', institution_id));

drop policy if exists hooper_select on public.hooper;
create policy hooper_select on public.hooper for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists hooper_insert on public.hooper;
create policy hooper_insert on public.hooper for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('hooper.write', institution_id));
drop policy if exists hooper_update on public.hooper;
create policy hooper_update on public.hooper for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('hooper.write', institution_id))
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('hooper.write', institution_id));

drop policy if exists measurements_select on public.measurements;
create policy measurements_select on public.measurements for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists measurements_insert on public.measurements;
create policy measurements_insert on public.measurements for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('measurements.write', institution_id));
drop policy if exists measurements_update on public.measurements;
create policy measurements_update on public.measurements for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('measurements.write', institution_id))
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('measurements.write', institution_id));

-- -----------------------------------------------------------------------------
-- Communication and private notebook
-- -----------------------------------------------------------------------------
drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations for select to authenticated
using (
  app_private.can_access_institution(institution_id)
  and app_private.is_conversation_participant(id)
);
drop policy if exists conversations_insert on public.conversations;
create policy conversations_insert on public.conversations for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('conversations.write', institution_id));

drop policy if exists participants_select on public.conversation_participants;
create policy participants_select on public.conversation_participants for select to authenticated
using (
  app_private.can_access_institution(institution_id)
  and (user_id = auth.uid() or app_private.is_conversation_participant(conversation_id))
);
drop policy if exists participants_insert on public.conversation_participants;
create policy participants_insert on public.conversation_participants for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('conversations.write', institution_id));

drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated
using (
  app_private.can_access_institution(institution_id)
  and app_private.is_conversation_participant(conversation_id)
);
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated
with check (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('conversations.write', institution_id)
  and app_private.is_conversation_participant(conversation_id)
  and sender_id = auth.uid()
);

drop policy if exists message_reads_select on public.message_reads;
create policy message_reads_select on public.message_reads for select to authenticated
using (
  user_id = auth.uid()
  or exists (
    select 1 from public.messages m
    where m.id = public.message_reads.message_id
      and app_private.is_conversation_participant(m.conversation_id)
  )
);
drop policy if exists message_reads_insert on public.message_reads;
create policy message_reads_insert on public.message_reads for insert to authenticated
with check (
  user_id = auth.uid()
  and exists (
    select 1 from public.messages m
    where m.id = public.message_reads.message_id
      and app_private.is_conversation_participant(m.conversation_id)
  )
);

-- Coach private notebook: owner-only for every operation.
drop policy if exists notebook_select on public.coach_notebook;
create policy notebook_select on public.coach_notebook for select to authenticated
using (owner_id = auth.uid() and app_private.has_permission('notebook.write', institution_id));
drop policy if exists notebook_insert on public.coach_notebook;
create policy notebook_insert on public.coach_notebook for insert to authenticated
with check (owner_id = auth.uid() and app_private.has_permission('notebook.write', institution_id));
drop policy if exists notebook_update on public.coach_notebook;
create policy notebook_update on public.coach_notebook for update to authenticated
using (owner_id = auth.uid() and app_private.has_permission('notebook.write', institution_id))
with check (owner_id = auth.uid() and app_private.has_permission('notebook.write', institution_id));
drop policy if exists notebook_delete on public.coach_notebook;
create policy notebook_delete on public.coach_notebook for delete to authenticated
using (owner_id = auth.uid() and app_private.has_permission('notebook.write', institution_id));

-- Programs, audit and archives
-- -----------------------------------------------------------------------------
drop policy if exists programs_select on public.programs;
create policy programs_select on public.programs for select to authenticated
using (app_private.can_access_institution(institution_id));
drop policy if exists programs_insert on public.programs;
create policy programs_insert on public.programs for insert to authenticated
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('programs.write', institution_id));
drop policy if exists programs_update on public.programs;
create policy programs_update on public.programs for update to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('programs.write', institution_id))
with check (app_private.can_access_institution(institution_id) and app_private.has_permission('programs.write', institution_id));

drop policy if exists audit_select on public.audit_log;
-- Supervisors do NOT receive direct SELECT on full audit payloads. They use
-- app.supervisor_audit(), which returns only metadata columns. This closes the
-- legacy leak where a broad platform SELECT exposed old/new values.
create policy audit_select on public.audit_log for select to authenticated
using (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('audit.read', institution_id)
  and app_private.current_role() is distinct from 'supervisor'::public.app_role
);

drop policy if exists year_archive_select on public.year_deletion_archive;
create policy year_archive_select on public.year_deletion_archive for select to authenticated
using (app_private.can_access_institution(institution_id) and app_private.role_for_institution(institution_id) <> 'coach'::public.app_role);
drop policy if exists program_archive_select on public.program_deletion_archive;
create policy program_archive_select on public.program_deletion_archive for select to authenticated
using (app_private.can_access_institution(institution_id) and app_private.role_for_institution(institution_id) <> 'coach'::public.app_role);
drop policy if exists barme_cleanup_select on public.barme_cleanup_log;
create policy barme_cleanup_select on public.barme_cleanup_log for select to authenticated
using (app_private.can_access_institution(institution_id) and app_private.has_permission('barme.write', institution_id));
