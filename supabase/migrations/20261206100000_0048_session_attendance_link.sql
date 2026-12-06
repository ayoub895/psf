-- =============================================================================
-- Migration 0048 — explicit session / attendance linkage and session notes.
-- =============================================================================
-- Attendance rows were keyed only by student + date + training year, leaving
-- the link to a training session implicit (same date/section). This migration
-- adds an OPTIONAL session_id so attendance can be taken from inside a session
-- without creating a second, conflicting record: the existing unique key
-- (student_id, training_year_id, attendance_date) still guarantees one record
-- per student per day. It also adds free-text session topic/type/note columns.
-- Additive only; historical rows keep session_id NULL and are never rewritten.
-- Prepared locally only; apply to a hosted project only after explicit review.
-- =============================================================================

begin;

alter table public.sessions
  add column if not exists topic text not null default '',
  add column if not exists training_type text not null default '',
  add column if not exists note text not null default '';

alter table public.attendance
  add column if not exists session_id uuid references public.sessions(id) on delete set null;

create index if not exists attendance_session_idx
  on public.attendance (session_id);

comment on column public.sessions.topic is
  'Free-text session subject entered by the coach/director (never invented).';
comment on column public.sessions.training_type is
  'Free-text training type entered by the coach/director (never invented).';
comment on column public.sessions.note is
  'General note attached to the session itself; per-student notes live on attendance.note.';
comment on column public.attendance.session_id is
  'Optional link to the training session this attendance row was taken in; null for date-based rows.';

commit;
