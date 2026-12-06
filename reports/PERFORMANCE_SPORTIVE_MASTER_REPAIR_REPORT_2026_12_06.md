# PERFORMANCE SPORTIVE — MASTER REPAIR REPORT (2026-12-06)

## 1. Scope and compliance

- Work performed only inside `C:\Users\Admin\Documents\Default Project\tadrib-appjet-source\P.S.F\P.S.F 00`.
- A timestamped source backup was created **before** any edit at
  `C:\Users\Admin\AppData\Local\Temp\opencode\performance-sportive-pre-master-repair-20261206-155455` (206 files: `src`, `supabase`, `tests`, `scripts`, `public` and root config files; `node_modules`/`dist`/archives excluded by design).
- No live Supabase SQL was executed, no hosted migration was applied, nothing was pushed to GitHub and nothing was deployed. New migrations 0043–0046 are prepared locally only (see §9 manual steps).
- The two owner-approved exceptions were honored:
  - **Issue 3 (Platform Owner permissions): unchanged.** `PERMISSIONS` for `platform_owner`, PO-related RLS policies, PO Edge Functions and PO administration UI were not modified.
  - **Issue 7 (BMI age classification): unchanged.** `ageFromBirthDate`, `bmiClassification` cut-offs and historical-measurement classification behavior were not modified.

## 2. Decision per issue (1–20)

