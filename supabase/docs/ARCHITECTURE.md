# Architecture — historical reconciled state (2026-12-01)

> **HISTORICAL / NOT VERIFIED FOR THE NEW TARGET:** This document records the previous hosted project's state (inspected 2026-12-01) and was retargeted to `sfgoqejvbyrbboxluult` for reference only. The new project's live schema, data counts, RLS/RPC, owner session and migration ledger were **not verified**. Migration `0035` is local/additive and **not applied** to the new project. Do not use this document as a current production status.

This document describes the current PERFORMANCE SPORTIVE application model and the Supabase state inspected on 2026-12-01. Historical migrations may contain earlier role transitions; those are not the active authorization model.

## 1. Design principles

1. Institution isolation is enforced by PostgreSQL RLS and SECURITY DEFINER helpers; browser permissions are a usability guard, not the security boundary.
2. No broad client grants, no direct client membership/invitation writes, no client audit writes, and no direct result DELETE policy.
3. Missing auth context, inactive account, or inactive institutional membership fails closed.
4. Historical results, attendance, audit events, status changes and archives are preserved. No schema repair may reset or truncate user data.
5. Results keep their exact BARÈME system/version/gender/snapshot; newer scales never rewrite historical marks.
6. The hosted database is multi-tenant: one Platform Owner controls the platform and each institution has its own Director/Admin/Coach membership scope.

## 2. Schemas

| Schema | Purpose | Client boundary |
|---|---|---|
| `public` | Application tables, enums, audit and archives | RLS per table and operation |
| `app` | SECURITY DEFINER RPC entry points | Only approved RPC execution is exposed to authenticated callers |
| `app_private` | Authorization helpers and permission catalog | Internal; `role_permissions` has RLS enabled and no client policies |
| `extensions` | Cryptographic extension functions | Used only by secured database code |
| `storage` | Private institution logo and training-program buckets | Institution-scoped object policies |

All SECURITY DEFINER functions use a pinned empty `search_path` and qualified object names.

## 3. Identity and institution scope

The only active roles are `platform_owner`, `director`, `admin`, and `coach`.

- `platform_owner` is bound to the exact Auth identity `ayoubmalleh772@gmail.com` and UUID `daf76198-448d-43c9-924a-6445178d429a`.
- The Platform Owner receives all institution IDs from `app_private.accessible_institution_ids()` when the exact owner identity is active. There is no active explicit-access table or Supervisor grant table in the hosted schema.
- Director/Admin/Coach users receive only institutions where they have an active `institution_memberships` row.
- `profiles.account_status` must equal `active`; an active institutional membership is also required for institution roles.
- `app.my_context()` returns the effective role, active state, institution IDs and permissions. The database result is authoritative.

## 4. Authorization flow

```text
Supabase Auth JWT
  -> auth.uid()
  -> exact Platform Owner profile OR active institution_memberships
  -> app_private.current_role() / is_active_user()
  -> accessible_institution_ids() / can_access_institution()
  -> role_for_institution() / has_permission()
  -> RLS policy or SECURITY DEFINER RPC
  -> audit trigger / append-only history
```

The Platform Owner has platform permissions for institutions, users, invitations and metadata audit. `programs.write` is intentionally limited to Director/Admin. Coach permissions remain limited to their approved operational work, Hooper, attendance, sessions, audit read and private notebook, plus institution-scoped conversations.

## 5. Direct DML vs RPC

| Path | Used for | Reason |
|---|---|---|
| Direct RLS DML | Scoped student, result, attendance, session, Hooper, measurement, program and notebook operations | RLS and role permissions enforce scope |
| SECURITY DEFINER RPC | Invitations, invitation acceptance/resend/cancel, membership approval/rejection, institution creation, status transitions, deletion/archive workflows, BARÈME activation and context | Atomicity, token secrecy, attribution and archive writes cannot be bypassed |
| Triggers | Audit, result status history, lineage checks, immutability and append-only guards | Applies regardless of the authenticated write path |

## 6. Domain groups

- Platform identity: institutions, profiles, memberships, invitations and invitation events.
- Institution configuration: sections, years, tests, SUR20/legacy BARÈME, students, notes and test cancellations.
- Records: results, status history, attendance, sessions, rehabilitation markers, Hooper and measurements.
- Communication/files: conversations, participants, messages/read receipts, programs, logo history and private coach notebook.
- Audit/retention: audit log, year/program deletion archives and BARÈME cleanup log.
- Storage: private institution logos and training-program documents.

## 7. Edge Functions

- `invitation-email` uses Supabase Auth's built-in `inviteUserByEmail`; for an already-registered Auth account it sends a passwordless sign-in link with `shouldCreateUser: false`. Failed delivery cancels the just-created/rotated invitation token. No external SMTP provider is used.
- `invitation-expiry` exposes the audited seven-day expiry RPC for the Platform Owner; a restricted hourly `pg_cron` job also invokes `app_private.expire_invitations_scheduled()` (one canonical active job).
- `membership-decision` reports a persisted membership decision honestly; it does not claim an email notification was sent.
- `account-management` is restricted to the fixed Platform Owner identity and uses Auth Admin only server-side.

The service-role key exists only in Edge Function server environment variables; it must never be embedded in frontend build variables or the ZIP.

## 8. Verification boundary

The live catalog, migration ledger, Edge Function versions, role catalog, cron jobs and Supabase advisors were inspected on 2026-12-01. This does not substitute for a real browser login/E2E test or a clean-room migration replay. See `../OPENING_AND_DEPLOYMENT_REPAIR_2026-12-01.md` and `VALIDATION.md`.
