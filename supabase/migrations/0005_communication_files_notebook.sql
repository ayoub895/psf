-- =============================================================================
-- Migration 0005 — Conversations, program files, institution logo references,
-- and the private coach notebook. Depends on: 0004_results_health_attendance.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Conversations. Participants are a separate table so RLS can enforce
-- participant-only reads without trusting a JSON array supplied by the client.
-- -----------------------------------------------------------------------------
create table if not exists public.conversations (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete restrict,
  title          text not null,
  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint conversations_title_not_blank check (btrim(title) <> '')
);
create index if not exists conversations_institution_idx
  on public.conversations (institution_id, updated_at desc);

create table if not exists public.conversation_participants (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  institution_id  uuid not null references public.institutions(id) on delete restrict,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  joined_at       timestamptz not null default now()
);
create unique index if not exists conversation_participants_uidx
  on public.conversation_participants (conversation_id, user_id);
create index if not exists conversation_participants_user_idx
  on public.conversation_participants (user_id, conversation_id);

create table if not exists public.messages (
  id              uuid primary key default gen_random_uuid(),
  institution_id  uuid not null references public.institutions(id) on delete restrict,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id       uuid not null references public.profiles(id) on delete restrict,
  sender_name     text not null default '',
  body            text not null,
  created_at      timestamptz not null default now(),
  constraint messages_body_not_blank check (btrim(body) <> '')
);
create index if not exists messages_conversation_idx
  on public.messages (conversation_id, created_at desc);
create index if not exists messages_institution_idx
  on public.messages (institution_id, created_at desc);

create table if not exists public.message_reads (
  id         uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  read_at    timestamptz not null default now()
);
create unique index if not exists message_reads_uidx on public.message_reads (message_id, user_id);

-- -----------------------------------------------------------------------------
-- Training programs. File bytes live in private Supabase Storage; only a
-- storage path is stored here (the legacy dataUrl design is not reused).
-- -----------------------------------------------------------------------------
create table if not exists public.programs (
  id                uuid primary key default gen_random_uuid(),
  institution_id    uuid not null references public.institutions(id) on delete restrict,
  title             text not null,
  description       text not null default '',
  file_name         text not null,
  mime_type         text not null,
  size_bytes        bigint not null check (size_bytes > 0 and size_bytes <= 8388608),
  storage_path      text not null,
  version           integer not null default 1 check (version > 0),
  archived          boolean not null default false,
  supersedes_id     uuid references public.programs(id) on delete set null,
  uploaded_by       uuid references public.profiles(id) on delete set null,
  uploaded_by_name  text not null default '',
  uploaded_at       timestamptz not null default now(),
  archived_at       timestamptz,
  updated_at        timestamptz not null default now(),
  constraint programs_title_not_blank check (btrim(title) <> ''),
  constraint programs_file_name_not_blank check (btrim(file_name) <> ''),
  constraint programs_mime_allowed check (
    mime_type in ('application/pdf', 'application/msword',
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  ),
  constraint programs_archive_fields check (
    (archived and archived_at is not null) or (not archived and archived_at is null)
  )
);
create index if not exists programs_institution_idx
  on public.programs (institution_id, archived, uploaded_at desc);
create index if not exists programs_lineage_idx on public.programs (supersedes_id);

-- -----------------------------------------------------------------------------
-- Private coach notebook. Owner-only RLS is defined in 0009; no other role,
-- RPC, report, audit entry or export may read these rows.
-- -----------------------------------------------------------------------------
create table if not exists public.coach_notebook (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references public.profiles(id) on delete cascade,
  institution_id uuid not null references public.institutions(id) on delete restrict,
  student_id     uuid references public.students(id) on delete restrict,
  title          text not null default '',
  body           text not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint coach_notebook_body_not_blank check (btrim(body) <> '')
);
create index if not exists coach_notebook_owner_idx
  on public.coach_notebook (owner_id, updated_at desc);