| # | Issue | Decision | Outcome |
|---|-------|----------|---------|
| 1 | `dbAdapter.toRemote()` mapping | FIXED | `toRemote` now resolves the domain source key (explicit `config.to`, then snake→camel, then exact column) **before** the presence check, and is exported for tests. `fromRemote` also trims Postgres `HH:MM:SS` times to `HH:MM`. New tests cover attendance/session/message mapping. |
| 2 | Non-atomic multi-domain save | FIXED (compensated saga, honestly not a DB transaction) | `persistMutations` is now journaled: preflight checks run before any write; completed domains roll back in reverse (delete inserts, restore updates/deletes, remove fresh uploads); RPC-managed permanent deletes are flagged irreversible and reported as partial. `AppContext.mutate` reloads the authoritative snapshot after any persistence failure (`storage_partial`). No claim of a single DB transaction is made. |
| 3 | Platform Owner permissions | **EXCEPTION — UNCHANGED** | No permission, policy, Edge Function or PO UI was altered. |
| 4 | General analysis contracts | FIXED | `bucket.key`, `row.eligible`, `nonQuarterScores`, top-level `direction` (+ `directionByGender`, `protocolSource` from `analysis.js`), section averages stay `null` instead of invented `0`; export datasets consume the same fields. |
| 5 | `listStudents` section/status filters | FIXED | `listStudents(db, institutionId, { includeArchived, sectionId, status })` now honors all three. Analysis individual selector and BMI export section filtering are corrected. |
| 6 | Pending memberships | FIXED | `PlatformInvitationsPage` now lists legacy pending members (`pendingMembersForActor`) with Approve/Reject (reason required for reject) wired through `manageInvitation` to domain/RPC. New invitations still activate immediately. |
| 7 | BMI age classification | **EXCEPTION — UNCHANGED** | No age/classification behavior was modified. Only the category *names* were aligned (issue 8). |
| 8 | BMI category names JS vs SQL | FIXED | Canonical writes are `obesity_i/ii/iii` (JS contract). New migration `0043` extends the DB check to accept them while retaining `obesity_1/2/3` for historical rows. No measurement rows were rewritten. |
| 9 | Message editing | FIXED | `edited_at` is persisted (adapter mapping fixed), UI shows the edited marker, edits bump conversation activity (domain `updatedAt` + `conversationsFor` activity sort; DB trigger in migration `0044`). Adapter no longer tries to UPDATE `conversations.updated_at` directly. |
| 10 | Media / voice / calls | IMPLEMENTED (with infra caveat) | Attachments (image/video/audio ≤25 MB) via file picker, voice recording via `MediaRecorder`, playback in bubbles, private `conversation-media` bucket + RLS (migration `0045`). 1:1 audio/video calls over Supabase Realtime broadcast signaling + `RTCPeerConnection` (STUN). **Reliable production calls still need a TURN server** — not configured; group calls intentionally unsupported in UI. CSP/permissions updated (`microphone=(self), camera=(self)`, `media-src` for signed media). |
| 11 | Default demo password on invite acceptance | FIXED | `acceptInvitation` rejects missing/<6-char passwords (`password_weak`); the login invite form requires a recipient-chosen password in both modes. No fallback to `Demo1234` remains in the acceptance path. (Seeded *demo login* accounts are unchanged and only exist in explicit local-demo mode; production config errors block demo mode.) |
| 12 | `saveAttendance` silent skips / note truncation | FIXED | Out-of-scope students abort the batch with `student_scope`; notes >2000 chars abort with `note_too_long` instead of truncating; page maps `minutes_late`/`training_year`/`absence_reason` codes correctly and caps input at 2000. Legacy `ordinary` handling unchanged. |
| 13 | Signed URLs expiring | FIXED | Program View/Download mint a fresh signed URL on click (`ProgramsPage.openProgram`); snapshot `dataUrl` is no longer relied upon. Conversation media/avatar URLs use 1-hour signed URLs at load. |
| 14 | User avatars | IMPLEMENTED | `avatars` bucket + policies + `app.set_my_avatar` RPC (migration `0046`); Settings avatar upload (PNG/JPG/WEBP ≤2 MB); snapshot maps `avatar_path` → signed `avatarUrl`; initials fallback preserved. |
| 15 | Realtime | HARDENED | Institution filters added to hides subscriptions; publication coverage is ensured idempotently by migrations 0042/0045. Live delivery still requires the hosted publication — manual verification step listed in §9. |
| 16 | Hardcoded French password strings | FIXED | All password-change strings moved to i18n keys (`settings.password*`, `settings.newPassword`, `settings.confirmPassword`, `settings.changePassword`) in ar/fr/en; Donut “total” and BMI “Age/BMI” headers translated too. |
| 17 | Results status prompt cancel | FIXED | `window.prompt` cancel (`null`) aborts with no mutation; an empty reason is rejected. Status changes only after confirmation with a reason. |
| 18 | BMI export double toast | FIXED | `exportBmi` no longer swallows errors or toasts internally; `ExportMenu` alone reports exactly one success or one error. |
| 19 | Unknown routes | FIXED | New `NotFoundPage` (404) with back-to-dashboard action; unknown hashes no longer silently open the dashboard. Permission-denied known pages still fall back safely. |
| 20 | Dead code / docs | FIXED (conservative) | Removed only verified-unused code (see §4). Updated hand-written TS types to the 0001–0046 schema surface and refreshed stale README migration-range statements. |

## 3. Changed files

Modified:

