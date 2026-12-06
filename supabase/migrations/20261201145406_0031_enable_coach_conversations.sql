-- =============================================================================
-- Migration 0031 - Enable institution-scoped conversations for Coaches
-- =============================================================================
-- Coaches retain their private notebook and gain access to the shared
-- institution communication area. RLS still limits every conversation and
-- message to active members of the same institution and explicit participants.
-- Additive permission-catalog update; preserves every existing Coach permission.

update app_private.role_permissions rp
set permissions = (
  select array_agg(distinct permission order by permission)
  from unnest(
    coalesce(rp.permissions, array[]::text[]) || array['conversations.write']::text[]
  ) as permission
),
updated_at = now()
where rp.role = 'coach'::public.app_role;
