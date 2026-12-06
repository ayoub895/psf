# Setup guide — historical reference (previous hosted project)

> **HISTORICAL / NOT VERIFIED FOR THE NEW TARGET:** This document records the previous hosted project's state (inspected 2026-12-01) and was retargeted to `sfgoqejvbyrbboxluult` for reference only. The new project's live schema, data counts, RLS/RPC, owner session and migration ledger were **not verified**. Migration `0035` is local/additive and **not applied** to the new project. Do not use this document as a current production status.

Status: **HISTORICAL — migrations 0030–0034 were applied/verified on the previous hosted project; the new target is not set up or verified, and migration 0035 is not applied. Cloudflare not deployed.**

## 1. Environment variables

The frontend uses the current Supabase project URL and public publishable/anon key only:

```text
VITE_SUPABASE_URL=https://sfgoqejvbyrbboxluult.supabase.co
VITE_SUPABASE_ANON_KEY=REPLACE_WITH_PUBLIC_PUBLISHABLE_OR_ANON_KEY
```

Never place `SUPABASE_SERVICE_ROLE_KEY` or `sb_secret_*` in frontend variables, source code or the ZIP. `.env` secrets are excluded from the distributable; `.env.production` contains only the public key.

## 2. Database

- Existing production project: `sfgoqejvbyrbboxluult`.
- It contains retained institutions, profiles, memberships, invitations, audit events, tests and barèmes. Never reset it or run `MASTER_SETUP.sql` against it.
- Migrations 0033–0034 were applied additively: duplicate expiry cron removed; Supervisor compatibility objects removed; Platform Owner helpers and role constraints aligned.
- Live roles: `platform_owner`, `director`, `admin`, `coach`. Platform Owner is the exact fixed identity and receives all institutions; other users require active institution membership.
- Original SQL bodies for hosted 0021/0022 and the two auto-activation/rollback ledger entries are not available through the migration ledger. See `MIGRATION_ORDER.md` before preparing any new clean installation.

## 3. Auth and invitations

- Enable email sign-in and configure the invitation/magic-link redirect to the application. Invitation acceptance validates the Auth-link session and matching email; it does not wait for email-confirmation status or Platform Owner approval.
- Invitations use Supabase Auth built-in `inviteUserByEmail()` for new accounts. Existing Auth users receive a passwordless link with `shouldCreateUser: false`; no duplicate Auth user is created.
- Failed invitation create/resend delivery cancels the new/rotated token. No external SMTP provider (Resend/Brevo/etc.) is configured.
- Acceptance creates a `pending` membership; only the fixed Platform Owner approves/rejects it.
- Invitations expire after seven days. One canonical hourly `pg_cron` expiry job is active.
- Supabase Auth leaked-password protection remains disabled; enable it in Auth dashboard settings.

## 4. Storage

Two private buckets: `institution-logos` (2 MiB, images) and `training-programs` (8 MiB, PDF/DOC/DOCX). Object names start with the institution UUID and `/`. Seven object policies remain; no client `DELETE` policy exists for training programs.

## 5. Edge Functions

Observed active versions: `invitation-email` v8, `invitation-expiry` v4, `membership-decision` v4, `account-management` v3. Local invitation-email/shared source was aligned with the deployed existing-user magic-link and failure-cleanup behavior. No redeployment occurred in this repair pass.

## 6. Hosting

- Use Cloudflare **Workers** with Static Assets, not Pages.
- Worker name: `performance-sportive`.
- Confirmed origin: `https://performance-sportive.ayoubmalleh772.workers.dev`.
- Root `wrangler.jsonc` is the active deployment config and serves `./dist` with SPA fallback. Do not deploy the historical reference config.
- Cloudflare deployment and live URL verification remain pending.
