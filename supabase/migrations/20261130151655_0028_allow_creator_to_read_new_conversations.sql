-- Migration 0028 - allow creator to read new conversations (reconstructed from the live schema on 2026-11-30; not the original historical SQL body).
-- Reconstructed from live conversation RLS state on 2026-11-30.
-- Permit the creator to read the conversation and initial related rows even
-- before the participant list is fully populated. Tenant correlation is explicit.
begin;
drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations
for select to authenticated
using (
 app_private.can_access_institution(institution_id)
  and (
 app_private.is_conversation_participant(id)
    or (
 created_by = (select auth.uid())
      and app_private.has_permission('conversations.write', institution_id)
    )
  )
);
drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages
for select to authenticated
using (
 app_private.can_access_institution(institution_id)
  and (
 app_private.is_conversation_participant(conversation_id)
    or (
 sender_id = (select auth.uid())
      and exists (
        select 1 from public.conversations c
        where c.id = messages.conversation_id
          and c.institution_id = messages.institution_id
          and c.created_by = (select auth.uid())
      )
    )
  )
);
drop policy if exists participants_select on public.conversation_participants;
create policy participants_select on public.conversation_participants
for select to authenticated
using (
 app_private.can_access_institution(institution_id)
  and (
 user_id = (select auth.uid())
    or app_private.is_conversation_participant(conversation_id)
    or exists (
      select 1 from public.conversations c
      where c.id = conversation_participants.conversation_id
        and c.institution_id = conversation_participants.institution_id
        and c.created_by = (select auth.uid())
    )
  )
);
commit;
