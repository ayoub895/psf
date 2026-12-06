> **Historical findings register:** The Supervisor-related findings below were superseded by migration 0034 on 2026-12-01. Current live roles and access are documented in `SECURITY_GUIDE.md` and `RLS_PERMISSIONS_MATRIX.md`. The remaining live warning is disabled leaked-password protection.

# Security findings and mitigations

Scope: static review of local source and new migrations. No penetration test,
live RLS test, SQL execution, or remote configuration review was performed.

## 1. Migration-level findings (new implementation)

| Finding | Mitigation in new design | Live verification |
|---|---|---|
| Broad `FOR ALL` policies in legacy schema/001 | All policies are operation-specific and `TO authenticated`; no `FOR ALL` | Pending |
| Coach/member writes beyond approval | Coach catalog limited to reports/years view, Hooper, attendance, notebook | Pending |
| Result deletion path | No DELETE policy for `results`; no role has `results.delete` | Pending |
| Cascade-heavy history deletion | FKs use `restrict`/`set null`; `training_year_id` retained via archive-aware lineage; retention archives and append-only guards | Pending |
| Members could write audit rows | `audit_log` SELECT-only for clients; SECURITY DEFINER trigger writes only; supervisor uses redacted RPC, not full-table SELECT | Pending |
| Stacked audit triggers | One final audit capture design; append-only guards on history/archive tables | Pending |
| Service-role bypass via `auth.uid() IS NULL` | No service-role path in frontend/SQL; `app_private` has no table grants and only named helper USAGE/EXECUTE; missing context flagged | Pending |
| Unnarrowed legacy SELECT policies | Fresh per-operation policies; no legacy policy names reused | Pending |
| Supervisor membership contradiction | Supervisor is platform-level; institution access is an explicit grant or immutable creator-derived relationship; approval uses supervisor role without requiring active membership in the target institution | Pending |
| Browser permissions treated as security | Auth/RLS/RPC helpers authoritative; prepared frontend fails closed | Pending |
| Application-local auth primitives | Supabase Auth is the identity source; salted SHA-256/demo password/Math.random fallback remain only in the untouched legacy localStorage app | Pending |
| Quarantined conflicting SQL | Treated as evidence only; none copied into the new migration set | N/A |

## 2. Static validator coverage

`node supabase/tests/run-static-checks.mjs` checks, among other things:

- 11 sequential migration files and balanced structure.
- No `DISABLE ROW LEVEL SECURITY`, no `FOR ALL`, no service-role credential path.
- No duplicate table/type/function/policy/trigger definitions.
- RLS enabled on protected tables and SELECT grants present.
- Notebook owner-only policies and no audit write policy.
- SECURITY DEFINER functions pin `search_path = ''`.
- Four-role catalog and manager normalization only.
- Hashed invitations, Auth-link session validation, immediate membership activation on acceptance, seven-day TTL.
- Hooper/BMI/status/BARÈME/rehab constraints.
- Append-only audit, retention archives, exact deletion confirmation.
- Exactly seven private Storage policies with no program DELETE.
- Prepared frontend has no service-role path or fake success responses.
- Required documentation exists.

The validator is a textual guardrail, **not** proof of PostgreSQL behavior.

## 3. Residual risk

The following cannot be established locally:

- Actual SQL parse/application and idempotency in PostgreSQL/Supabase.
- Two-institution RLS isolation under real JWTs.
- Auth signup/confirmation/token redemption behavior.
- Storage signed URL/path enforcement and bucket MIME/size behavior.
- Trigger ordering and catalog diffs.
- Email delivery and scheduled expiry.
- Backup/recovery, monitoring, Edge CORS/CSP.
- Performance of RLS predicates and indexes at realistic data volume.

Consequently, this implementation is **not** declared production-ready.
