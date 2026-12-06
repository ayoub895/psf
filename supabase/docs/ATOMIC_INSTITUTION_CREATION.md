# Atomic institution creation — historical Platform Owner model

> **HISTORICAL / NOT VERIFIED FOR THE NEW TARGET:** This document records the previous hosted project's state (inspected 2026-12-01) and was retargeted to `sfgoqejvbyrbboxluult` for reference only. The new project's live schema, data counts, RLS/RPC, owner session and migration ledger were **not verified**. Migration `0035` is local/additive and **not applied** to the new project. Do not use this document as a current production status.

This document describes the previous hosted behavior after migration 0034. Older Supervisor-specific grant/access behavior is historical and is not part of the active schema.

## Current transaction

1. The browser calls `client.schema('app').rpc('create_institution', ...)` with only the institution code and multilingual names.
2. PostgreSQL derives the actor from `auth.uid()`; the browser cannot supply `created_by`.
3. `app_private.current_role()` recognizes only the exact Platform Owner identity and requires `account_status = active`.
4. `app_private.has_permission('platform.institutions.write')` authorizes the operation.
5. The institution insert and `app.seed_institution_defaults()` execute in one transaction. Any failure rolls back the insert and all defaults.
6. `accessible_institution_ids()` returns all institutions to the active Platform Owner; Director/Admin/Coach users receive only active membership institutions.

## Authorization model

- Platform Owner: exact fixed Auth identity; platform-wide institution access while active.
- Director/Admin/Coach: institution-specific active membership and role permissions.
- No Supervisor role, grant table, compatibility view, or Supervisor RPC exists in the live database.
- The frontend mirrors the institution IDs returned by `app.my_context()`; PostgreSQL remains the final authorization boundary.

## Verification

Migration 0034 was applied to the live project. The active `app_role` enum contains `platform_owner`, `director`, `admin`, `coach`; the explicit access table is absent; the Platform Owner has `platform.institutions.write` and does not have `programs.write`. Existing institutions and application data were preserved.
