# Supabase migrations 0023–0029 reconstruction audit
**Date:** 2026-11-30  
**Repository:** `ayoub895/PERFORMANCE-SPORTIVE` (`main`)  
**Supabase project:** `sfgoqejvbyrbboxluult`

## Scope and safety
The seven migration files below were reconstructed by comparing the live Supabase migration history, catalog metadata, constraints, indexes, RLS policies, trigger definitions and function ACLs. The original SQL bodies were not available in the migration history, so these are documented reconstructions, not byte-for-byte recovery of the original historical files.

**No migration was applied. No Supabase data, schema, policy, index, grant, or function was changed during this reconstruction.** The live project already records all migrations through 0029.

## Reconstructed files
| Remote version | Migration | GitHub file |
|---|---|---|
| 20261130145606 | 0023_conversation_tenant_integrity | `20261130145606_0023_conversation_tenant_integrity.sql` |
| 20261130150035 | 0024_restrict_application_function_execution | `20261130150035_0024_restrict_application_function_execution.sql` |
| 20261130150637 | 0025_restore_least_privilege_private_helper_grants | `20261130150637_0025_restore_least_privilege_private_helper_grants.sql` |
| 20261130150729 | 0026_add_missing_foreign_key_indexes | `20261130150729_0026_add_missing_foreign_key_indexes.sql` |
| 20261130150832 | 0027_optimize_auth_rls_initplan | `20261130150832_0027_optimize_auth_rls_initplan.sql` |
| 20261130151655 | 0028_allow_creator_to_read_new_conversations | `20261130151655_0028_allow_creator_to_read_new_conversations.sql` |
| 20261130151746 | 0029_fix_conversation_creator_persistence_rls | `20261130151746_0029_fix_conversation_creator_persistence_rls.sql` |

## Live-state comparisons
- **0023:** Live schema has the composite unique key `conversations(id, institution_id)`, composite tenant foreign keys from `messages` and `conversation_participants`, and `trg_assert_institution_lineage` triggers on both child tables. The reconstructed migration records these constraints and the inspected trigger function.
- **0024–0025:** Live `app_private` function ACLs show execution revoked from general client roles and restored to `authenticated` for the explicit helper allow-list of 11 functions. Internal trigger/helper functions remain unavailable to client roles.
- **0026:** The live database has exactly 38 valid `fkidx_*` indexes. All 38 definitions were copied into the reconstructed migration using `CREATE INDEX IF NOT EXISTS`.
- **0027:** Rebuilds public RLS policies while wrapping direct `auth.uid()`, `auth.jwt()` and `auth.role()` calls in scalar SELECT expressions. It preserves each policy's table, name, command, role list, and permissive/restrictive mode.
- **0028:** Reconstructs creator read access for conversations and their initial message/participant rows. During comparison, the live policy text contained tautological tenant comparisons (`c.institution_id = c.institution_id`) in creator-related subqueries. The reconstructed policy uses explicit row-to-parent institution comparisons instead (`c.institution_id = messages.institution_id` or `conversation_participants.institution_id`) to preserve tenant isolation. This is a deliberate safety correction, not a literal copy of the current policy text.
- **0029:** Reconstructs the conversations INSERT check: `created_by` may be NULL for the database-side assignment path, or must equal the current authenticated user's UID.

## Pre-existing repository naming discrepancies
The existing migration files 0021 and 0022 were not renamed or modified. Their repository filenames differ from the names recorded in the live Supabase history:
- Supabase history: `0021_preserve_invitation_expiry_and_owner_program_scope`; repository file: `20261129004440_0021_preserve_invitation_expiry_and_owner_program_scope.sql`.
- Supabase history: `0022_remove_supervisor_use_platform_owner`; repository file: `20261129122336_0022_remove_supervisor_use_platform_owner.sql`.

These pre-existing discrepancies should be reconciled before using this repository to bootstrap a brand-new database. They were left untouched to avoid changing previously approved migration files.

## Validation status
- Confirmed all seven reconstructed files exist on GitHub `main`.
- Confirmed their 14-digit versions and names match the seven remote migration-history entries.
- Confirmed the live migration history contains 29 entries through 0029.
- Compared the live schema metadata described above.
- **Not executed against Supabase and not yet validated by running a PostgreSQL migration replay.** Do not run these seven migrations against the existing production project: that project already records them as applied. Any fresh-environment replay must first reconcile the 0021/0022 filename discrepancy and review this reconstruction note, especially the intentional tenant-policy correction in 0028.
