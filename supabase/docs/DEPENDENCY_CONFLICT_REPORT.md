> **Historical report:** This analysis predates the 2026-12-01 migrations 0033–0034. Supervisor-specific findings and explicit-access assumptions below are superseded by the live Platform Owner model documented in `ARCHITECTURE.md`, `RLS_PERMISSIONS_MATRIX.md` and `MIGRATION_ORDER.md`. Do not use this report as current authorization guidance.

# Dependency and conflict report

> **Historical report (2026-11-24).** It records the source reconciliation and
> hosted state before migrations 0015–0016 and before the full local dependency
> install/build. Current status is in `TEST_RESULTS.md` and
> `FINAL_BUILD_STATUS.md`; hosted state is recorded in
> `docs/PRODUCTION_SYNC_2026-11-25.md` and was not re-verified by this audit.

Status: source reconciliation, read-only hosted inspection, and application of
additive hosted migrations 0012–0014 on 2026-11-24. No application rows were
inserted/deleted; no Auth setting, Storage bucket, Edge deployment or Cloudflare
deployment was changed.

## 1. Source of truth

- The numbered migrations `0001`–`0012` are the authoritative clean-install
  source. `supabase/MASTER_SETUP.sql` is generated from them in numeric order by
  `scripts/build-supabase-package.mjs`.
- `MASTER_SETUP.sql` is a one-time bootstrap for a new empty disposable project
  only. It must never be pasted into the existing populated Performance
  Sportive project.
- The existing hosted project needs a separately reviewed additive patch; it
  must not replay migrations `0001`–`0012`.
- Historical reports, old root migrations and quarantined files remain evidence
  only and are not merged into the active migration sequence.

## 2. Clean-install migration corrections

The source reconciliation corrected these dependency and authorization issues:

1. Migration `0002` now creates `profiles` before `institutions`, because
   `institutions.created_by` references `profiles.id`.
2. `current_role()` reads `profiles.platform_role` only. Institution roles are
   resolved from active `institution_memberships` through
   `role_for_institution(institution_id)`.
3. Migration `0007` now provides an institution-scoped
   `has_permission(text, uuid)` overload. The one-argument overload remains for
   platform permissions only.
4. Membership scope no longer disappears when `platform_role` is NULL; the
   membership branch explicitly uses `IS DISTINCT FROM 'supervisor'`.
5. Invitation acceptance writes the role to `institution_memberships`, not to
   the global `profiles` row.
6. Institution RLS and RPC permission checks now pass the row's institution ID.
7. Coach sessions are allowed only for the authenticated coach's own
   `coach_id`; institution audit reads require `audit.read`.
8. Coach notebook policies remain owner-only and resolve permission through an
   active membership, including private entries without an institution ID.
9. Supervisor audit RPCs require explicit access to the requested institution
   and return metadata-only rows from an allowlist; private student, message,
   result and attendance metadata is excluded.
10. Migration `0012` is included in the clean bootstrap and defines atomic
    institution creation with creator-derived access. For the existing hosted
    project, it was applied as migration record 20261124195454 and verified.
11. Hosted patch `patches/0013_coach_sessions_audit_notebook.sql` aligns coach
    permissions, own-session attribution and metadata-only supervisor audit.
12. Hosted patch `patches/0014_sessions_rls_initplan_fix.sql` wraps the session
    policy identity check in a scalar SELECT; the advisor initplan count returned
    to its pre-0013 value.

## 3. Read-only hosted inspection findings

The target project reference is `sfgoqejvbyrbboxluult` (Performance sportive).
The older reference from another project must not be used.

Read-only inspection found:

- 32 `public` tables with RLS enabled, plus the internal `app_private` role
  catalog table with RLS enabled.
- Six hosted migration-history records after applying local hosted patches
  0012, 0013 and 0014; the first three timestamped records still do not map
  one-to-one to the local numbered migration files.
- Two private Storage buckets: `institution-logos` and `training-programs`.
- No deployed Edge Functions.
- Security advisor findings: one `auth_leaked_password_protection` warning and
  one informational `app_private.role_permissions` RLS-without-policy finding.
  The latter is intentional in this design because the catalog is read through
  SECURITY DEFINER helpers, not direct client table access.
- Performance advisor findings: 36 foreign keys without covering indexes, 16
  RLS initialization-plan warnings, and 52 currently unused indexes. These are
  review items, not automatic deletion or index changes. Pre-existing unused
  indexes were not removed; the new `institutions.created_by` index is expected
  to become useful as institutions are created.
- The hosted `coach_notebook.institution_id` is NOT NULL and its existing notebook RLS is owner-only; no hosted notebook policy change is needed. The hosted project already has the platform/institution role helper model,
  including `profiles.platform_role` and the scoped permission overload.
- `app.create_institution` was missing before migration 0012; it now exists and
  is executable by `authenticated` only.
- The hosted creator-access trigger attempted a supervisor self-grant that
  conflicted with the self-grant constraint. Migration 0012 neutralized that
  trigger function and derives creator access from immutable
  `institutions.created_by`.

No application data rows were inserted or deleted. Migrations 0012–0014 changed
only functions, RLS policies, permission catalog configuration and one index.

## 4. Invitation delivery contract

The application uses Supabase Auth `auth.admin.inviteUserByEmail()` from the
secured `invitation-email` Edge Function. This project does not configure or add
Resend, Brevo, or another external SMTP provider. Actual delivery remains subject
to the current Supabase Auth email settings and limits. The Edge Functions have
not been deployed or live-tested.

## 5. Validation boundary

- Supabase static validator: 227/227 checks passed.
- General static validator: 44 passed, 1 skipped, 0 failed.
- Selected dependency-free Node tests: 103/103 passed.
- Full `npm ci` and production build could not run because the environment could
  not resolve `registry.npmjs.org` (`EAI_AGAIN`). Therefore the full test suite,
  Vite build, dependency audit, compiled `dist` and final deployable ZIP remain
  unverified in this environment.
- No local PostgreSQL parser/runtime was available for disposable-stack testing.
  Hosted SQL migrations 0012–0014 were executed and catalog-verified, but real
  JWT-based RLS behavior, Auth, Storage, Edge and Cloudflare behavior remains
  unverified.

Do not describe this package as production-ready until the blocked build and
live behavioral tests have passed.
