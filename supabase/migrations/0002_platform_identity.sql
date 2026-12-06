
-- =============================================================================
-- Migration 0002 — Platform identity and institution memberships
-- Depends on: 0001_foundations.sql
--
-- Architecture:
--   * profiles = global user identity only.
--   * institution_memberships.role = institution-specific role.
--   * profiles.platform_role = platform-level role only (supervisor).
--   * A user may have different roles in different institutions.
--   * Supervisor access to an institution is explicit and separately granted.
--   * No institution is visible to a supervisor merely because of that role.
--
-- IMPORTANT:
--   Migrations 0007–0011 must use this architecture.
--   They must not reference profiles.role or assume a global institution role.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Global user profiles
-- -----------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key
    references auth.users(id) on delete cascade,

  email text,
  full_name text not null default '',

  -- Platform-level role only.
  -- Institution roles MUST NOT be stored here.
  platform_role public.app_role,

  phone text,
  avatar_path text,

  preferred_language text not null default 'ar',

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint profiles_email_normalized
    check (email is null or email = lower(btrim(email))),

  constraint profiles_full_name_not_blank
    check (btrim(full_name) <> ''),

  constraint profiles_platform_role_check
    check (
      platform_role is null
      or platform_role = 'supervisor'
    ),

  constraint profiles_preferred_language_check
    check (preferred_language in ('ar', 'fr', 'en'))
);

create unique index profiles_email_uidx
  on public.profiles (email)
  where email is not null;

create index profiles_platform_role_idx
  on public.profiles (platform_role)
  where platform_role is not null;


-- -----------------------------------------------------------------------------


-- 2. Institutions
-- -----------------------------------------------------------------------------

create table public.institutions (
  id uuid primary key default gen_random_uuid(),

  code text not null,
  name_ar text not null,
  name_fr text not null default '',
  name_en text not null default '',

  logo_path text,
  is_active boolean not null default true,

  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint institutions_code_not_blank
    check (btrim(code) <> ''),

  constraint institutions_name_ar_not_blank
    check (btrim(name_ar) <> '')
);

create unique index institutions_code_uidx
  on public.institutions (lower(btrim(code)));

create index institutions_active_idx
  on public.institutions (is_active);


-- -----------------------------------------------------------------------------
-- 3. Institution memberships
-- -----------------------------------------------------------------------------

create table public.institution_memberships (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null
    references public.profiles(id) on delete cascade,

  institution_id uuid not null
    references public.institutions(id) on delete restrict,

  -- The user's role belongs to this institution only.
  role public.app_role not null,

  status public.membership_status not null default 'pending',

  email_verified_at timestamptz,

  approved_by uuid
    references public.profiles(id) on delete set null,

  approved_at timestamptz,

  rejected_by uuid
    references public.profiles(id) on delete set null,

  rejected_at timestamptz,

  rejection_reason text,

  -- Legacy role normalization belongs to the membership,
  -- not to the global profile.
  legacy_role text,
  role_normalized_from text,
  role_normalized_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint institution_memberships_unique_user
    unique (user_id, institution_id),

  constraint institution_memberships_no_supervisor_role
    check (role <> 'supervisor'),

  constraint institution_memberships_legacy_role_check
    check (
      legacy_role is null
      or legacy_role = 'manager'
    ),

  constraint institution_memberships_normalization_check
    check (
      (role_normalized_from is null and role_normalized_at is null)
      or
      (role_normalized_from is not null and role_normalized_at is not null)
    ),

  constraint institution_memberships_decision_fields_check
    check (
      (
        status = 'pending'
        and approved_by is null
        and approved_at is null
        and rejected_by is null
        and rejected_at is null
        and rejection_reason is null
      )
      or
      (
        status = 'active'
        and approved_by is not null
        and approved_at is not null
        and rejected_by is null
        and rejected_at is null
        and rejection_reason is null
      )
      or
      (
        status = 'rejected'
        and approved_by is null
        and approved_at is null
        and rejected_by is not null
        and rejected_at is not null
        and rejection_reason is not null
        and btrim(rejection_reason) <> ''
      )
    )
);

create index institution_memberships_user_idx
  on public.institution_memberships (user_id);

create index institution_memberships_institution_idx
  on public.institution_memberships (institution_id);

create index institution_memberships_active_idx
  on public.institution_memberships (institution_id, user_id)
  where status = 'active';

create index institution_memberships_role_idx
  on public.institution_memberships (institution_id, role, status);


-- -----------------------------------------------------------------------------
-- 4. Explicit supervisor-to-institution access
-- -----------------------------------------------------------------------------

create table public.supervisor_institution_access (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null
    references public.profiles(id) on delete cascade,

  institution_id uuid not null
    references public.institutions(id) on delete cascade,

  granted_by uuid
    references public.profiles(id) on delete restrict,

  granted_at timestamptz not null default now(),

  constraint supervisor_institution_access_unique
    unique (user_id, institution_id),

  constraint supervisor_access_not_self_granted
    check (granted_by is null or granted_by <> user_id)
);

