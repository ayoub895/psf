-- =============================================================================
-- Migration 0030 - Attendance free-text note
-- =============================================================================
-- The attendance screen has always collected a per-row note, but the original
-- table only stored status/reason/minutes. Persist the note so it survives a
-- page refresh and is available to reports and audits.
--
-- Safe for an empty new project and for an existing installation: the column
-- is nullable, so no existing row is rewritten and no data is deleted.
-- =============================================================================

alter table public.attendance
  add column if not exists note text;

comment on column public.attendance.note is
  'Optional coach note attached to the attendance record.';
