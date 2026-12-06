-- Migration 0025 - restore least-privilege private helper grants (reconstructed from the live schema on 2026-11-30; not the original historical SQL body).
-- Reconstructed from live app_private function ACLs on 2026-11-30.
-- Restore only the explicit authenticated helper allow-list.
begin;
grant execute on function app_private."current_role"() to authenticated;
grant execute on function app_private.accessible_institution_ids() to authenticated;
grant execute on function app_private.can_access_institution(uuid) to authenticated;
grant execute on function app_private.can_invite_role(app_role, uuid) to authenticated;
grant execute on function app_private.has_permission(text, uuid) to authenticated;
grant execute on function app_private.has_permission(text) to authenticated;
grant execute on function app_private.is_active_institution_member(uuid, uuid) to authenticated;
grant execute on function app_private.is_active_user() to authenticated;
grant execute on function app_private.is_conversation_participant(uuid) to authenticated;
grant execute on function app_private.role_for_institution(uuid) to authenticated;
grant execute on function app_private.storage_institution_id(text) to authenticated;
commit;
