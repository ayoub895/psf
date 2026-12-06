# Testing record — 2026-11-24

> **Historical record.** This file describes the testing state on 24 November
> 2026, before dependencies could be installed. It is superseded by the local
> audit of 25 November 2026 in `TEST_RESULTS.md`, where `npm ci`, the full
> 151-test suite, both static validators and the Vite production build passed.
> Do not use the blocked status below as the current project status.

## 1. Local static checks completed

```bash
node supabase/tests/run-static-checks.mjs
node scripts/verify-static.mjs
```

- Supabase validator: **227 checks passed, 0 failed**.
- General static validator: **44 passed, 1 skipped, 0 failed**.

The checks cover migration order and embedding, role separation, institution-
scoped permission checks, RLS policy structure, invitation lifecycle, audit
scope, coach session attribution, private notebook ownership, storage policies,
RPC schema selection, production fail-closed behavior, documentation and
placeholder-only environment values.

## 2. Selected Node tests completed

The dependency-free subset was run with Node 22.16.0:

```bash
node --test tests/adult-calculations.test.js tests/calc.test.js tests/db.test.js tests/deletion-and-cleanup.test.js tests/institution-creation-atomic.test.js tests/institution-creation.test.js tests/roles-and-invitations.test.js tests/supabase-rpc-schema.test.js
```

Result: **103 tests passed, 0 failed**. This subset includes BARÈME nearest-higher
fallback behavior, Hooper ranges, rehabilitation markers, group averages,
coach permissions, invitation lifecycle, institution creation and RPC schema
selection.

## 3. Blocked full test/build steps

`npm ci --no-audit --no-fund` and a registry connectivity check could not resolve
`registry.npmjs.org` (`EAI_AGAIN`). Therefore dependencies could not be installed
in this environment. The following were not completed:

- Full `npm test` suite (some test files require `jszip` and
  `@supabase/supabase-js`).
- `npm run build` / Vite production build.
- `npm audit --omit=dev`.
- Browser/PWA runtime test.
- `scripts/build-final-zip.mjs` and independent final ZIP verification.

Do not infer a successful build or a deployable `dist/` directory from the
static checks.

## 4. SQL and hosted-project boundary

- Read-only hosted catalog inspection was completed for the target project.
- Hosted migrations 0012–0014 were applied and verified. No institution or
  application data rows were inserted or deleted.
- No Edge Function or Cloudflare deployment was performed.
- There was no local PostgreSQL/Supabase runtime available to parse/apply the
  migrations in a disposable database.

## 5. Required next validation in a network-enabled environment

```bash
npm ci
npm test
node scripts/verify-static.mjs
npm run build
npm audit --omit=dev
node supabase/tests/run-static-checks.mjs
node scripts/build-supabase-package.mjs
npm run build-final-zip
npm run verify-final-zip
```

Then perform the real-JWT two-institution RLS tests, invitation/Auth tests,
coach notebook ownership tests, audit visibility tests, Storage path tests,
Edge Function tests and Cloudflare preview before any production deployment.
