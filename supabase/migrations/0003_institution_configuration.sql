-- =============================================================================
-- Migration 0003 — Institution configuration: sections, training years, test
-- definitions, BARÈME versions, students, notes and test cancellations.
-- Depends on: 0002_platform_identity.sql
-- =============================================================================

create table if not exists public.sections (
  id          uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete restrict,
  name_ar     text not null,
  name_fr     text not null default '',
  name_en     text not null default '',
  created_at  timestamptz not null default now(),
  created_by  uuid references public.profiles(id) on delete set null,
  updated_at  timestamptz not null default now(),
  constraint sections_name_ar_not_blank check (btrim(name_ar) <> '')
);
create unique index if not exists sections_active_name_uidx
  on public.sections (institution_id, lower(name_ar));
create index if not exists sections_institution_idx on public.sections (institution_id);

-- -----------------------------------------------------------------------------
-- Training years. Permanent deletion is an explicit archived operation: the
-- configuration row is removed only after its metadata is copied to
-- year_deletion_archive (0006) by an audited RPC (0010).
-- -----------------------------------------------------------------------------
create table if not exists public.training_years (
  id                  uuid primary key default gen_random_uuid(),
  institution_id      uuid not null references public.institutions(id) on delete restrict,
  label               text not null,
  start_date          date,
  end_date            date,
  status              public.year_status not null default 'planning',
  archived            boolean not null default false,
  deletion_pending    boolean not null default false,
  deletion_requested_by uuid references public.profiles(id) on delete set null,
  deletion_requested_at timestamptz,
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles(id) on delete set null,
  updated_at          timestamptz not null default now(),
  constraint training_years_label_not_blank check (btrim(label) <> ''),
  constraint training_years_date_order check (end_date is null or start_date is null or end_date >= start_date),
  constraint training_years_archived_status check (not archived or status = 'archived'),
  constraint training_years_deletion_request_fields check (
    (deletion_pending and deletion_requested_by is not null and deletion_requested_at is not null)
    or (not deletion_pending and deletion_requested_at is null)
  )
);
create unique index if not exists training_years_label_uidx
  on public.training_years (institution_id, lower(label));
create unique index if not exists training_years_one_active_uidx
  on public.training_years (institution_id) where status = 'active' and not archived;
create index if not exists training_years_institution_idx
  on public.training_years (institution_id, status, start_date desc);

-- -----------------------------------------------------------------------------
-- Test definitions. Only the four tests present in the application exist.
-- -----------------------------------------------------------------------------
create table if not exists public.test_definitions (
  id                uuid primary key default gen_random_uuid(),
  institution_id    uuid not null references public.institutions(id) on delete restrict,
  key               text not null,
  name_ar           text not null default '',
  name_fr           text not null default '',
  name_en           text not null default '',
  unit              text,
  canonical_unit    text,
  seconds           boolean not null default false,
  enabled           boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint test_definitions_key_allowed check (key in ('hold', 'forearm', 'abs', 'navette'))
);
create unique index if not exists test_definitions_institution_key_uidx
  on public.test_definitions (institution_id, key);
create index if not exists test_definitions_institution_idx
  on public.test_definitions (institution_id, enabled);

-- -----------------------------------------------------------------------------
-- BARÈME SUR20 versions. `levels` is an immutable snapshot once a version is
-- active or archived. Results store their own copy of the snapshot so scores
-- are reproducible and historical results never change silently.
-- -----------------------------------------------------------------------------
create table if not exists public.sur20_barmes (
  id                  uuid primary key default gen_random_uuid(),
  institution_id      uuid not null references public.institutions(id) on delete restrict,
  gender              public.gender not null,
  version             integer not null check (version > 0),
  label               text not null default '',
  scale               text not null default 'integer',
  levels              jsonb not null default '{}'::jsonb,
  warnings            jsonb not null default '[]'::jsonb,
  active              boolean not null default false,
  archived            boolean not null default false,
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles(id) on delete set null,
  replaced_version_id uuid references public.sur20_barmes(id) on delete set null,
  constraint sur20_barmes_scale_check check (scale in ('integer', 'quarter')),
  constraint sur20_barmes_label_not_blank check (btrim(label) <> ''),
  constraint sur20_barmes_not_active_and_archived check (not (active and archived))
);
create unique index if not exists sur20_barmes_institution_gender_version_uidx
  on public.sur20_barmes (institution_id, gender, version);
