# PERFORMANCE SPORTIVE — COMPLETE LOCAL AUDIT REPORT (2026-12-06)

Scope: local files only in `C:\Users\Admin\Documents\Default Project\tadrib-appjet-source\P.S.F\P.S.F 00`.
No GitHub/Supabase connection was made. Line numbers refer to the pre-repair sources unless stated.

## A. Findings (root causes)

| # | Severity | Location | Finding | Root cause |
|---|----------|----------|---------|------------|
| A1 | HIGH | `src/pages/ConversationsPage.jsx` colleagues (pre-repair ~L78, modal ~L685) + `src/lib/db.js` `eligibleConversationMember`/`usersForInstitution` | Coach opening “new conversation” saw no people to pick | Remote snapshot: the memberships RLS (`0009:115-122`) only returns another user's membership row to users with `users.write`. A coach therefore received peer profiles with `institutionId=null` and `role=''`, so `eligibleConversationMember` filtered everyone out. Director/Admin (with `users.write`) were less affected. |
| A2 | HIGH | `src/lib/supabase/dbAdapter.js` `toRemote()` (pre-repair L322-348) | Snake_case columns silently dropped on the way to Supabase | Presence was tested (`column in row`) before applying `config.to`/camel mapping, and the generic key used the wrong conversion direction. |
| A3 | HIGH | `src/pages/AnalysisPage.jsx` vs `src/lib/analysis.js` | General analysis showed wrong/missing badges, blank bucket labels, always-“higher” direction, invented zero section bars | Field-contract drift: `row.scored` vs `eligible`, `bucket.label` vs `key`, `nonQuarterCount` vs `nonQuarterScores`, `summary.direction` vs top-level direction, `?? 0` for missing averages. Same drift existed in `export/datasets.js`. |
| A4 | MEDIUM | `src/lib/db.js` `saveAttendance` (pre-repair) | Out-of-scope students silently skipped; notes silently truncated at 2000 chars | `continue` on scope mismatch and `.slice(0, 2000)` without reporting. |
| A5 | MEDIUM | Sessions ↔ attendance linkage | Attendance was implicitly date/section-based; no explicit session link, no session topic/type/note | Schema had no `attendance.session_id` and no session note fields; UI had no session picker in Attendance and no attendance entry point from Sessions. |
| A6 | MEDIUM | `src/pages/PlatformInvitationsPage.jsx`, `SettingsPage.jsx` | Legacy pending memberships had domain/RPC support but no approve/reject buttons | UI buttons existed only for resend/cancel; `pendingMembersForActor` was never rendered. |
| A7 | MEDIUM | `src/lib/db.js` BMI check vs SQL | JS emits `obesity_i/ii/iii`; SQL 0004 check accepted only `obesity_1/2/3` | Naming drift between layers (latent: `addMeasurement` does not persist the category). |
| A8 | MEDIUM | `src/pages/MeasurementsPage.jsx` `bmiLabel` | Historical rows classified with today's age in the page (reports already used measurement-date age) | `ageFromBirthDate(birthDate)` without the measurement date. **Left unchanged per owner exception #7 in this round** — recorded here only because the previous audit found it; owner decision stands. |
| A9 | MEDIUM | Conversations remote persistence | `edited_at` lost remotely; conversation ordering unchanged by edits | Adapter mapping drop (A2) + trigger existed only for INSERT (0042) |
| A10 | HIGH (feature) | Conversations schema/UI | No media attachments, voice recording or calls | `messages` had text-only schema; UI had a single text input; CSP blocked camera/microphone |
| A11 | MEDIUM | `ProgramsPage` anchors + `dbAdapter.signedUrl` | Program links expired after 10 minutes; failed signing rendered dead anchors | Snapshot-baked URLs reused as permanent links; `null` URLs rendered unconditionally |
| A12 | MEDIUM | Avatar data path | `Avatar` UI expected `avatarUrl` that no loader ever populated | `profiles.avatar_path` existed but no bucket, no signed-URL mapping, no upload UI |
| A13 | MEDIUM | `src/lib/db.js` `acceptInvitation` fallback + `LoginPage` | Local invite acceptance could create an account with the known demo password | `data.password \|\| DEMO_PASSWORD` fallback |
| A14 | LOW | `SettingsPage` password card | Hardcoded French strings in a trilingual UI | Strings bypassed i18n (also Donut “total”, BMI “Age/BMI” headers) |
| A15 | LOW | `ResultsPage` status prompt | Cancelling the prompt still submitted the status change | `prompt(...) \|\| ''` erased the cancel signal |
| A16 | LOW | `AnalysisPage` BMI export | Error caught locally, then `ExportMenu` reported success anyway | Swallowed exception + unconditional success toast upstream |
| A17 | LOW | `App.jsx` routing | Unknown hashes silently fell back to dashboard | No unknown-route branch |
| A18 | LOW | Dead code/docs | Unused `ComingSoon`, unused client helpers, unused Edge placeholder, stale README/type ranges | Accumulation over repair rounds |

## B. Verified-sound areas (no change needed)

- Four absence reasons (`permission`, `duty`, `maladie`, `exempt`) are wired through UI, domain, calc, reports, exports and SQL enum (`0019` adds `maladie`); legacy `ordinary` stays readable and qualifying.
- Rehabilitation logic (5 consecutive → marker for 2 actual attended sessions; absences don't consume) verified in `calc.js` and tests.
- BARÈME structure: gendereded SUR20 versions, integer + quarter grids, blank≠zero, activation validation, historical snapshot binding — no official values are seeded by the app.
- Role/permission matrix in domain + RLS; Supervisor is non-operational tombstone only (deferred per owner).
- Cairo-font PDF generation and OOXML exporters produce real files.

## C. Deferred by owner decision (not findings to fix now)

- Platform Owner behavior/permissions — untouched.
- BMI age rule — untouched.
- Supervisor migration/removal — deferred; no new Supervisor migration was created and no other repair altered Supervisor behavior.
