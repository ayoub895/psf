# PERFORMANCE SPORTIVE — FINAL VALIDATION (2026-12-06 local round)

## Executed in this pass (real outputs)

- `node --test tests/local-release-2026-12-06.test.js` — **5/5 passed** (conversation picker eligibility, session↔attendance link + topic/type/note persistence, mixed-reason rehab, BARÈME quarter save/activate/score, exception guards)
- `npm test` — **257/257 passed, 0 failed** (252 previous + 5 new)
- `npm run verify:static` — **33/33 passed**
- `npm run test:supabase` — **355/355 passed**
- `npm run build:supabase-package` — `MASTER_SETUP.sql` regenerated through migration 0048
- `npm run build` — **completed**; `dist/` contains **66 files** from the current source
- `npm run verify:dist` — **ok** (index references resolve; required PWA files present; no stale temp artifacts)
- `npm run verify:release` — **passed** (static + Supabase checks + release-assets 10/10 + dist integrity)

## ZIP verification

- The delivery archive `PERFORMANCE-SPORTIVE-LOCAL-REPAIRED-FINAL.zip` is built by `scripts/build-final-zip.mjs` into the external delivery folder and then checked with the independent `scripts/verify-final-zip.mjs`.
- Builder checks (10): manifest match, no duplicates, no unsafe paths, no excluded content, required files present, no root env files, no quarantine dir, no secrets, no obsolete RPC form, schema-scoped RPCs present.
- Independent checks (12): sidecar hash agreement, builder-report hash agreement, central-directory parse, no duplicates, entry count/name manifest match, no unsafe paths, every archived byte equals its source file, no secrets, no stale archive names, no obsolete RPC form, schema-scoped RPCs present, required files present.
- The exact byte size, entry count and SHA-256 of the delivered archive are recorded in its `.sha256` sidecar and `.verification.json` / `.independent-verification.json` companions in the delivery folder (this file deliberately does not embed a self-referential hash).

## Focused verifications

- Attendance: exactly four selectable reasons; new `ordinary` rejected, historical `ordinary` preserved and qualifying; mixed-reason 5-streak triggers rehab; absences do not consume the two attended sessions.
- Sessions: create/save/edit/re-save with topic/type/note persisted on the stored row; attendance links via `session_id` with scope validation and no duplicate per-day records.
- Conversations: picker eligibility (same institution, active director/admin/coach; PO and other institutions excluded), search filter present, RPC directory prepared (0047), create/send/reopen tested at domain level.
- BARÈME: quarter-scale save → activate → quarter-point scoring (4.75 case) tested; no official values seeded.
- Exceptions: Platform Owner permission list asserted unchanged; Supervisor remains non-operational; BMI age logic untouched.

## Not executed (by design — local-only pass)

- No live Supabase login/SQL/RPC/Storage/Realtime/email execution.
- No GitHub push/workflow activation; no deployment.
- Browser UI/console pass against a live backend was not performed; `dist` integrity and unit/static/build checks above are the local evidence.
