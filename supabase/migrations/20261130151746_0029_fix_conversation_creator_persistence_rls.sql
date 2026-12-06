-- Migration 0029 - fix conversation creator persistence RLS (reconstructed from the live schema on 2026-11-30; not the original historical SQL body).
-- 0029: permit the creator's ordered conversation persistence workflow.
-- The client saves conversations, then participants, then messages in separate
-- PostgREST requests. The creator must be able to read the returned rows while
-- participant rows are being persisted; all targets still require active
-- membership and same-institution checks on INSERT.
ALTER POLICY participants_select ON public.conversation_participants
USING (
  app_private.can_access_institution(institution_id)
  AND (
    user_id = (SELECT auth.uid())
    OR app_private.is_conversation_participant(conversation_id)
    OR EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = conversation_id
        AND c.institution_id = conversation_participants.institution_id
        AND c.created_by = (SELECT auth.uid())
    )
  )
);

ALTER POLICY messages_insert ON public.messages
WITH CHECK (
  app_private.can_access_institution(institution_id)
  AND app_private.has_permission('conversations.write'::text, institution_id)
  AND sender_id = (SELECT auth.uid())
  AND (
    app_private.is_conversation_participant(conversation_id)
    OR EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = conversation_id
        AND c.institution_id = messages.institution_id
        AND c.created_by = (SELECT auth.uid())
    )
  )
);

ALTER POLICY messages_select ON public.messages
USING (
  app_private.can_access_institution(institution_id)
  AND (
    app_private.is_conversation_participant(conversation_id)
    OR (
      sender_id = (SELECT auth.uid())
      AND EXISTS (
        SELECT 1
        FROM public.conversations c
        WHERE c.id = conversation_id
          AND c.institution_id = messages.institution_id
          AND c.created_by = (SELECT auth.uid())
      )
    )
  )
);
