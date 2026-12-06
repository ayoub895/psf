# 03 — Legacy Supabase Artifacts Analysis

Date: 2026-11-22  
Method: read-only historical review. No files edited, no Supabase connection, no SQL execution, no deployment, no secret use. Historical files are evidence only, not authority for the new implementation.

## 1. Authority hierarchy

Current local-preparation authority: `README.md` and `LOCAL_PREPARATION_ADDENDUM_2026-11-22.md`.

Key facts:
- Running app remains local-first/browser localStorage (`README.md:7`, addendum 12-14).
- No SQL from any 001-004/quarantine file has been executed (`README.md:82`, addendum 15-16).
- No remote verification, email delivery, deployment, or external account change (addendum 17-27).
- Target reference: `sfgoqejvbyrbboxluult` / `https://sfgoqejvbyrbboxluult.supabase.co` (addendum 29-34).
- Later addendum resolves `manager → director` despite stale `README.md:19`.

## 2. Complete inventory of old Supabase-related files

### Root Markdown reports (all under MASTER)
`README.md`, `LOCAL_PREPARATION_ADDENDUM_2026-11-22.md`, `FINAL_VERIFIED_PACKAGE_REPORT_2026-11-22.md`, `IMPLEMENTATION_BASELINE_2026-11-21.md`, `IMPLEMENTATION_PLAN_2026-11-21.md`, `IMPLEMENTATION_FINAL_REPORT_2026-11-21.md`, `MASTER_PROJECT_STATUS.md`, `MASTER_PROJECT_FINAL_STATUS.md`, `CLEANUP_MASTER_REPORT.md`, `CLEANUP_QUARANTINE_REPORT.md`, `QUARANTINE_OPERATION_REPORT.md`, `FINAL_QUARANTINE_REPORT.md`, `FINAL_COMPLIANCE_REPORT.md`, `GLOBAL_DISCOVERY_REPORT.md`, `DUPLICATE_FILES_REPORT.md`, `INCOMPLETE_PROJECTS_REPORT.md`, `APPLICATION_FILES_INVENTORY.md`. Also `Sport-Performance-REAL-PRODUCTION.zip`.

### `database/`
- `migrations/001_performance_sportive_additive.sql`
- `migrations/002_role_model_sur20_features.sql`
- `migrations/003_consolidated_supabase_preparation.sql`
- `migrations/004_role_invitation_status_retention_addendum.sql`
- `migrations/README.md`
- `migrations/002_STAGING_NOTES.md`
- `migrations/003_CONSOLIDATED_NOTES.md`
- `migrations/004_ROLE_INVITATION_STATUS_RETENTION_NOTES.md`
- `supabase/schema.sql`
- `sql-reviews/V5_REVIEW_REPORT.md`, `sql-reviews/V6_REVIEW_REPORT.md`
- `test-scenarios/V6_READ_ONLY_SCHEMA_DIAGNOSTICS.sql`, `test-scenarios/V6_TEST_SCENARIOS_REPORT.md`

### Quarantine (`CLEANUP-QUARANTINE/2026-11-21/`)
- `MANIFEST_2026-11-21.md`
- `conflicting-sql-documents/SUPABASE_MIGRATION.sql`
- `conflicting-sql-documents/nested-supabase-schema.sql`
- `conflicting-sql-documents/V6_TEST_SCENARIOS_CORRECTED.sql`
- `legacy-src-services/src-services/*.js` — 12 dormant legacy services
- `dormant-duplicates/*`, `legacy-duplicate-assets/application-assets/*`

Manifest records preservation, no execution, documentation-only status (`MANIFEST:3,18-24`).

### Cloudflare
- `configuration/wrangler.jsonc:1-12` — authoritative, preparation-only, static assets from `./dist`, name `sport-performance`, compatibility date `2026-11-09`, SPA fallback, no worker entry.
- `configuration/wrangler.toml:1-26` — fully commented, `HISTORICAL / DISABLED`, references non-existent `src/worker.js`.
- `deployment/` — empty. No deployment occurred.

### Application Supabase surfaces
- `src/lib/supabaseClient.js` — unused by running app; fail-closed; placeholders.
- `.env`, `.env.example` — placeholder-only.
- `scripts/verify-static.mjs` — 39 checks incl. env/reference/no-service-role guards.

## 3. Historical migration analysis

