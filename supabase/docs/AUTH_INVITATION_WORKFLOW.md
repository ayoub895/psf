# Auth and invitation workflow

## 1. Roles and authority

| Inviter | May invite |
|---|---|
| Platform Owner (`ayoubmalleh772@gmail.com`) | director, admin, coach — into a visible institution |
| director | admin, coach — into their own institution |
| admin | coach — into their own institution |
| coach | nobody |

The only platform role is `platform_owner`; institution roles are `director`, `admin`, and `coach`. No invitation can create a Platform Owner.

## 2. Sending an invitation

`app.create_invitation(email, name, role, institution_id)` checks the inviter's institution-scoped authority, validates the recipient, rejects duplicate active/pending memberships and duplicate live invitations, stores only a SHA-256 token hash, and sets a seven-day expiry. The raw token is returned once to the secured `invitation-email` Edge Function. Supabase Auth sends the invitation or magic link through its built-in delivery. No external SMTP provider is used.

## 3. Accepting an invitation

1. The recipient opens the invitation link from their email. The link always redirects to the app with `?invite=<token>` plus an Auth callback: Supabase's `inviteUserByEmail` (and the server-side magic-link fallback) produce an **implicit** callback (`#access_token=...&refresh_token=...`). A project that customises the e-mail template to `TokenHash` produces `token_hash` + `type` instead. The app switches to the implicit flow **only on this invitation callback**; PKCE remains the default everywhere else.
2. The app restores the Auth session from the callback before rendering the invitation form (`setSession` for implicit tokens, `verifyOtp` for `token_hash`, or `exchangeCodeForSession` if a PKCE code is present). The restored session e-mail is pre-filled.
3. The recipient confirms the invited email and chooses a password in the app.
4. The app verifies that the current Auth session email matches the invited email, then calls `auth.updateUser({ password })`. An already-saved password on retry (`same_password`) is treated as success.
5. The app calls `app.accept_invitation(token)` once.
6. The RPC locks the invitation row, validates the session, email, token, expiry and single-use state; creates or validates the profile; and creates or reactivates the institution membership with status `active` in the same transaction.
7. A lost response is safe to retry: if the invitation is already `accepted` and the same authenticated recipient already has the active membership, the RPC returns the same institution instead of failing. No duplicate Profile, Membership or invitation event is created.
8. The recipient enters the application immediately and can later sign out and return with the chosen password.

Invitation acceptance does **not** call `signUp()` because the Edge Function already creates/invites new Auth users and sends a magic link to existing Auth users. This prevents the duplicate-account `User already registered` failure. Acceptance does not require `email_confirmed_at` and does not wait for Platform Owner approval. It still requires the Auth link session and an exact email match; no password is sent by email.

### Failure handling shown to the recipient

| Situation | Result |
|---|---|
| Link opened twice / token already used | The row is already `accepted`; a retry by the same recipient returns the same institution. A different account or an expired Auth link shows `invitationExpired`. |
| Expired invitation or expired Auth link | `invitationExpired`; no Profile or Membership write occurs. |
| Auth account already exists | The session is restored; no second `signUp()` is attempted. |
| Session not restored | `invitationSessionRequired`; the form does not call the RPC blindly. |
| Different e-mail | `invitationEmailMismatch`; rejected before the password change and before the RPC. |
| Password rejected / too weak | `invitationPasswordWeak` / `invitationAcceptFailed`; the RPC is not reported as successful. |
| RPC failure | `invitationAcceptFailed`; no success message is shown. |
| Network interruption | `invitationNetwork`; the full retry is safe and idempotent. |

## 4. Resend, cancel and expiry

- Resending rotates the token, invalidates the previous token and resets the seven-day expiry.
- Cancelling invalidates the token.
- Expired, cancelled, accepted or reused tokens cannot be redeemed.
- Existing legacy pending memberships remain distinguishable from newly accepted invitations; a newly accepted invitation is never placed in the pending-approval queue.

## 5. Security boundaries

- The raw invitation token is never stored in the database.
- The browser never receives the service-role key.
- The invitation RPC requires an authenticated session and exact email match.
- Institutional access remains governed by the institution membership and RLS policies.
- The Platform Owner's platform-wide visibility does not grant automatic institutional write access.

## 6. Deployment note

Migrations `20261206000000_0038_invitation_acceptance_immediate_activation.sql` and `20261206020000_0040_invitation_acceptance_idempotent.sql` are included in this source package. They have **not** been applied to the live Supabase project as part of ZIP editing. Live Auth email delivery, session restoration, RLS and browser end-to-end acceptance must be tested after an authorised deployment.

Before the live test, an operator must also confirm in the Supabase dashboard that:

- the Site URL / Redirect URLs allow the application origin with `?invite=*` (the Edge Function builds `https://<app>/?invite=<token>`);
- Auth e-mail delivery is enabled and the invitation template is the default implicit-flow template (or, if customised, returns `token_hash` and `type`, which the client supports);
- both migrations are present in the applied migration history, with 0040 applied after 0038.

The test must use a real invitation received by e-mail: open it in a different browser, confirm the session restores, choose a password, verify the Profile and active Membership are created exactly once, verify the invitation is `accepted`, then open the same link again and confirm the safe retry result. Automated tests do not replace this end-to-end check.
