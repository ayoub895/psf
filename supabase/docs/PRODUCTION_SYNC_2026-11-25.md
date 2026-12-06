# Supabase / ZIP synchronisation report — 2026-11-25

> **HISTORICAL / NOT VERIFIED FOR THE NEW TARGET:** This document records the previous hosted project's state (inspected 2026-12-01) and was retargeted to `sfgoqejvbyrbboxluult` for reference only. The new project's live schema, data counts, RLS/RPC, owner session and migration ledger were **not verified**. Migration `0035` is local/additive and **not applied** to the new project. Do not use this document as a current production status.

> **Historical hosted-sync record.** This describes changes reported as applied
> to the hosted project before the local audit. The 2026-11-25 audit workspace
> did not connect to Supabase and did not re-verify these statements. See
> `SUPABASE_PENDING_CHANGES.md` for read-only checks that remain pending.

## Applied to hosted project

Project ref shown for navigation only: `sfgoqejvbyrbboxluult`. The statements below refer to the previous hosted project and were not re-verified on the new target.

- Migration `add_platform_owner_role_enum` (ZIP migration 0013): applied.
- Migration `platform_owner_identity_and_authorization` (ZIP migration 0014): applied.
- Migration `complete_platform_owner_trigger_and_invitation_authorization` (ZIP migration 0015): applied.
- Migration `platform_owner_account_lifecycle` (ZIP migration 0016): applied.
- Edge Function `invitation-email`: deployed version 5.
- Edge Function `invitation-expiry`: deployed version 2.
- Edge Function `membership-decision`: deployed version 2.
- Edge Function `account-management`: deployed version 1 (JWT required).

## Verified

- The only Platform Owner identity is `ayoubmalleh772@gmail.com` with the expected profile UUID.
- `app.my_context()` returns `role=platform_owner`, `active=true`, and the platform permission catalog for that account.
- The six existing institutions remain present and active.
- Transactional rollback tests passed for approval, rejection, explicit institution access grant/revoke, invitation creation, resend, and cancellation.
- Invitation acceptance remains `pending` until the Platform Owner approves it; the approval test reached `active` and recorded the Platform Owner as approver. All test data was rolled back.
- Migration 0016 added account lifecycle columns and the Platform Owner RPC. Read-only verification confirmed the owner remains active, all six institutions remain in context, authenticated can execute the RPC and anon cannot.
- No Auth account was suspended/deleted and no institution, student, result, membership, invitation, attendance, session, notebook or audit row was deleted during this follow-up.

## Compatibility implementation detail

The legacy enum value `supervisor` and internal role checks remain as a non-assignable compatibility sentinel for existing audited RPC/RLS functions. It is not available as a profile role, institution role, or invitation role. The public context exposes only `platform_owner` for the exact owner identity.

## Important limits

- Edge Functions were deployed and reported ACTIVE, but no real invitation email was sent during validation.
- A real browser login using the owner's credentials and end-to-end UI test were not performed in this session.
- The ZIP is a source package; this sync does not create a new production `dist` build or deploy Cloudflare.


## Account lifecycle and invitation Edge Function follow-up

- `profiles.account_status` now gates all app access through `app_private.is_active_user()`.
- The `account-management` Edge Function bans/unbans Auth users and uses `app.set_account_status`. Final delete is a tombstone retaining the original profile UUID and historical foreign keys; it does not cascade-delete the private coach notebook or audit records.
- `invitation-email` v5 removes the erroneous `platform.invitations.write` pre-check. PostgreSQL RPCs still enforce the inviter matrix and institution scope.
- No actual user was suspended, restored, deleted, or invited as part of verification.
