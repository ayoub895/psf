-- =============================================================================
-- Migration 0046 — user avatar storage and set_my_avatar RPC.
-- =============================================================================
-- Adds the private avatars bucket. Object names are
-- {institution_id}/{user_id}/{file}; only the owner segment may write and only
-- members of that institution may read. profiles.avatar_path already exists
-- (0002); this migration only adds storage, policies and the audited RPC that
-- sets it. Prepared locally only; apply after explicit hosted review.
-- =============================================================================

begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('avatars', 'avatars', false, 2097152,
   array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists avatar_select on storage.objects;
create policy avatar_select on storage.objects for select to authenticated
using (
  bucket_id = 'avatars'
  and app_private.can_access_institution(app_private.storage_institution_id(name))
);

drop policy if exists avatar_insert on storage.objects;
create policy avatar_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'avatars'
  and app_private.can_access_institution(app_private.storage_institution_id(name))
  and split_part(name, '/', 2) = (select auth.uid())::text
);

drop policy if exists avatar_update on storage.objects;
create policy avatar_update on storage.objects for update to authenticated
using (
  bucket_id = 'avatars'
  and app_private.can_access_institution(app_private.storage_institution_id(name))
  and split_part(name, '/', 2) = (select auth.uid())::text
)
with check (
  bucket_id = 'avatars'
  and app_private.can_access_institution(app_private.storage_institution_id(name))
  and split_part(name, '/', 2) = (select auth.uid())::text
);

drop policy if exists avatar_delete on storage.objects;
create policy avatar_delete on storage.objects for delete to authenticated
using (
  bucket_id = 'avatars'
  and app_private.can_access_institution(app_private.storage_institution_id(name))
  and split_part(name, '/', 2) = (select auth.uid())::text
);

create or replace function app.set_my_avatar(p_avatar_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_institution uuid;
  v_owner text;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_avatar_path is null or btrim(p_avatar_path) = '' then
    raise exception 'avatar path required' using errcode = '22023';
  end if;
  v_institution := app_private.storage_institution_id(p_avatar_path);
  v_owner := split_part(p_avatar_path, '/', 2);
  if v_institution is null or v_owner is distinct from auth.uid()::text then
    raise exception 'avatar path must belong to the signed-in user' using errcode = '42501';
  end if;
  if not app_private.can_access_institution(v_institution) then
    raise exception 'institution scope violation' using errcode = '42501';
  end if;
  update public.profiles
  set avatar_path = p_avatar_path, updated_at = now()
  where id = auth.uid();
  if not found then
    raise exception 'profile not found' using errcode = '42501';
  end if;
end;
$$;

revoke all on function app.set_my_avatar(text) from public, anon;
grant execute on function app.set_my_avatar(text) to authenticated;

comment on function app.set_my_avatar(text) is
  'Sets the signed-in user avatar_path after validating the {institution}/{user}/ object prefix.';

commit;
