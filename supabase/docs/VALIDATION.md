# Validation — historical refresh 2026-12-01

> **HISTORICAL / NOT VERIFIED FOR THE NEW TARGET:** This document records the previous hosted project's state (inspected 2026-12-01) and was retargeted to `sfgoqejvbyrbboxluult` for reference only. The new project's live schema, data counts, RLS/RPC, owner session and migration ledger were **not verified**. Migration `0035` is local/additive and **not applied** to the new project. Do not use this document as a current production status.

## 1. Historical live Supabase verification (previous hosted project)

Project reference for navigation only: `sfgoqejvbyrbboxluult`. The checks below were performed on the **previous** hosted project, not on the new target.

| Check | Result |
|---|---|
| Migration ledger | 0001–0034 plus the two recorded historical auto-activation/rollback versions; verified on the previous project. Local 0035 is not applied to the new target |
| `app_role` | Exactly `platform_owner`, `director`, `admin`, `coach` |
| Supervisor objects | No Supervisor-named table, view, function, trigger or policy; no Supervisor enum label |
| Platform Owner | Fixed UUID/email; active; platform-wide institution scope |
| Role permissions | Platform Owner has `platform.institutions.write` and `platform.users.write`, but not `programs.write` |
| Institutions | 4 retained |
| Profiles | 2 retained |
| Memberships | 1 retained |
| Invitations | 1 retained |
| Audit log | 42 rows; 0034 owner-role reaffirmation generated one audit event |
| Test definitions / SUR20 barèmes | 16 / 8 retained |
| Expiry cron | Exactly one active hourly canonical job: `performance-sportive-expire-invitations` |
| Edge Functions | `invitation-email` v8, `invitation-expiry` v4, `membership-decision` v4, `account-management` v3 observed ACTIVE |

Migrations 0033 and 0034 were applied additively. No institutions, users, memberships, invitations, students, results, attendance or historical audit rows were deleted. Migration 0034 aborts rather than deleting any non-empty legacy access table or remapping a non-owner Supervisor membership/invitation.

## 2. Local validation in the repaired source package

| Command | Result |
|---|---|
| `node scripts/verify-static.mjs` | 48 passed, 1 skipped, 0 failed (49 checks) |
| `node supabase/tests/run-static-checks.mjs` | 311/311 passed |
| `node scripts/verify-release-assets.mjs` | 9/9 passed |
| `node --check dist/assets/index-reconciled-20261201.js` | PASS |
| Local static HTTP smoke check | HTML, JS, CSS, manifest and service worker all returned HTTP 200 |
| `node --test tests/*.test.js` | 164 passed; 6 test files/cases could not start because `jszip` and `@supabase/supabase-js` are absent from this runtime |
| `npm ci` / Vite build | Not completed: package installation timed out; no clean Vite build claimed |
| Browser E2E | Not completed: local browser request blocked by `ERR_BLOCKED_BY_ADMINISTRATOR` |

The production JS bundle was patched to mirror the verified source changes and passed Node syntax and asset checks. This is not a substitute for a clean dependency install and fresh Vite build.

## 3. Remaining production checks

- Deploy the repaired ZIP to GitHub/Cloudflare Worker `performance-sportive` and verify the exact live URL.
- Complete a real browser login and invitation/membership workflow after deployment.
- Run two-institution RLS tests with real JWTs, Storage object policy tests and Edge Function CORS checks.
- Enable Supabase Auth leaked-password protection; the current advisor still reports it disabled.
- Complete a backup/recovery rehearsal and monitor the canonical invitation expiry cron.

## 4. Important installation warning

`MASTER_SETUP.sql` is for a NEW, EMPTY disposable project only. Never run it against the populated production database. The original hosted SQL bodies for migrations 0021/0022 and two auto-activation/rollback ledger entries are not exposed by Supabase metadata; the local source is documented as reconstructed in `MIGRATION_ORDER.md`.
