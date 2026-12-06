# PERFORMANCE SPORTIVE — SUPABASE PENDING ACTIONS (local-only report)

Nothing below was executed against the hosted project in this pass. Migrations are prepared locally and must be applied only after explicit owner review.

## Migration inventory (local files)

- Present: **48 SQL files**, numbered 0001–0048 with two historical ledger-marker auto-activation files (20261201092748 / 20261201093805) that sit between 0029 and 0030 by design. Numbering is sequential with no gaps or duplicates (enforced by `supabase/tests/run-static-checks.mjs`).
- `MASTER_SETUP.sql` embeds the full chain in order (regenerated locally) and is for a **new empty project only** — never run it on the existing hosted project.
- No migration in the local chain performs destructive data deletion on existing rows; 0043–0048 are additive (constraint widening, trigger, columns, bucket, policies, one directory RPC, one avatar RPC).

## Not yet applied anywhere hosted (prepare → apply after approval)

| Migration | Needs |
|---|---|
| 0038–0042 (invitation immediate/idempotent, year-program cleanup, PO read-only + session/attendance CRUD, conversation parity) | Apply in order if not already present on the target; verify with the read-only queries in `FINAL-VERIFIED-DELIVERY` successor docs / `supabase/docs/VALIDATION.md` |
| 0043 BMI category contract | Apply-check: accept `obesity_i/ii/iii` (legacy numeric aliases remain valid) |
| 0044 message-edit touch trigger | Apply; verify trigger exists on `messages` |
| 0045 conversation media | Apply; confirm bucket `conversation-media` (private, 25 MiB) + policies; confirm `messages` is in the `supabase_realtime` publication and attachment columns exist |
| 0046 avatar support | Apply; confirm bucket `avatars` + `app.set_my_avatar` execute grant |
| 0047 conversation members RPC | Apply; grant execute to `authenticated`; verify a coach snapshot then lists director/admin peers in the picker |
| 0048 session attendance link | Apply; confirm `attendance.session_id`, `sessions.topic/training_type/note` |

## Hosted settings still to verify by the owner

1. Data API exposed schemas include `app` (local `config.toml` declares it for CLI only).
2. Auth redirect allowlist contains the production origin(s) used for invitation links; e-mail templates still produce implicit/token_hash links the client parses.
3. Leaked-password protection state in Auth settings.
4. Storage bucket existence/limits for `institution-logos`, `training-programs`, `conversation-media`, `avatars`.
5. Realtime publication membership for `conversations`, `messages`, `message_reads`, `conversation_hides`, `message_hides`.
6. TURN credentials for production calls (STUN-only today): inject via environment/provider settings — never commit secrets.
7. Edge Functions deployed versions match `supabase/functions/` sources (redeploy only with approval).

## Explicit non-claims

- No migration listed above is claimed applied on the hosted project.
- No live RLS/RPC/Storage/Realtime behavior was executed in this pass.
- Supervisor-related migration work remains deferred by owner decision; none was prepared here beyond the pre-existing chain.
