# PERFORMANCE SPORTIVE — delivery report

**Date:** 6 December 2026  
**Input:** `PERFORMANCE-SPORTIVE-CLEAN-DEPLOYMENT-2026-12-05.zip`  
**Scope:** PERFORMANCE SPORTIVE only. No TADRIB or THE TRAINERS files were used.

## Package inspection

The uploaded archive was a valid ZIP containing 297 entries (13,991,752 uncompressed bytes). It included application source, `dist`, Supabase migrations/functions/docs, scripts and tests. Input SHA-256: `4E727FEA58E966FBFE12587B901A1030EB78178980100EEF291BD1296F39AB43`.

The delivered archive contains 270 files (14,009,681 uncompressed bytes; 10,594,843 compressed bytes). CRC validation passed; no duplicate entries, unsafe paths or missing required files were found.

## Changes made

### Invitations and membership

- Removed the duplicate `auth.signUp()` attempt from invitation acceptance. The invitation Edge Function already creates/invites new Auth users and sends a magic link for existing users; acceptance now requires the resulting Auth session instead of attempting to create the same user again.
- The invited email must match the current Auth session. The recipient sets their chosen password with `auth.updateUser({ password })` before the one-time token is redeemed.
- Immediate activation is now reflected in the local domain model, AppContext routing, French/Arabic/English invitation messages and regression tests.
- Added migration `0038` to create/reactivate the institution membership as `active` at acceptance, without an `email_confirmed_at` prerequisite or Platform Owner approval.
- Updated invitation workflow documentation and removed the misleading email-confirmation error from the invite form.

### Training-year programs and files

- Program rows now have an optional `trainingYearId`; uploads are attached to the selected active training year.
- The Programs page shows institution-wide documents plus documents for the selected year.
- Local year cleanup removes year-linked programs, their deletion-history metadata and related audit entries while preserving institution-wide programs.
- Added migration `0039` to add `programs.training_year_id`, capture the year on program deletion archives, expose authorised Storage paths, permit deletion only for year-linked files under Platform Owner/Director year-management authority, and clean associated database metadata on year archive/permanent deletion.
- The application calls the Supabase Storage API to remove the identified year-specific objects before the audited year-cleanup RPC. No direct Storage database writes are used.

### Package and verification files

- Regenerated `supabase/MASTER_SETUP.sql` from the current migration chain.
- Replaced the stale static verifier that referenced files absent from this ZIP with checks against the actual current project layout and agreed requirements.
- Updated ZIP builder/verifier required-file manifests.
- Updated Arabic project documentation and added a deployment-build warning.

## Verification results

| Check | Result |
|---|---:|
| Focused invitation/role/RPC/year-cleanup tests | 45/45 passed |
| `npm run verify:static` | 30/30 passed |
| Supabase static checks | 328/328 passed |
| Full `npm test` | 180 passed / 6 failed due missing dependencies |
| Production asset verification | 9/10 passed; invitation bundle is stale |
| Vite build | Not completed |

The dependency installation did not complete in this environment. The missing packages included `jszip` and `@supabase/supabase-js`; consequently the full test suite and Vite build could not complete. The source changes are included, but the `dist/` directory remains the version from the uploaded 5 December ZIP. Rebuild it with `npm ci` and `npm run build` before deployment.

## Important items not fabricated or remotely changed

1. The exact original numeric male/female BARÈME tables are absent from the uploaded ZIP. The draft/empty tables remain; no scale values were invented.
2. Migrations `0038` and `0039` were not applied to the live Supabase project.
3. No real invitation email, live Auth/PKCE browser flow, RLS session, Storage deletion, GitHub push or Cloudflare deployment was performed.
4. Historical program-deletion archive entries created before year-linking may not carry a year identifier; no year was guessed for them.
5. External managed Supabase backups were not inspected or altered.

## Delivery status

This is an updated full source package with the source-level repairs and migrations described above. It is **not yet a verified production deployment ZIP** because `dist/` must be rebuilt, the missing official BARÈME tables must be supplied, and live Supabase/browser verification remains outstanding.
