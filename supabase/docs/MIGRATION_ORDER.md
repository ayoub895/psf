# Migration order — reconciled hosted ledger (updated 2026-12-05)

> **STATUS SPLIT:** The table below records the previous hosted project's ledger (inspected 2026-12-01) retargeted to `sfgoqejvbyrbboxluult` for navigation. On the new target, the 0001–0034 chain is present and the 0034 Platform Owner model was verified; migration `0035` remains local/additive and **not applied**. Migration `0036` mirrors the live `authenticator` schema-usage repair but is not recorded in the hosted ledger. Migration `0037` adds the comprehensive year cleanup design and is local/additive and **not applied**. Do not treat this document as a substitute for the 2026-12-05 live reconciliation report.

The previous hosted migration ledger was read directly. It contains the ordered 0001–0034 application chain plus two recorded historical versions (`invitation_auto_activation`, `rollback_invitation_auto_activation`). The original SQL bodies for those two versions are not exposed by Supabase; local no-op marker files preserve their version order without inventing their historical contents. The local package now extends the chain with **0035** (`sur20_barmes.scale`), **0036** (hosted PostgREST `authenticator` usage repair mirror) and **0037** (comprehensive training-year archive/deletion cleanup design).

**Never run `MASTER_SETUP.sql` against an existing database.** It is a clean-install reference for a NEW, EMPTY test project. The new target already has 0001–0034; migration 0035 has **not** been applied to `sfgoqejvbyrbboxluult`, and 0036 records a repair that was applied directly on the hosted project (the local file itself was not executed as a ledger migration).

| Hosted version | Local migration file | Purpose / final invariant |
|---|---|---|
| 20261129004258 | `0001_foundations.sql` | Base schemas, enums and extensions |
| 20261129004357 | `0002_platform_identity.sql` | Institutions, profiles, memberships, invitations and role catalog |
| 20261129004400 | `0003_institution_configuration.sql` | Sections, years, tests, BARÈME, students and notes |
| 20261129004402 | `0004_results_health_attendance.sql` | Results, history, attendance, sessions, rehab, Hooper and measurements |
| 20261129004403 | `0005_communication_files_notebook.sql` | Conversations, messages, programs and private notebook |
| 20261129004405 | `0006_audit_and_retention.sql` | Audit and retention archives |
| 20261129004406 | `0007_authorization_functions.sql` | Authorization helpers |
| 20261129004407 | `0008_triggers.sql` | Audit, lineage and immutability triggers |
| 20261129004409 | `0009_rls_policies.sql` | RLS policies |
| 20261129004411 | `0010_rpc_and_privileges.sql` | Secured application RPCs and grants |
| 20261129004412 | `0011_storage_and_seeds.sql` | Private Storage buckets and role seeds |
| 20261129004414 | `0012_atomic_institution_creation.sql` | Atomic institution creation |
| 20261129004415 | `0013_add_platform_owner_role.sql` | Adds Platform Owner enum role |
| 20261129004417 | `0014_platform_owner_identity.sql` | Binds the exact Platform Owner identity |
| 20261129004418 | `0015_platform_owner_runtime_compatibility.sql` | Membership/invitation compatibility |
| 20261129004432 | `0016_platform_owner_account_lifecycle.sql` | Account suspension/restore/deletion status |
| 20261129004434 | `0017_platform_owner_institution_scope_repair.sql` | Historical institution-scope repair |
| 20261129004435 | `0018_platform_owner_visibility_invitations.sql` | Platform Owner visibility and invitation decisions |
| 20261129004437 | `0019_add_maladie_absence_reason.sql` | Adds Maladie absence reason |
| 20261129004438 | `0020_platform_owner_hardening.sql` | Platform Owner identity hardening |
| 20261129004440 | `20261129004440_0021_preserve_invitation_expiry_and_owner_program_scope.sql` | Reconstructed local body: preserves invitation expiry and removes `programs.write` from Platform Owner |
| 20261129122336 | `20261129122336_0022_remove_supervisor_use_platform_owner.sql` | Historical role transition; final cleanup is completed by 0034 |
| 20261130145606 | `20261130145606_0023_conversation_tenant_integrity.sql` | Composite conversation tenant integrity |
| 20261130150035 | `20261130150035_0024_restrict_application_function_execution.sql` | Least-privilege function execution |
| 20261130150637 | `20261130150637_0025_restore_least_privilege_private_helper_grants.sql` | Restores only required helper grants |
| 20261130150729 | `20261130150729_0026_add_missing_foreign_key_indexes.sql` | Adds missing FK indexes |
| 20261130150832 | `20261130150832_0027_optimize_auth_rls_initplan.sql` | RLS initplan optimization |
| 20261130151655 | `20261130151655_0028_allow_creator_to_read_new_conversations.sql` | Conversation creator read path |
| 20261130151746 | `20261130151746_0029_fix_conversation_creator_persistence_rls.sql` | Conversation creator persistence RLS |
| 20261201092748 | `20261201092748_invitation_auto_activation.sql` | Historical no-op ledger marker; original body unavailable |
| 20261201093805 | `20261201093805_rollback_invitation_auto_activation.sql` | Historical no-op ledger marker; original body unavailable |
| 20261201145223 | `20261201145223_0030_attendance_note.sql` | Adds nullable attendance note |
| 20261201145406 | `20261201145406_0031_enable_coach_conversations.sql` | Enables Coach conversations permission |
| 20261201145657 | `20261201145657_0032_invitation_expiry_cron.sql` | Registers canonical hourly expiry job |
| 20261201181625 | `20261201181625_0033_deduplicate_invitation_expiry_cron.sql` | Removes duplicate legacy cron; retains one canonical active job |
| 20261201182624 | `20261201182624_0034_finalize_platform_owner_and_retire_legacy_role.sql` | Removes Supervisor compatibility objects, aligns authorization helpers, retires old enum label and enforces the four active roles |

