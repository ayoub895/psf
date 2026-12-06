# Security guide — historical reconciled state (2026-12-01)

> **HISTORICAL / NOT VERIFIED FOR THE NEW TARGET:** This document records the previous hosted project's state (inspected 2026-12-01) and was retargeted to `sfgoqejvbyrbboxluult` for reference only. The new project's live schema, data counts, RLS/RPC, owner session and migration ledger were **not verified**. Migration `0035` is local/additive and **not applied** to the new project. Do not use this document as a current production status.

## 1. Boundaries

- RLS and SECURITY DEFINER functions are the authorization boundary; client checks only mirror the server model.
- `profiles` has no institution ID. Institution roles are attached through `institution_memberships`.
- The fixed Platform Owner identity (`ayoubmalleh772@gmail.com`, UUID `daf76198-448d-43c9-924a-6445178d429a`) receives all institution IDs while active. Other users require an active membership in each institution they access.
- The active role catalog is `platform_owner`, `director`, `admin`, `coach`. There is no active Supervisor role, Supervisor grant table, compatibility view or Supervisor RPC in the inspected hosted database.
- Pending/rejected memberships and non-active account statuses fail closed.
- `app_private.role_permissions` is internal: RLS is enabled and intentionally has no client-facing policy.

## 2. Sensitive tables

| Surface | Rule |
|---|---|
| `coach_notebook` | Owner-only access; private notebook text is excluded from audit capture |
| `results`, `result_status_history` | Institution-scoped; status history append-only |
| `sur20_barmes`, `legacy_barmes` | Versioned and scoped; results keep exact snapshots |
| `audit_log` | Append-only; client cannot write; Platform Owner receives metadata-only platform audit through `app.platform_owner_audit` |
| `invitations` | Raw token is never stored; client cannot read token hash; email identity/verification is checked during acceptance |
| Storage | Private buckets, institution UUID path prefix; no public read and no client program-object DELETE policy |

## 3. SECURITY DEFINER hygiene

Functions pin `search_path = ''`, fully qualify table/type names, and derive identity from `auth.uid()`. Sensitive invitation, membership, account, deletion and institution-creation workflows use audited RPCs rather than broad client table grants.

## 4. Secrets

- Frontend may contain only the Supabase URL and public publishable/anon key.
- `SUPABASE_SERVICE_ROLE_KEY` must be server-only and never start with `VITE_`.
- `.env` is excluded from the distributable; `.env.example` contains placeholders. `.env.production` may contain the public publishable key only.
- No external SMTP provider is configured or required by this project.

## 5. Remaining security observations

- Supabase Auth leaked-password protection was observed disabled on 2026-12-01. Enable it in Auth settings before public production use.
- The `app_private.role_permissions` RLS-without-policy advisory is intentional for this private table.
- A real browser-based JWT/RLS/Storage penetration test was not completed in this runtime; follow `VALIDATION.md` after deployment.
