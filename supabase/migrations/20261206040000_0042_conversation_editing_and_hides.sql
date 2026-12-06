-- =============================================================================
-- Migration 0042 - Conversation parity: type, edited marker, per-user hides,
-- message update policy and Realtime publication.
-- =============================================================================
-- The application already models conversations/messages in one snapshot, but
-- the hosted schema only stored the base rows:
--   * conversations had no explicit direct/group type;
--   * messages had no edited_at marker;
--   * deleting a conversation or a message for one user had no storage, so a
--     DELETE would either be impossible or would destroy other participants'
--     history. This migration stores a per-user hide row instead; the
--     conversation/message itself is never removed for other participants.
--   * messages had no UPDATE policy, therefore the sender could not edit.
--   * Realtime was not enabled on the communication tables.
--
-- Additive, idempotent and non-destructive: no conversation, message or read
-- receipt is deleted or rewritten. Existing conversations are classified from
-- their participant count without removing anything.

begin;

-- -----------------------------------------------------------------------------
-- 1. Columns.
-- -----------------------------------------------------------------------------
alter table public.conversations
  add column if not exists type text not null default 'direct';

update public.conversations c
set type = 'group'
where c.type = 'direct'
  and 2 < (
    select count(*) from public.conversation_participants cp
    where cp.conversation_id = c.id
  );

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'conversations_type_check'
      and conrelid = 'public.conversations'::regclass
  ) then
    alter table public.conversations
      add constraint conversations_type_check check (type in ('direct', 'group'));
  end if;
end;
$$;

alter table public.messages
  add column if not exists edited_at timestamptz;

-- -----------------------------------------------------------------------------
-- 2. Per-user hide tables. A row means "hidden for this user only".
-- -----------------------------------------------------------------------------
create table if not exists public.conversation_hides (
  id              uuid primary key default gen_random_uuid(),
  institution_id  uuid not null references public.institutions(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  hidden_at       timestamptz not null default now()
);

create unique index if not exists conversation_hides_uidx
  on public.conversation_hides (conversation_id, user_id);
create index if not exists conversation_hides_user_idx
  on public.conversation_hides (user_id, hidden_at desc);
create index if not exists conversation_hides_institution_idx
  on public.conversation_hides (institution_id);

create table if not exists public.message_hides (
  id              uuid primary key default gen_random_uuid(),
  institution_id  uuid not null references public.institutions(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id      uuid not null references public.messages(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  hidden_at       timestamptz not null default now()
);

create unique index if not exists message_hides_uidx
  on public.message_hides (message_id, user_id);
create index if not exists message_hides_user_idx
  on public.message_hides (user_id, hidden_at desc);
create index if not exists message_hides_institution_idx
  on public.message_hides (institution_id);
create index if not exists message_hides_conversation_idx
  on public.message_hides (conversation_id);

-- -----------------------------------------------------------------------------
-- 3. RLS + grants. New tables must not inherit permissive default grants.
-- -----------------------------------------------------------------------------
alter table public.conversation_hides enable row level security;
alter table public.message_hides enable row level security;

revoke all on public.conversation_hides from anon, authenticated;
revoke all on public.message_hides from anon, authenticated;
grant select, insert, delete on public.conversation_hides to authenticated;
grant select, insert, delete on public.message_hides to authenticated;

drop policy if exists conversation_hides_select on public.conversation_hides;
create policy conversation_hides_select on public.conversation_hides for select to authenticated
using (
  user_id = (select auth.uid())
  and app_private.can_access_institution(institution_id)
);

drop policy if exists conversation_hides_insert on public.conversation_hides;
create policy conversation_hides_insert on public.conversation_hides for insert to authenticated
with check (
  user_id = (select auth.uid())
  and app_private.can_access_institution(institution_id)
  and exists (
    select 1 from public.conversations c
    where c.id = conversation_hides.conversation_id
      and c.institution_id = conversation_hides.institution_id
      and (
        app_private.is_conversation_participant(c.id)
        or c.created_by = (select auth.uid())
      )
  )
);

drop policy if exists conversation_hides_delete on public.conversation_hides;
create policy conversation_hides_delete on public.conversation_hides for delete to authenticated
using (
  user_id = (select auth.uid())
  and app_private.can_access_institution(institution_id)
);

drop policy if exists message_hides_select on public.message_hides;
create policy message_hides_select on public.message_hides for select to authenticated
using (
  user_id = (select auth.uid())
  and app_private.can_access_institution(institution_id)
);

drop policy if exists message_hides_insert on public.message_hides;
create policy message_hides_insert on public.message_hides for insert to authenticated
with check (
  user_id = (select auth.uid())
  and app_private.can_access_institution(institution_id)
  and exists (
    select 1
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    where m.id = message_hides.message_id
      and m.conversation_id = message_hides.conversation_id
      and m.institution_id = message_hides.institution_id
      and c.institution_id = message_hides.institution_id
      and app_private.is_conversation_participant(c.id)
  )
);

drop policy if exists message_hides_delete on public.message_hides;
create policy message_hides_delete on public.message_hides for delete to authenticated
using (
  user_id = (select auth.uid())
  and app_private.can_access_institution(institution_id)
);

-- -----------------------------------------------------------------------------
-- 4. Message editing: sender only, inside the same conversation/institution.
-- -----------------------------------------------------------------------------
drop policy if exists messages_update on public.messages;
create policy messages_update on public.messages for update to authenticated
using (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('conversations.write', institution_id)
  and sender_id = (select auth.uid())
  and app_private.is_conversation_participant(conversation_id)
)
with check (
  app_private.can_access_institution(institution_id)
  and app_private.has_permission('conversations.write', institution_id)
  and sender_id = (select auth.uid())
  and app_private.is_conversation_participant(conversation_id)
);

grant update on public.messages to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Keep conversations.updated_at fresh without giving clients UPDATE on the
--    conversation row. The client only inserts messages.
-- -----------------------------------------------------------------------------
create or replace function app_private.touch_conversation_on_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations
  set updated_at = greatest(coalesce(updated_at, NEW.created_at), NEW.created_at)
  where id = NEW.conversation_id;
  return NEW;
end;
$$;

revoke all on function app_private.touch_conversation_on_message() from public, anon, authenticated;

drop trigger if exists trg_touch_conversation_on_message on public.messages;
create trigger trg_touch_conversation_on_message
after insert on public.messages
for each row execute function app_private.touch_conversation_on_message();

-- -----------------------------------------------------------------------------
-- 6. Realtime publication (only if the standard publication exists).
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversations'
    ) then
      alter publication supabase_realtime add table public.conversations;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
    ) then
      alter publication supabase_realtime add table public.messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'message_reads'
    ) then
      alter publication supabase_realtime add table public.message_reads;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversation_hides'
    ) then
      alter publication supabase_realtime add table public.conversation_hides;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'message_hides'
    ) then
      alter publication supabase_realtime add table public.message_hides;
    end if;
  end if;
end;
$$;

comment on table public.conversation_hides is
  'Delete-for-me conversation hides. The conversation row is never removed for other participants.';
comment on table public.message_hides is
  'Delete-for-me message hides. The message row is never removed for other participants.';
comment on column public.messages.edited_at is
  'Set when the original sender edits the body; the UI displays an edited marker.';
comment on column public.conversations.type is
  'direct = exactly two participants, group = three or more.';

commit;
