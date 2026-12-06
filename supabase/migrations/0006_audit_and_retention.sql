-- =============================================================================
-- Migration 0006 — Append-only audit log and explicit retention archives.
-- Depends on: 0005_communication_files_notebook.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Audit log. No client role receives INSERT/UPDATE/DELETE privileges. Rows are
-- written only by the SECURITY DEFINER trigger function in 0008.
-- -----------------------------------------------------------------------------
create table if not exists public.audit_log (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid,
  actor_id       uuid,
  actor_name     text,
  actor_context_missing boolean not null default false,
  action         text not null,
  entity_type    text not null,
  entity_id      uuid,
  old_value      jsonb,
  new_value      jsonb,
  occurred_at    timestamptz not null default now(),
  request_id     text,
  constraint audit_log_action_not_blank check (btrim(action) <> ''),
  constraint audit_log_entity_not_blank check (btrim(entity_type) <> '')
);
create index if not exists audit_log_institution_idx
  on public.audit_log (institution_id, occurred_at desc);
create index if not exists audit_log_actor_idx
  on public.audit_log (actor_id, occurred_at desc);
create index if not exists audit_log_entity_idx
  on public.audit_log (entity_type, entity_id, occurred_at desc);

comment on table public.audit_log is
  'Append-only. Client roles have SELECT only through RLS; writes are performed exclusively by SECURITY DEFINER triggers.';

-- -----------------------------------------------------------------------------
-- Retention archives. These store metadata and lineage, not live bytes.
-- -----------------------------------------------------------------------------
create table if not exists public.year_deletion_archive (
  id                  uuid primary key default gen_random_uuid(),
  institution_id      uuid not null references public.institutions(id) on delete restrict,
  original_year_id    uuid not null,
  label               text not null,
  start_date          date,
  end_date            date,
  status              text,
  linked_counts       jsonb not null default '{}'::jsonb,
  deletion_requested_by uuid,
  deletion_requested_at timestamptz,
  deleted_by          uuid references public.profiles(id) on delete set null,
  deleted_at          timestamptz not null default now(),
  reason              text not null default '',
  original_row        jsonb not null,
  audit_preserved     boolean not null default true,
  constraint year_deletion_archive_label_not_blank check (btrim(label) <> '')
);
create unique index if not exists year_deletion_archive_year_uidx
  on public.year_deletion_archive (original_year_id);
create index if not exists year_deletion_archive_institution_idx
  on public.year_deletion_archive (institution_id, deleted_at desc);

create table if not exists public.program_deletion_archive (
  id                  uuid primary key default gen_random_uuid(),
  institution_id      uuid not null references public.institutions(id) on delete restrict,
  original_program_id uuid not null,
  title               text not null,
  file_name           text not null,
  mime_type           text not null,
  size_bytes          bigint not null,
  storage_path        text,
  version             integer not null,
  lineage             jsonb not null default '{}'::jsonb,
  supersedes_id       uuid,
  archived_at         timestamptz,
  deleted_by          uuid references public.profiles(id) on delete set null,
  deleted_at          timestamptz not null default now(),
  reason              text not null default '',
  original_row        jsonb not null,
  file_bytes_retained boolean not null default true,
  audit_preserved     boolean not null default true,
  constraint program_deletion_archive_title_not_blank check (btrim(title) <> '')
);
create unique index if not exists program_deletion_archive_program_uidx
  on public.program_deletion_archive (original_program_id);
create index if not exists program_deletion_archive_institution_idx
  on public.program_deletion_archive (institution_id, deleted_at desc);

create table if not exists public.barme_cleanup_log (
  id               uuid primary key default gen_random_uuid(),
  institution_id   uuid not null references public.institutions(id) on delete restrict,
  barme_id         uuid not null,
  barme_system     text not null check (barme_system in ('sur20', 'legacy')),
  target_date      date,
  field_name       text not null,
  removed_value    jsonb,
  reason           text not null,
  removed_by       uuid references public.profiles(id) on delete set null,
  removed_at       timestamptz not null default now(),
  historical_results_unchanged boolean not null default true,
  constraint barme_cleanup_log_reason_not_blank check (btrim(reason) <> '')
);
create index if not exists barme_cleanup_log_institution_idx
  on public.barme_cleanup_log (institution_id, removed_at desc);
create index if not exists barme_cleanup_log_barme_idx
  on public.barme_cleanup_log (barme_id, removed_at desc);
