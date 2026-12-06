# Hosted-project additive patches

These files are historical additive patches for the existing PERFORMANCE
SPORTIVE project. They are **separate from the numbered clean-install migration
chain** in `../migrations/`.

Important naming note: the patch files `0013_...` and `0014_...` are not the
same changes as migrations `0013_add_platform_owner_role.sql`,
`0014_platform_owner_identity.sql`, `0015_platform_owner_runtime_compatibility.sql`
or `0016_platform_owner_account_lifecycle.sql`. The two numbering sequences
overlap by coincidence and must not be cross-applied or cross-referenced.

## Recorded application order

1. `../migrations/0012_atomic_institution_creation.sql` was applied to the
   existing project after preflight. It supplies the missing
   `app.create_institution` RPC and repairs creator-derived supervisor scope.
2. `0013_coach_sessions_audit_notebook.sql` was applied after confirming the
   hosted coach permission catalog and policies. The coach permission catalog
   lacked `sessions.write` and `audit.read`, and the sessions insert policy did
   not constrain coach attribution. The hosted notebook table already has
   `institution_id NOT NULL` and owner-only policies, so those policies were
   left unchanged.
3. `0014_sessions_rls_initplan_fix.sql` was applied after the Performance
   Advisor showed that patch `0013` introduced one extra initplan warning. It
   wraps `auth.uid()` in a scalar `SELECT`; the initplan count returned to 16.

Patch `0013` also narrows the supervisor audit RPC to metadata-only entity
types.

## Current migration chain

`../migrations/` is now `0001`–`0016`. Migrations `0013`–`0016` are the Platform
Owner upgrades recorded in the hosted project's migration history. They are
independent of the two patch files above.

Do not run `MASTER_SETUP.sql` against the populated hosted project. Do not
replay migrations `0001`–`0012` there. This local audit did not execute any
patch, migration or hosted change.
