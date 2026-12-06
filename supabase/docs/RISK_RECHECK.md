# Risk recheck

> **HISTORICAL / NOT VERIFIED FOR THE NEW TARGET:** This document records the previous hosted project's state (inspected 2026-12-01) and was retargeted to `sfgoqejvbyrbboxluult` for reference only. The new project's live schema, data counts, RLS/RPC, owner session and migration ledger were **not verified**. Migration `0035` is local/additive and **not applied** to the new project. Do not use this document as a current production status.

This recheck compares risks identified in the local analysis lanes with the new
implementation. "Mitigated in design" means static SQL/policy intent exists;
it does **not** mean live behavior was verified.

## 1. Domain-layer risks

| Legacy/application risk | New design status | Evidence |
|---|---|---|
| Dead `deleteResult` path checks nonexistent `results.delete` | Mitigated in design: no result DELETE policy/RPC | `0009`, `0010`, static validator |
| `authenticate()` ignores membership status | Mitigated in design by Supabase Auth + active membership gate | `0007`, `0010` |
| Direct `actor.institutionId` checks inconsistent | Mitigated in design: all helpers use accessible-institution set | `0007`, `0009`, `0010` |
| Cross-year upsert keys omit training year | Mitigated in design: result unique key includes `training_year_id`; attendance/Hooper/measurements likewise | `0004` |
| Silent normalization creates year/BARÈME drafts | Mitigated in design: explicit idempotent seeded RPC; no auto-create on read | `0011` |
| Legacy `activeBarmeFor` ignores archived | Mitigated in design: one active per gender index excludes archived | `0003`, `0010` |
| Stale `excluded` on transition to pending | Mitigated in design: status RPC sets `false` only for performed, `true` for exempt; pending leaves prior flag but averages exclude by status | `0010` app.set_result_status, `0004` |
| Misleading `isReadOnlyRole` for coach | Mitigated in design: catalog explicitly grants only Hooper/attendance/notebook writes | `0011` |
| Legacy session fallback accepts raw user ID | Not carried into new Auth path; Supabase Auth sessions only | `authService.js` |
| Salted SHA-256/demo password/Math.random token fallback | Not carried into new backend; legacy app untouched | `0002`, `0010`, Edge placeholders |
| `cancelTest` can target archived year | Scoped by institution/year; unresolved policy on archived-year operation remains owner decision | `UNRESOLVED_DECISIONS.md` #12 |
| `db.reports` unseeded but counted | No `reports` table in new schema; archive counts computed by explicit SQL | `0010` |
| Manager alias contradiction | Mitigated in design: normalized only; never seedable as a role | `0007`, `0011` |
| Static verifier reads `.env` | Existing verifier unchanged; new validator does not read `.env` | `run-static-checks.mjs` |

## 2. Historical Supabase risks

| Legacy pattern | New design status |
|---|---|
| Broad `FOR ALL` policies | Removed: operation-specific policies only |
| Coach/member writes beyond approval | Removed: catalog and policies aligned |
| Result DELETE through `FOR ALL` | Removed: no result DELETE path |
| CASCADE-heavy historical erasure | Removed: restrict/set-null for live links; `training_year_id` kept as retained UUID with archive-aware lineage trigger |
| Member audit insertion | Removed: audit SELECT-only + trigger writes |
| Stacked audit triggers | Replaced by one design with append-only guards |
| Service-role bypass | No service-role path in SQL/frontend/config |
| V6 public asset bucket | Replaced by two private buckets and 7 policies |
| Unnarrowed 003 SELECT policies | Fresh policies written per operation |
| Legacy Supervisor/membership contradiction | Resolved in live schema by migration 0034: exact Platform Owner identity, all-institution scope, no Supervisor enum/object |
| Browser permissions as boundary | DB helpers/policies authoritative |
| Quarantined conflicting SQL | Excluded from new implementation |

## 3. Open risks that keep production-readiness false

1. Clean-room migration replay remains untested; hosted SQL bodies for 0021/0022 and two historical ledger entries are not available.
2. No browser-based live login or two-institution RLS test was possible in this runtime.
3. Storage object and Edge Function CORS behavior still require browser/API verification after deployment.
4. Supabase Auth leaked-password protection remains disabled.
5. No backup/recovery rehearsal or load/latency benchmark has been completed.

## 4. Conclusion

The live Supabase authorization and migration cleanup are verified. The app source and production bundle have local repairs, but GitHub/Cloudflare publication, a fresh dependency install/build, and browser E2E remain outstanding. Do not claim full production readiness until those checks pass.