## Local additive migration (not in the previous hosted ledger)

| Local version | Local migration file | Purpose / final invariant |
|---|---|---|
| 20261204200000 | `20261204200000_0035_sur20_barme_scale.sql` | Adds `sur20_barmes.scale` (`integer`/`quarter`) and its check constraint additively; **not applied** to the new target |
| 20261205120000 | `20261205120000_0036_repair_app_schema_usage.sql` | Idempotently grants `USAGE ON SCHEMA app` to the Supabase `authenticator` role when present; mirrors the hosted repair verified 2026-12-05, changes no data or policy |
| 20261205130000 | `20261205130000_0037_comprehensive_year_cleanup.sql` | Adds archive metadata plus `app.archive_training_year`, `app.year_cleanup_counts` and three-argument `app.permanently_delete_year`; local/additive design only, not applied to the new target |

## Reconciliation notes

- Supabase records only migration `version` and `name`; it does not expose the original SQL body. The local 0021 and 0022 files are reconstructed source, not byte-for-byte proof of the hosted SQL. Do not claim historical-body identity.
- Migration 0034's final Platform Owner model was verified on the new target on 2026-12-05: the retired role is not assignable, `institution_memberships`/`invitations` accept only `director`, `admin` and `coach`, and `app_private.current_role()` no longer returns a Supervisor path.
- Migration 0035 is local/additive only. It has **not** been applied to the new target; applying it requires explicit approval and SQL/dashboard access. Until it is applied, `sur20_barmes.scale` must not be assumed present on the hosted database.
- Migration 0036 is a local representation of the hosted repair `repair_app_schema_usage_for_postgrest_authenticator`. The live grant was verified on 2026-12-05; the file itself was not applied as a hosted ledger migration and changes no application data.
- Migration 0037 is a local representation of the comprehensive year archive and permanent-deletion design. It adds archive metadata, the year management predicate, the retention-cleanup bypass, the read-only counts RPC and the new archive/permanent-delete RPC bodies; it was not executed and changes no hosted data.
- The old explicit-access table is removed only when empty; 0034 aborts if it contains rows. Existing user, institution, membership, invitation, result, attendance and audit data is not deleted.
- The duplicate cron job `performance-sportive-invitation-expiry` was unscheduled; the canonical `performance-sportive-expire-invitations` job remains active hourly.
- The two historical auto-activation migration bodies are unavailable; the marker files are deliberately no-op and document that limitation.

## Clean-install boundary

`MASTER_SETUP.sql` is a review/reference file for a disposable empty database only. Do not paste it into production. Use the timestamped forward migrations on an existing project only after checking the live ledger and reviewing the SQL. Never reset or truncate production data to resolve migration drift.
