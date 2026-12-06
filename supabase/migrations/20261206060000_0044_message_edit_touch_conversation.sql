-- =============================================================================
-- Migration 0044 — touch conversation timestamp when a message is edited.
-- =============================================================================
-- Migration 0042 already refreshes conversations.updated_at on INSERT via
-- touch_conversation_on_message(). Edits must do the same so an edited message
-- bubbles the conversation up and every participant sees fresh ordering.
-- Additive and idempotent; no message row is rewritten by this migration.
-- Prepared locally only; apply to a hosted project only after explicit review.
-- =============================================================================

create or replace function app_private.touch_conversation_on_message_edit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations
  set updated_at = greatest(coalesce(updated_at, NEW.edited_at), NEW.edited_at, now())
  where id = NEW.conversation_id;
  return NEW;
end;
$$;

revoke all on function app_private.touch_conversation_on_message_edit() from public, anon, authenticated;

drop trigger if exists trg_touch_conversation_on_message_edit on public.messages;
create trigger trg_touch_conversation_on_message_edit
after update of body, edited_at on public.messages
for each row
when (OLD.body is distinct from NEW.body or OLD.edited_at is distinct from NEW.edited_at)
execute function app_private.touch_conversation_on_message_edit();