- `src/lib/supabase/dbAdapter.js` — `toRemote`/`fromRemote` fixes, message attachment columns, signed media/avatar URLs, saga journal + `rollbackCompleted`, `uploadConversationMedia`, derived-row journaling.
- `src/context/AppContext.jsx` — reload authoritative snapshot after persistence failure; `storage_partial` reporting.
- `src/lib/db.js` — `listStudents` filters; invitation password requirement; `saveAttendance` scope/note errors; message attachments (`sendMessage` 5th arg, validators), edit activity bump, conversation activity sort.
- `src/lib/analysis.js` — `directionByGender`, `protocolSource` on the analysis contract.
- `src/pages/AnalysisPage.jsx` — field-contract fixes, no invented zero, BMI export error propagation, dead `ComingSoon` removed.
- `src/lib/export/datasets.js` — `eligible`/`bucket.key` consumption.
- `src/pages/AttendancePage.jsx` — error-code mapping, note `maxLength`.
- `src/pages/ResultsPage.jsx` — prompt cancel/required-reason guard.
- `src/pages/PlatformInvitationsPage.jsx` — legacy pending approve/reject card.
- `src/pages/ProgramsPage.jsx` — on-demand signed URLs.
- `src/pages/LoginPage.jsx` — invite password always required, no default fallback.
- `src/pages/SettingsPage.jsx` — translated password strings, avatar upload card.
- `src/pages/ConversationsPage.jsx` — attachments, voice recording, 1:1 calls, realtime filters.
- `src/pages/DashboardPage.jsx`, `src/pages/ReportsPage.jsx` — Donut `totalLabel`.
- `src/components/charts.jsx` — Donut `totalLabel` prop (no hardcoded English).
- `src/lib/reports.js` — translated BMI headers (section filtering now honored via `listStudents`).
- `src/App.jsx` — 404 routing for unknown pages.
- `src/lib/i18n.js` — new keys (404, avatar, password, media/call, error details, `bmi.age`).
- `src/lib/supabaseClient.js` — removed dead `getCurrentInstitutionId/getCurrentRole/withInstitutionScope` helpers (verified no callers in `src`/`tests`/`scripts`).
- `src/lib/permissions.js` — removed unused `isReadOnlyRole` helper only; **PO permissions untouched**.
- `src/lib/supabase/types.ts` — schema surface updated through migration 0046 + profile avatar fields.
- `src/styles.css` — chat media/call panel styles, compose wrapping.
- `public/_headers` — CSP `media-src`, camera/microphone `(self)`, Supabase image origins.
- `supabase/README.md`, `supabase/CURRENT_STATUS.md` — migration range/status refreshed.
- `supabase/MASTER_SETUP.sql` — regenerated (now embeds 0001–0046).
- `scripts/verify-static.mjs` — approval-queue check updated for legacy-pending UI.
- `supabase/tests/run-static-checks.mjs` — RPC site count 28→26 after dead-helper removal; `_shared/http.ts` replaced by `server.ts` in distributable scan list.
- `tests/supabase-rpc-schema.test.js` — expected counts/assertions updated for the intentional removals above.

Created:

- `src/pages/NotFoundPage.jsx`
- `tests/master-repair-2026-12-06.test.js` (8 tests)
- `supabase/migrations/20261206050000_0043_bmi_category_contract.sql`
- `supabase/migrations/20261206060000_0044_message_edit_touch_conversation.sql`
- `supabase/migrations/20261206070000_0045_conversation_media.sql`
- `supabase/migrations/20261206080000_0046_avatar_support.sql`
- `reports/PERFORMANCE_SPORTIVE_MASTER_REPAIR_REPORT_2026_12_06.md` (this file)
- `reports/PERFORMANCE_SPORTIVE_FINAL_VALIDATION.md`

## 4. Deleted files (verified unused first)

- `supabase/functions/_shared/http.ts` — placeholder `json/notImplemented` helpers with zero imports in `src`, `tests`, `scripts` or other Edge Functions (the live shared module is `_shared/server.ts`, kept). The static-check distributable list now scans `server.ts` instead.
- In-code dead code only (no other files deleted): `AnalysisPage.ComingSoon`, `supabaseClient` scope helpers, `permissions.isReadOnlyRole`, `dbAdapter.camelToSnake` (superseded by correct snake→camel resolution).

No data files, migrations, reports, ZIPs or production assets were deleted.

## 5. New SQL migrations (prepared, NOT applied)

| Migration | Purpose | Destructive? |
|---|---|---|
| `0043_bmi_category_contract.sql` | Accept canonical `obesity_i/ii/iii` alongside legacy `obesity_1/2/3` | No — constraint widening only |
| `0044_message_edit_touch_conversation.sql` | Trigger refreshing `conversations.updated_at` on message edit | No |
| `0045_conversation_media.sql` | Attachment columns + private `conversation-media` bucket/policies + realtime ensure | No |
| `0046_avatar_support.sql` | Private `avatars` bucket/policies + `app.set_my_avatar` RPC | No |

