# PERFORMANCE SPORTIVE — RELEASE CHECKLIST (2026-12-06 local round)

## Local gates (executed)

- [x] Backup taken outside the app folder before edits
- [x] `npm test` — 257/257 passed
- [x] `npm run verify:static` — 33/33 passed
- [x] `npm run test:supabase` — 355/355 passed
- [x] `npm run build` — completed; `dist/` rebuilt (66 files, Vite empties stale outputs)
- [x] `npm run verify:dist` — ok (index references resolve, required files present, no stale temp artifacts in dist)
- [x] `npm run verify:release` — passed (static + supabase + release-assets + dist)
- [x] GitHub Actions workflow prepared locally at `.github/workflows/verify.yml` (not pushed; branch protection still needs owner setup in GitHub)
- [x] Duplicate/old delivery folders, old ZIPs and historical reports moved out of the app folder to the external archive (nothing deleted except the previously verified-unused Edge placeholder)

## Honest release state

**NOT READY for production claim — pending hosted steps remain.** The local source/build/tests are green, but the following are NOT done in this pass:

- [ ] Migrations 0043–0048 applied to hosted Supabase (prepared locally only)
- [ ] Live verification: invitation e-mail/Auth restore, RLS enforcement, realtime delivery, storage signing, media playback, calls
- [ ] TURN server configured for reliable calls
- [ ] Workflow pushed and branch protection/required checks enabled by repo owner
- [ ] Deployment to any hosting environment (explicitly out of scope)

## Exceptions honored

- [x] Platform Owner permissions/behavior unchanged
- [x] BMI age classification unchanged
- [x] No Supervisor migration or behavior change
- [x] No BARÈME values invented or seeded
- [x] No historical data deleted or converted; no live Supabase/GitHub/Cloudflare changes