### `database/supabase/schema.sql`
Original nine-table baseline: `institutions`, `profiles`, `students`, `attendance`, `tests`, `test_results`, `sessions`, `coach_notes`, `audit_log` (lines 4-96). Problems: `profiles.institution_id NOT NULL` with only admin/coach; CASCADE-heavy FKs; broad `FOR ALL` admin policies; members allowed to insert audit rows (167-168); file itself says needs security review (170-171). Do not copy.

### `001_performance_sportive_additive.sql`
Additive domain migration with BARÈME/conversation/program structures. Problems: broad `FOR ALL` manager/admin policies; coach/member writes beyond approved model; result DELETE via `FOR ALL`; extensive CASCADE; stacked audit triggers; permissive policy names later dropped. Historical only (`README.md:80`).

### `002_role_model_sur20_features.sql`
Header `LOCAL PREPARATION ONLY — NOT EXECUTED` (2-11). Roles/helpers (44-112); nullable `profiles.institution_id` for supervisors (59); explicit supervisor grants (79-88); years/SUR20/BARÈME/cancellation/bulk RPC (~451, 771); stale policy drops (1025-1033). No service-role/RLS-disable/deletion (1540). Problems: stacked audit triggers retained; bulk RPC blank raw path simply `continue`s; old role semantics unresolved at that time.

### `003_consolidated_supabase_preparation.sql`
`ps3_` consolidated preparation. SUR20 constraints 231-240; `barme_rows` 242-253; years/sessions/Hooper 374-413; helpers 640-799; supervisor derives only from role (652-654); storage path helper `ps_path_institution_id` uses `split_part(name,'/',1)` (744-756); policies `TO authenticated` with stale names dropped; one final audit guard `ps3_audit_append_only()` (2424-2444); redacted supervisor audit view (2447-2457); bootstrap disabled (106-114, 2086-2095). Storage 1936-2050: two private buckets `institution-logos`, `training-programs`; **exactly seven policies** — four logo SELECT/INSERT/UPDATE/DELETE, three program SELECT/INSERT/UPDATE, no program DELETE. Addendum 99-102 confirms seven (corrects earlier “eight”).

### `004_role_invitation_status_retention_addendum.sql`
`LOCAL PREPARATION ONLY — NOT EXECUTED` (5-12); new reference 14-15, no key 16-17. Four roles + manager normalization (58-77); profile metadata and default active membership (89-104); 16-row invitation matrix (supervisor→director/admin/coach, director→admin/coach, admin→coach, coach→none); hashed tokens `gen_random_bytes(24)` hex, plaintext once, SHA-256 hex stored; result status constraints 521-533; append-only history 535+; `ps4_eligible_results` excludes pending/exempt/excluded; retention archives `ps4_year_deletion_archive`, `ps4_program_deletion_archive`, `audit_preserved`; adult-only BMI; Hooper pain 7 `very severe`; fail-closed membership trigger 799-825 excluding invitations/memberships; honest note that 003 SELECT policies remain unnarrowed and replacement template is `NOT INSTALLED` (957-977).

Critical unresolved historical inconsistency: 002 allows true supervisor `institution_id = NULL`, while 004 `ps4_memberships.institution_id NOT NULL` plus `ps4_review_membership()` requiring both supervisor role and active-membership gating may block the supervisor review path. Not executed or verified; must not be copied.

## 4. Approved decisions (confirmed through addendum/source)

1. Four roles only; manager normalized to director with metadata.
2. Supervisor platform-only; no implicit institution access; explicit grants + override required.
3. Director full management incl. years/SUR20/programs/cancellation; admin operational + bulk, no years/cancellation; coach institutional read-only plus Hooper/attendance writes and private notebook.
4. Invitation authority matrix as above.
5. Membership pending/active/rejected; pending/rejected no permission; acceptance creates pending; supervisor-only approval/rejection.
6. Result statuses pending/performed/exempt; append-only history; pending/exempt/excluded never zeroed or counted.
7. Adult-only BMI (18+); minors numeric BMI with no category; Hooper pain 7 `very severe` / `شديد جداً`.
8. Rehab: five consecutive absences trigger `إعادة التأهيل`; marker remains for exactly two attended sessions; history preserved.
9. Retention: program/year/cancellation history preserved; no hard-delete policy; no storage-object removal; deletion-request archives with linked counts.
10. Coach notebook owner-only with no insert/update/delete policies for others.

## 5. Secrets and references