`MASTER_SETUP.sql` was regenerated with `npm run build:supabase-package` and now embeds the full 0001–0046 chain. It remains a clean-install file for a **new empty** project only.

## 6. Test results (actually executed in this pass)

| Command | Result |
|---|---|
| `node --test tests/master-repair-2026-12-06.test.js` | 8/8 passed |
| `npm test` | **252/252 passed, 0 failed** (244 pre-existing + 8 new) |
| `npm run verify:static` | **33/33 passed** |
| `npm run test:supabase` | **349/349 passed** |
| `npm run build` | **Completed** (Vite; only the pre-existing >500 kB chunk-size warnings) |
| `npm run build:supabase-package` | Regenerated `MASTER_SETUP.sql` through 0046 |

Three pre-existing assertions were updated to match intentional issue-20 removals (dead `my_context` helpers: RPC count 5→3 in the schema test and 28→26 in the Supabase static checks; invite-password `required={isRemote}` → always-required). No other existing test was weakened.

## 7. Build and `dist/` result

- `npm run build` completed successfully and rebuilt `dist/` from the repaired source (66 files). Page chunks include the new conversation media/call code, pending-approval UI, avatar upload and 404 page.
- `dist/index.html` asset references resolve to the rebuilt bundles. No service-role/secret values are embedded by the client code; the publishable Supabase configuration is build-time env as before.
- Nothing was deployed to Cloudflare or any production environment.

## 8. ZIP result

- New uniquely-named archive built with the project's own `scripts/build-final-zip.mjs` (it refuses overwrites). The archive name, byte size, entry count and SHA-256 are recorded in the builder's sidecar (`<zip>.sha256`) and `<zip>.verification.json` produced next to it; the independent verifier (`scripts/verify-final-zip.mjs`) was run against it. See §10 for the recorded outcome.
- Preserved earlier archives (including `FINAL-VERIFIED-DELIVERY/`) were not deleted or replaced.

## 9. Manual steps still required (owner/hosted)

1. **Apply migrations 0043–0046** to the hosted Supabase project after review (in order), then confirm buckets `conversation-media` and `avatars` exist with the expected policies.
2. **Verify `app` schema exposure** and the `supabase_realtime` publication includes `conversations`, `messages`, `message_reads`, `conversation_hides`, `message_hides` (0042/0045 ensure this idempotently when present).
3. **End-to-end live checks**: invitation e-mail delivery + Auth session restore, session/attendance/message persistence across logout/login, media playback with fresh signed URLs, avatar visibility to institution members.
4. **Calls**: configure a TURN server (coturn or provider credentials injected via env) for reliable NAT traversal, then test audio/video calls between two real accounts/networks. Until then calls work only where STUN suffices.
5. **CSP/origin check** on the deployed origin: `_headers` now allows self camera/microphone and Supabase media origins; confirm the hosting platform serves `_headers` (Cloudflare Workers static assets in `wrangler.jsonc`).

## 10. Explicit exception confirmation

- **Issue 3 — Platform Owner permissions: NOT CHANGED.** `PERMISSIONS.platform_owner`, PO RLS policies, PO Edge Functions and PO admin UI are byte-for-byte the pre-repair behavior (only an unused coach helper `isReadOnlyRole` was removed from `permissions.js`; `LEGACY_BLOCKED_ACTIONS` was kept because tests assert it).
- **Issue 7 — BMI age classification: NOT CHANGED.** `ageFromBirthDate`/`bmiClassification` logic and historical-measurement handling are untouched; issue 8 changed only accepted category *spellings* in SQL.

## 11. Honest limitations

- Cross-domain persistence is a **compensated saga**, not a single database transaction. Permanent RPC deletions (year/program) are irreversible by design and are flagged `partial` if a later step fails.
- Calls use public STUN only; no TURN credentials are configured in this repo.
- Live Supabase behavior (RLS enforcement, realtime delivery, storage signing, e-mail) was **not** executed in this pass by instruction; it needs the manual hosted steps above.
