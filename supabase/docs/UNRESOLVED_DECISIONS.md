# Unresolved decisions — refreshed 2026-12-01

Historical Supervisor-specific decisions are superseded by migration 0034. The active roles are Platform Owner, Director, Admin and Coach.

| # | Item | Current status | Remaining action |
|---|---|---|---|
| 1 | OBER test | No authoritative protocol/source was found; it remains outside the implemented test set. | Provide the approved protocol/source before adding it. |
| 2 | Invitation expiry | One canonical hourly cron job is active; duplicate schedule removed by 0033. | Monitor execution logs and expiry events. |
| 3 | Auth leaked-password protection | Supabase Auth advisor still reports this disabled. | Enable in Supabase Auth dashboard settings. |
| 4 | Storage byte deletion after permanent program deletion | Metadata retention is implemented; deleting private bytes is destructive. | Decide whether byte deletion is required and under what approval. |
| 5 | Restore workflow for permanently deleted years/programs | Metadata archives exist; no restore RPC/UI is defined. | Define restore contract before implementation. |
| 6 | Browser production verification | Static/source and SQL checks pass, but live browser login/E2E could not run in this environment. | Complete after Cloudflare deployment. |
| 7 | GitHub/Cloudflare publication | Local source and dist are repaired; GitHub write returned 403 and Cloudflare was not deployed. | Publish the verified ZIP and deploy the Worker. |
