-- =============================================================================
-- Migration 0004 — Result, status-history, attendance, session, Hooper and
-- measurement records. Depends on: 0003_institution_configuration.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Results. Each row stores the exact BARÈME snapshot used at write time.
-- Recomputing a score from a newer BARÈME version is therefore impossible to
-- do silently: the historical snapshot and version remain attached to the row.
-- -----------------------------------------------------------------------------
create table if not exists public.results (
  id                uuid primary key default gen_random_uuid(),
  institution_id    uuid not null references public.institutions(id) on delete restrict,
  student_id        uuid not null references public.students(id) on delete restrict,
  training_year_id  uuid not null, -- retained historical UUID; see 0008 lineage trigger
  test_key          text not null,
  result_date       date not null,
  raw               numeric,
  score             numeric,
  mark              numeric,
  unit              text,
  comparison        text,
  warning           text,
  barme_system      text not null,
  barme_id          uuid,
  barme_version     integer,
  barme_gender      public.gender,
  barme_snapshot    jsonb not null default '{}'::jsonb,
  status            public.result_status not null default 'performed',
  excluded          boolean not null default false,
  navette           jsonb,
  source            text not null default 'manual',
  recorded_by       uuid references public.profiles(id) on delete set null,
  recorded_at       timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  status_updated_by uuid references public.profiles(id) on delete set null,
  status_updated_at timestamptz,
  constraint results_test_key_allowed check (test_key in ('hold', 'forearm', 'abs', 'navette')),
  constraint results_barme_system_allowed check (barme_system in ('sur20', 'legacy', 'status_only')),
  constraint results_raw_nonnegative check (raw is null or raw >= 0),
  constraint results_score_nonnegative check (score is null or score >= 0),
  constraint results_mark_nonnegative check (mark is null or mark >= 0),
  constraint results_source_allowed check (source in ('manual', 'bulk', 'status_entry')),
  constraint results_status_entry_has_no_raw check (
    source <> 'status_entry' or (raw is null and score is null and mark is null and navette is null)
  )
);
create unique index if not exists results_student_test_year_date_uidx
  on public.results (student_id, test_key, training_year_id, result_date);
create index if not exists results_institution_idx
  on public.results (institution_id, result_date desc);
create index if not exists results_year_idx on public.results (training_year_id);
create index if not exists results_student_idx on public.results (student_id, result_date desc);
create index if not exists results_barme_idx on public.results (barme_system, barme_id, barme_version);

create table if not exists public.result_status_history (
  id               uuid primary key default gen_random_uuid(),
  institution_id   uuid not null references public.institutions(id) on delete restrict,
  result_id        uuid not null references public.results(id) on delete cascade,
  student_id       uuid not null references public.students(id) on delete restrict,
  test_key         text not null,
  previous_status  public.result_status,
  new_status       public.result_status not null,
  reason           text,
  actor_id         uuid,
  actor_name       text,
  actor_context_missing boolean not null default false,
  occurred_at      timestamptz not null default now()
);
create index if not exists result_status_history_result_idx
  on public.result_status_history (result_id, occurred_at desc);
create index if not exists result_status_history_institution_idx
  on public.result_status_history (institution_id, occurred_at desc);

-- -----------------------------------------------------------------------------
-- Attendance, sessions, rehabilitation markers
-- -----------------------------------------------------------------------------
create table if not exists public.attendance (
  id               uuid primary key default gen_random_uuid(),
  institution_id   uuid not null references public.institutions(id) on delete restrict,
  student_id       uuid not null references public.students(id) on delete restrict,
  training_year_id uuid not null, -- retained historical UUID; see 0008 lineage trigger
  section_id       uuid references public.sections(id) on delete restrict,
  attendance_date  date not null,
  status           public.attendance_status not null,
  absence_reason   public.absence_reason,
  minutes_late     integer not null default 0 check (minutes_late >= 0),
  recorded_by      uuid references public.profiles(id) on delete set null,
  coach_name       text not null default '',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint attendance_late_has_minutes check (
    status <> 'late' or minutes_late > 0
  ),
  constraint attendance_reason_only_when_absent check (
    status = 'absent' or absence_reason is null
  ),
  constraint attendance_nonlate_has_zero_minutes check (
    status = 'late' or minutes_late = 0
  )
);
create unique index if not exists attendance_student_year_date_uidx
  on public.attendance (student_id, training_year_id, attendance_date);
create index if not exists attendance_institution_date_idx
  on public.attendance (institution_id, attendance_date desc);
create index if not exists attendance_section_date_idx
  on public.attendance (section_id, attendance_date);

