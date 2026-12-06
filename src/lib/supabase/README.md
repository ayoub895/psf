# Supabase integration (wired at the persistence boundary)

These modules are imported by `src/context/AppContext.jsx` and are the real
persistence/Auth boundary when configured. With no usable configuration the
application stays in an explicit local-demo mode through `src/lib/db.js`; the
UI, routes, identity, roles and demo data are unchanged.

## Files

- `errors.js` — explicit fail-closed errors. No synthetic success values.
- `supabaseClient.js` (parent folder) — real client, config validation,
  persisted PKCE session and truthful runtime status via `app.my_context()`.
- `authService.js` — Supabase Auth sign-in/sign-up, invitation redemption and
  `app.my_context()` membership checks.
- `repositories.js` — institution-scoped data access for students, results,
  attendance, Hooper, measurements, programs, private notebook and invitations.
- `dbAdapter.js` — real snapshot load and diff persistence; no localStorage
  writes in Supabase mode; fail-closed deletes.
- `invitationService.js` — browser calls to the secured Edge Functions with
  the signed-in user's JWT only.
- `index.js` — barrel export.

## Important compatibility notes

- Institution scope comes from `app.my_context()` (`institution_ids`), never
  from `profiles.institution_id`, which does not exist in the new schema.
- Every app-schema RPC is invoked as `client.schema('app').rpc('<name>', args)`.
  The schema is a separate argument in supabase-js; `client.rpc('app.<name>')`
  is incorrect and must not be used. `.from()` calls stay on the default
  `public` schema. The `app` schema must appear in the Data API's exposed
  schemas; this is a hosted-project setting that still needs separate
  verification.
- No service-role key, secret key or SMTP credential exists anywhere in the
  frontend. `.env.example` contains placeholders only.
- Edge Function delivery lives in `supabase/functions/`; no fake success is
  returned when the function or its secrets are unavailable.

## Deliberate boundaries

- Local-demo mode is explicit and never claims remote sync.
- Supabase mode never seeds demo data locally or remotely and does not write
  application data to localStorage.
- No remote project was contacted and no live Auth/RLS/Storage result is
  claimed in this local mission.
