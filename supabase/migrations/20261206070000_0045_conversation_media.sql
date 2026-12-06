-- =============================================================================
-- Migration 0045 — conversation media attachments (image / video / audio).
-- =============================================================================
-- Adds optional attachment columns to public.messages and a private
-- conversation-media Storage bucket. Object names are
-- {institution_id}/{conversation_id}/{file}. Message bytes never enter the
-- messages table; only the storage path and metadata are stored.
-- Prepared locally only; apply to a hosted project only after explicit review.
-- =============================================================================

begin;

alter table public.messages
  add column if not exists attachment_kind text,
  add column if not exists attachment_path text,
  add column if not exists attachment_name text,
  add column if not exists attachment_mime_type text,
  add column if not exists attachment_size bigint;

alter table public.messages
  drop constraint if exists messages_attachment_kind_check;
alter table public.messages
  add constraint messages_attachment_kind_check
  check (attachment_kind is null or attachment_kind in ('image', 'video', 'audio'));

alter table public.messages
  drop constraint if exists messages_attachment_fields_check;
alter table public.messages
  add constraint messages_attachment_fields_check check (
    (attachment_kind is null and attachment_path is null)
    or (
      attachment_kind is not null
      and attachment_path is not null
      and attachment_name is not null
      and attachment_mime_type is not null
      and attachment_size is not null
      and attachment_size > 0
    )
  );

comment on column public.messages.attachment_path is
  'Private conversation-media object path: {institution_id}/{conversation_id}/{file}.';
comment on column public.messages.attachment_kind is
  'image, video or audio when attachment_path is set; null for text-only messages.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('conversation-media', 'conversation-media', false, 26214400,
   array['image/png', 'image/jpeg', 'image/webp', 'image/gif',
         'video/mp4', 'video/webm', 'video/quicktime',
         'audio/mpeg', 'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/x-wav', 'audio/wav'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists conversation_media_select on storage.objects;
create policy conversation_media_select on storage.objects for select to authenticated
using (
  bucket_id = 'conversation-media'
  and app_private.can_access_institution(app_private.storage_institution_id(name))
  and exists (
    select 1 from public.conversations c
    where c.id::text = split_part(name, '/', 2)
      and app_private.is_conversation_participant(c.id)
  )
);

drop policy if exists conversation_media_insert on storage.objects;
create policy conversation_media_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'conversation-media'
  and app_private.can_access_institution(app_private.storage_institution_id(name))
  and app_private.has_permission('conversations.write', app_private.storage_institution_id(name))
  and exists (
    select 1 from public.conversations c
    where c.id::text = split_part(name, '/', 2)
      and c.institution_id = app_private.storage_institution_id(name)
      and (
        app_private.is_conversation_participant(c.id)
        or c.created_by = (select auth.uid())
      )
  )
);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
    ) then
      alter publication supabase_realtime add table public.messages;
    end if;
  end if;
end;
$$;

commit;