create index supervisor_institution_access_user_idx
  on public.supervisor_institution_access (user_id);

create index supervisor_institution_access_institution_idx
  on public.supervisor_institution_access (institution_id);


-- -----------------------------------------------------------------------------
-- 5. Institution invitations
-- -----------------------------------------------------------------------------

create table public.invitations (
  id uuid primary key default gen_random_uuid(),

  token_hash text not null,

  email text not null,
  name text not null,

  role public.app_role not null,

  institution_id uuid not null
    references public.institutions(id) on delete restrict,

  invited_by uuid
    references public.profiles(id) on delete set null,

  invited_by_name text not null default '',

  status public.invitation_status not null default 'sent',

  expires_at timestamptz not null,

  last_sent_at timestamptz not null default now(),
  resend_count integer not null default 0,

  accepted_at timestamptz,
  cancelled_at timestamptz,
  revoked_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint invitations_token_hash_format
    check (token_hash ~ '^[0-9a-f]{64}$'),

  constraint invitations_email_normalized
    check (email = lower(btrim(email))),

  constraint invitations_email_not_blank
    check (btrim(email) <> ''),

  constraint invitations_name_not_blank
    check (btrim(name) <> ''),

  constraint invitations_role_check
    check (role <> 'supervisor'),

  constraint invitations_resend_count_check
    check (resend_count >= 0),

  constraint invitations_terminal_fields_check
    check (
      (accepted_at is null or status = 'accepted')
      and
      (cancelled_at is null or status = 'cancelled')
      and
      (revoked_at is null or status = 'revoked')
    )
);

-- A recipient may have only one outstanding invitation
-- for the same institution.
create unique index invitations_one_live_per_institution_uidx
  on public.invitations (institution_id, email)
  where status = 'sent';

create index invitations_institution_status_idx
  on public.invitations (institution_id, status, created_at desc);

create index invitations_email_idx
  on public.invitations (email);

create index invitations_expiry_idx
  on public.invitations (expires_at)
  where status = 'sent';


-- -----------------------------------------------------------------------------
-- 6. Invitation event history
-- -----------------------------------------------------------------------------

create table public.invitation_events (
  id uuid primary key default gen_random_uuid(),

  invitation_id uuid not null
    references public.invitations(id) on delete restrict,

  event_type text not null,

  actor_id uuid
    references public.profiles(id) on delete set null,

  detail jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now(),

  constraint invitation_events_type_check
    check (
      event_type in (
        'created',
        'resent',
        'accepted',
        'expired',
        'cancelled',
        'revoked',
        'approval_granted',
        'approval_rejected'
      )
    ),

  constraint invitation_events_detail_object
    check (jsonb_typeof(detail) = 'object')
);

create index invitation_events_invitation_idx
  on public.invitation_events (invitation_id, created_at desc);

create index invitation_events_actor_idx
  on public.invitation_events (actor_id, created_at desc);


-- -----------------------------------------------------------------------------
-- 7. Authoritative role permission catalog
-- -----------------------------------------------------------------------------

create table app_private.role_permissions (
  role public.app_role primary key,

  permissions text[] not null default array[]::text[],

  updated_at timestamptz not null default now(),

  constraint role_permissions_no_null_entries
    check (array_position(permissions, null) is null),

  constraint role_permissions_unique_entries
    check (
      cardinality(permissions) =
      cardinality(array(select distinct unnest(permissions)))
    )
);

-- Permission catalog is internal authorization data.
-- No direct client access is granted.
alter table app_private.role_permissions enable row level security;
alter table app_private.role_permissions force row level security;

revoke all on table app_private.role_permissions
  from public, anon, authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 8. Table comments documenting security boundaries
-- -----------------------------------------------------------------------------

comment on table public.profiles is
  'Global identity only. Institution roles are stored exclusively in institution_memberships.role.';

comment on column public.profiles.platform_role is
  'Platform-level role only. Currently permits supervisor or NULL. Never stores director, admin or coach.';

comment on table public.institution_memberships is
  'Institution-specific roles and approval state. A user may hold different roles in different institutions.';

comment on column public.institution_memberships.role is
  'Role valid only inside the institution identified by institution_id.';

comment on table public.supervisor_institution_access is
  'Explicit grants controlling which institutions a platform supervisor may access. No implicit global access.';

comment on table public.invitations is
  'Institution-scoped invitations. Only SHA-256 token hashes are stored; raw tokens are returned once by the invitation RPC.';

comment on table public.invitation_events is
  'Append-only invitation lifecycle history.';

comment on table app_private.role_permissions is
  'Authoritative permission catalog. Role lookup must be scoped to the target institution except for platform supervisor permissions.';


-- -----------------------------------------------------------------------------
-- 9. Supporting indexes for identity and membership lookups
-- -----------------------------------------------------------------------------

create index institution_memberships_pending_idx
  on public.institution_memberships (institution_id, created_at)
  where status = 'pending';

create index supervisor_access_grantor_idx
  on public.supervisor_institution_access (granted_by);


-- =============================================================================
-- END MIGRATION 0002
-- =============================================================================
