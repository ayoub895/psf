# PERFORMANCE SPORTIVE — source package status

**Updated:** 6 December 2026  
**Target reference:** `sfgoqejvbyrbboxluult`  
**Target URL:** `https://sfgoqejvbyrbboxluult.supabase.co`  
**Owner identity:** `ayoubmalleh772@gmail.com` / `daf76198-448d-43c9-924a-6445178d429a`

## Scope of this document

This file describes the source package only. No Supabase connection, SQL execution, Edge Function deployment, Auth email delivery, GitHub push or Cloudflare deployment was performed while preparing the 6 December ZIP.

## Source changes in this package

- Migration `0038_invitation_acceptance_immediate_activation` aligns the invitation RPC with immediate membership activation. The client relies on the Auth invitation/magic-link session, sets the recipient-chosen password, and does not call `signUp()` again for an Auth user already created by the invitation flow.
- Migration `0040_invitation_acceptance_idempotent` makes acceptance safe to retry after a lost response: the same authenticated recipient receives the same institution instead of an "already used" failure, and no duplicate Profile, Membership or invitation event is created.
- Invitation e-mails from Supabase Auth are implicit-flow links. The browser keeps PKCE for the rest of the application and switches to implicit only on the invitation callback; `token_hash` + `type` template links are also supported.
- Migration `0039_year_scoped_program_cleanup` adds optional `programs.training_year_id`, tracks that relationship in program deletion metadata, exposes authorised Storage paths for year cleanup, and removes year-linked program metadata/audit copies when the year is archived or permanently deleted.
- Programs uploaded while a training year is selected are linked to that year. Institution-wide programs (`training_year_id IS NULL`) remain separate and are preserved during year cleanup.
- `supabase/MASTER_SETUP.sql` was regenerated from the numbered migration files. It is for a new empty Supabase project only; do not run it against the existing project.
- Master repair (2026-12-06): migrations `0043` (BMI category contract), `0044` (touch conversation on message edit), `0045` (conversation media bucket/columns) and `0046` (avatars bucket + `app.set_my_avatar`) are prepared locally in `supabase/migrations/` and embedded in the regenerated `MASTER_SETUP.sql`. They were **not** applied to any hosted project in this pass; apply them only after explicit review. See `reports/PERFORMANCE_SPORTIVE_MASTER_REPAIR_REPORT_2026_12_06.md`.

## Local verification performed

- `npm test`: 252/252 passed (244 pre-existing + 8 new master-repair tests), including the invitation callback and retry tests.
- `npm run verify:static`: 33/33 passed.
- `npm run test:supabase`: 349/349 passed.
- `npm run build`: completed. `dist/` was rebuilt from the repaired source (66 files) and all `index.html` asset references resolve.
- No live Supabase, Auth e-mail or browser end-to-end invitation test was possible in this environment.

## Live verification not performed

Real Auth invitation delivery, browser session restoration from a real e-mail link, live `app.accept_invitation`, live RLS, Storage deletion, migration application, and production deployment were not exercised. Migrations 0038, 0039 and 0040 are included locally but were not applied to Supabase. Automated tests do not replace the real end-to-end invitation test described in `supabase/docs/AUTH_INVITATION_WORKFLOW.md`.

## Remaining source inputs / limitations

- The original numeric male/female BARÈME tables are not present in the uploaded ZIP. The source contains draft/empty tables. No values have been invented or substituted; the exact official tables must be supplied before that portion can be completed.
- Historical program-deletion archive records created before `training_year_id` existed may not contain enough information to identify their training year. They are not automatically assigned to a year.
- App-managed year records and Storage objects are addressed by migration 0039 and the application Storage API. External managed Supabase backups were not inspected or altered.

## Next required local build

The current `dist/` was rebuilt from this source. Before deploying, apply migrations 0038, 0039 and 0040 with an authorised Supabase account, confirm the Auth redirect allowlist and e-mail template, then run the real invitation test. Do not deploy without that verification.