No actual secret found. `application/.env:1-4` and `.env.example:1-4` contain new URL and `REPLACE_WITH_SUPABASE_ANON_KEY` only. `supabaseClient.js` never reports authenticated/connected from env vars; no service-role path. Verifier checks new reference/placeholder, old-reference absence in active files, no live-looking key (196-247).

The obsolete reference (redacted in this package copy) appears as an actual historical value only in `CLEANUP-QUARANTINE/.../SUPABASE_MIGRATION.sql:4,271`. It also appears in negative/provenance statements in `FINAL_VERIFIED_PACKAGE_REPORT_2026-11-22.md:40`, the ZIP copy, and the pre-change backup copy. No current `dist` asset contains it.

New reference appears in `.env`, `.env.example`, application READMEs, `dist/assets/index-CzTiKAq6.js`, verifier, addendum, package report, and 004 docs/backup copies — as a non-secret placeholder artifact only.

Quarantined `legacy-src-services/*.js` use separate `sp_*` localStorage keys and older imports; no active app imports; no live secret found.

## 6. Historical patterns that must not be copied

1. Broad `FOR ALL` policies from schema.sql/001.
2. Coach/member writes outside approved exceptions.
3. Result DELETE via `FOR ALL`.
4. CASCADE-heavy FKs erasing history.
5. Member audit insertion.
6. Stacked audit triggers (003 corrected to one).
7. Service-role bypass where `auth.uid() IS NULL` allowed.
8. V6 vocabulary and public/authenticated `institution-assets` storage.
9. Unnarrowed 003 SELECT policies OR-combining with 004; replacement template not installed.
10. 004 supervisor/membership contradiction.
11. Browser-side permissions as security boundary.
12. Application-local auth primitives (salted SHA-256, hardcoded demo password, Math.random token fallback).
13. Quarantined conflicting SQL.

Positive patterns to preserve: RLS never disabled; policies `TO authenticated`; private buckets with DB-enforced institution path prefix; hashed invitation tokens; no service-role/key/bootstrap enablement; owner-only coach notebook.

## 7. Storage and Cloudflare facts

Prepared SQL storage: two private buckets, seven policies, no program DELETE, object path `<institution_uuid>/<filename>`. Running app uses data URLs in localStorage; no storage objects exist remotely; no policy behavior verified. Cloudflare `wrangler.jsonc` authoritative local static config; `wrangler.toml` disabled; no deployment.

## 8. Historical-report assessment

- `IMPLEMENTATION_FINAL_REPORT_2026-11-21.md`: 71 tests, 24/24 static checks, build OK, 0 prod vulns; explicitly local review build, not production-ready.
- `MASTER_PROJECT_STATUS.md` / `MASTER_PROJECT_FINAL_STATUS.md`: stale role model with distinct manager; not authority.
- `FINAL_COMPLIANCE_REPORT.md`: “VERIFIED AND TESTED” language for code inspection only; superseded.
- `FINAL_VERIFIED_PACKAGE_REPORT_2026-11-22.md`: no remote change/verification; “PREPARED FOR REMOTE DEPLOYMENT” means local prep. ZIP excludes recorded at 44-48.
- Cleanup/quarantine reports: preservation, no deletion, no deployment, quarantined SQL unsafe to execute.
- Discovery/duplicate/incomplete reports: provenance only; stale paths/counts.
- V5/V6 review reports: code inspection only, different vocabulary/semantics; not authority.
- V6 diagnostics read-only; quarantined V6 tests claim read-only but create helpers/data; report contradictions about DELETE and “Pass” labels; treat as structural artifacts only.

## 9. Unverified remote items (from addendum 134-151)

SQL parse/execution/idempotency/catalog diffs; two-institution RLS isolation; supervisor access and audit redaction; Auth invite/TTL/resend/cancel/single-use/approval/rejection; live status transitions/history; deletion archives under privileged attempts; private storage policies and object paths; edge headers/CORS/CSP; backup/recovery; monitoring; email delivery; Cloudflare deployment/account changes. Older README 86-95 lists additionally: incomplete result handling, ambiguous legacy BARÈME values, permanent program retention, permanent year deletion/history policy, absence-reason qualification for rehab trigger.

## 10. Conclusion

Application remains a local-first review build. No Supabase project connected; no SQL executed; no RLS/Auth/Storage/edge/backup/deployment remotely verified. 003 is the consolidated preparation artifact; 004 is additive but has a supervisor/membership inconsistency and uninstalled policy template. No actual secrets found. Nothing supports a production-readiness claim.