create unique index if not exists sur20_barmes_one_active_per_gender
  on public.sur20_barmes (institution_id, gender) where active and not archived;
create index if not exists sur20_barmes_list_idx
  on public.sur20_barmes (institution_id, gender, archived, created_at desc);

-- Legacy BARÈME versions are retained read-only for historical result lineage.
-- No new legacy version may be created by the new API.
create table if not exists public.legacy_barmes (
  id                  uuid primary key default gen_random_uuid(),
  institution_id      uuid not null references public.institutions(id) on delete restrict,
  gender              public.gender not null,
  label               text not null,
  version             integer not null check (version > 0),
  rows                jsonb not null,
  warnings            jsonb not null default '[]'::jsonb,
  active              boolean not null default false,
  archived            boolean not null default false,
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles(id) on delete set null,
  created_by_name     text not null default '',
  constraint legacy_barmes_label_not_blank check (btrim(label) <> '')
);
create unique index if not exists legacy_barmes_institution_gender_version_uidx
  on public.legacy_barmes (institution_id, gender, version);
create index if not exists legacy_barmes_list_idx
  on public.legacy_barmes (institution_id, gender, archived, created_at desc);

-- -----------------------------------------------------------------------------
-- Students
-- -----------------------------------------------------------------------------
create table if not exists public.students (
  id              uuid primary key default gen_random_uuid(),
  institution_id  uuid not null references public.institutions(id) on delete restrict,
  -- No FK on training_year_id: permanent year deletion removes only the live
  -- configuration row while historical rows keep the original UUID. Institution
  -- lineage is enforced by app_private.assert_institution_lineage() in 0008.
  training_year_id uuid,
  section_id      uuid references public.sections(id) on delete restrict,
  code            text not null,
  first_name_ar   text not null,
  last_name_ar    text not null,
  first_name_fr   text not null default '',
  last_name_fr    text not null default '',
  gender          public.gender not null,
  birth_date      date,
  status          text not null default 'active' check (status in ('active', 'archived')),
  created_at      timestamptz not null default now(),
  created_by      uuid references public.profiles(id) on delete set null,
  updated_at      timestamptz not null default now(),
  constraint students_code_not_blank check (btrim(code) <> ''),
  constraint students_names_not_blank check (
    btrim(first_name_ar) <> '' and btrim(last_name_ar) <> ''
  )
);
-- Future birth dates are rejected by the write RPC and by trigger
-- trg_students_validate_birth_date in 0008_triggers.sql (current_date is not
-- immutable and must not be used inside a CHECK expression).
create unique index if not exists students_active_code_uidx
  on public.students (institution_id, lower(code)) where status = 'active';
create index if not exists students_list_idx
  on public.students (institution_id, status, section_id, last_name_ar);
create index if not exists students_year_idx on public.students (training_year_id);

create table if not exists public.student_notes (
  id              uuid primary key default gen_random_uuid(),
  institution_id  uuid not null references public.institutions(id) on delete restrict,
  student_id      uuid not null references public.students(id) on delete restrict,
  author_id       uuid not null references public.profiles(id) on delete restrict,
  body            text not null,
  created_at      timestamptz not null default now(),
  constraint student_notes_body_not_blank check (btrim(body) <> '')
);
create index if not exists student_notes_student_idx
  on public.student_notes (student_id, created_at desc);
create index if not exists student_notes_institution_idx
  on public.student_notes (institution_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Test cancellations. Preserve historical results but exclude cancelled tests
-- from current averages and denominators.
-- -----------------------------------------------------------------------------
create table if not exists public.test_cancellations (
  id               uuid primary key default gen_random_uuid(),
  institution_id   uuid not null references public.institutions(id) on delete restrict,
  training_year_id uuid not null, -- retained historical UUID; see 0008 lineage trigger
  test_key         text not null,
  reason           text not null default '',
  cancelled_by     uuid references public.profiles(id) on delete set null,
  cancelled_at     timestamptz not null default now(),
  constraint test_cancellations_key_allowed check (test_key in ('hold', 'forearm', 'abs', 'navette')),
  constraint test_cancellations_reason_not_blank check (btrim(reason) <> '')
);
create unique index if not exists test_cancellations_uidx
  on public.test_cancellations (institution_id, training_year_id, test_key);
create index if not exists test_cancellations_institution_idx
  on public.test_cancellations (institution_id, training_year_id);
