# Edge Functions (source; hosted state recorded)

These functions are the **only** server-side boundary for invitation delivery and
Platform Owner account management. They contain no keys, no external SMTP
provider credentials and no fake delivery result.

The hosted project's own sync record states that `invitation-email` v5,
`invitation-expiry` v2, `membership-decision` v2 and `account-management` v1 are
deployed. This audit did **not** deploy or re-verify them.

| Function | What it really does | Remote status |
|---|---|---|
| `invitation-email` | Verifies caller JWT via `app.my_context()`, creates/rotates the application invitation through `app.create_invitation` / `app.resend_invitation` (7-day expiry + audit events), then calls `auth.admin.inviteUserByEmail()` through Supabase Auth. No external SMTP provider is configured or added; delivery follows current Auth settings and limits. | Recorded as v5; not re-verified here |
| `invitation-expiry` | Platform Owner-only trigger for `app.expire_invitations()`, which marks expired invitations and appends `expired` events. | Recorded as v2; not re-verified here |
| `membership-decision` | Verifies that an approve/reject decision is actually persisted and returns the authoritative status. Returns `notified: false` — Supabase Auth invitation delivery is limited to Auth-owned e-mails and no other provider is configured. | Recorded as v2; not re-verified here |
| `account-management` | Platform Owner-only Auth ban/unban plus the audited `app.set_account_status` RPC. Final delete is a tombstone; no historical row is cascade-deleted. | Recorded as v1; not re-verified here |
| `_shared/server.ts` | Server-only helpers: CORS, JWT extraction, anon+user JWT client, service-role admin client, fail-closed error mapping. | Local helper |

## Security contract

- Gateway JWT verification is enabled (`verify_jwt = true` in `../config.toml`).
- Service-role is used **only** for `auth.admin`. All application RPCs run with
  the caller's JWT so `auth.uid()`, RLS and audit rows remain truthful.
- Required server secrets: `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY` (injected by Supabase), plus `APP_URL` and
  optional `ALLOWED_ORIGINS`. Set them with `supabase secrets set`; never put
  them in the frontend, this repository or the distributable ZIP.
- No token, e-mail address or secret is logged. No delivery success is claimed
  unless `inviteUserByEmail()` actually succeeds.
- Every application RPC is called as `client.schema('app').rpc('<name>', args)`.
  supabase-js does not accept `client.rpc('app.<name>', args)`; the schema is a
  separate selector. `.from()` reads stay on the default `public` schema. The
  hosted project must expose the `app` schema in the Data API; this remains
  **unverified** locally.

## Application invitation validity vs. Auth link lifetime

`app.create_invitation()` sets `expires_at = now() + interval '7 days'` and
`app.resend_invitation()` rotates the token and restarts that seven-day window.
This is the **application** validity enforced by `app.accept_invitation()` and
by `app.expire_invitations()`. It is independent of the Supabase Auth invite
link's own lifetime; documentation must not conflate the two.

See `../docs/EDGE_FUNCTIONS.md` for deployment prerequisites and verification.