create table if not exists public.sessions (
  id               uuid primary key default gen_random_uuid(),
  institution_id   uuid not null references public.institutions(id) on delete restrict,
  training_year_id uuid not null, -- retained historical UUID; see 0008 lineage trigger
  section_id       uuid references public.sections(id) on delete restrict,
  coach_id         uuid references public.profiles(id) on delete set null,
  coach_name       text not null default '',
  session_date     date not null,
  start_time       time not null,
  end_time         time not null,
  duration_min     integer not null check (duration_min > 0),
  created_at       timestamptz not null default now(),
  constraint sessions_end_after_start check (end_time > start_time)
);
create index if not exists sessions_institution_date_idx
  on public.sessions (institution_id, session_date desc);
create index if not exists sessions_year_section_idx
  on public.sessions (training_year_id, section_id, session_date);

create table if not exists public.rehab_handled (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete restrict,
  student_id     uuid not null references public.students(id) on delete restrict,
  triggered_at   date not null,
  marked_by      uuid references public.profiles(id) on delete set null,
  marked_at      timestamptz not null default now()
);
create unique index if not exists rehab_handled_student_trigger_uidx
  on public.rehab_handled (student_id, triggered_at);

-- -----------------------------------------------------------------------------
-- Hooper daily questionnaire. Four indicators 1..7, total 4..28, classification
-- derived from the total. These constraints are authoritative at DB level.
-- -----------------------------------------------------------------------------
create table if not exists public.hooper (
  id               uuid primary key default gen_random_uuid(),
  institution_id   uuid not null references public.institutions(id) on delete restrict,
  student_id       uuid not null references public.students(id) on delete restrict,
  training_year_id uuid, -- retained historical UUID; see 0008 lineage trigger
  hooper_date      date not null,
  sleep            integer not null check (sleep between 1 and 7),
  fatigue          integer not null check (fatigue between 1 and 7),
  pain             integer not null check (pain between 1 and 7),
  stress           integer not null check (stress between 1 and 7),
  total            integer not null check (total between 4 and 28),
  classification   public.hooper_classification not null,
  recorded_by      uuid references public.profiles(id) on delete set null,
  recorded_at      timestamptz not null default now(),
  constraint hooper_total_is_sum check (total = sleep + fatigue + pain + stress),
  constraint hooper_classification_matches check (
    classification = (
      case
        when total between 4 and 7 then 'excellent'
        when total between 8 and 15 then 'good'
        when total between 16 and 19 then 'moderate'
        when total between 20 and 23 then 'poor'
        when total between 24 and 28 then 'very_poor'
      end
    )::public.hooper_classification
  )
);
create unique index if not exists hooper_student_year_date_uidx
  on public.hooper (student_id, training_year_id, hooper_date);
create index if not exists hooper_institution_date_idx
  on public.hooper (institution_id, hooper_date desc);
create index if not exists hooper_student_idx
  on public.hooper (student_id, hooper_date desc);

-- -----------------------------------------------------------------------------
-- Body measurements / adult-only BMI. Minors keep the numeric BMI but receive
-- no adult classification; the classification is computed from age at write
-- time by app.write_measurement() and validated by trigger.
-- -----------------------------------------------------------------------------
create table if not exists public.measurements (
  id               uuid primary key default gen_random_uuid(),
  institution_id   uuid not null references public.institutions(id) on delete restrict,
  student_id       uuid not null references public.students(id) on delete restrict,
  training_year_id uuid, -- retained historical UUID; see 0008 lineage trigger
  measurement_date date not null,
  weight_kg        numeric not null check (weight_kg > 0 and weight_kg <= 500),
  height_cm        numeric not null check (height_cm > 0 and height_cm <= 300),
  bmi              numeric not null check (bmi > 0 and bmi <= 200),
  bmi_category     text,
  age_years        integer,
  recorded_by      uuid references public.profiles(id) on delete set null,
  recorded_at      timestamptz not null default now(),
  constraint measurements_category_allowed check (
    bmi_category is null or bmi_category in ('underweight', 'normal', 'overweight', 'obesity_1', 'obesity_2', 'obesity_3')
  ),
  constraint measurements_minor_has_no_category check (
    bmi_category is null or age_years is null or age_years >= 18
  ),
  constraint measurements_bmi_formula check (
    abs(bmi - round(weight_kg / power(height_cm / 100.0, 2), 2)) <= 0.01
  )
);
create unique index if not exists measurements_student_year_date_uidx
  on public.measurements (student_id, training_year_id, measurement_date);
create index if not exists measurements_institution_date_idx
  on public.measurements (institution_id, measurement_date desc);
