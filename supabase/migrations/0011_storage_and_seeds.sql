-- =============================================================================
-- Migration 0011 — Private Storage, permission catalog seed, institution
-- bootstrap helper and client context RPC. Depends on: 0010_rpc_and_privileges.sql
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('institution-logos', 'institution-logos', false, 2097152,
   array['image/png', 'image/jpeg', 'image/webp']),
  ('training-programs', 'training-programs', false, 8388608,
   array['application/pdf', 'application/msword',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function app_private.storage_institution_id(p_object_name text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return nullif(split_part(p_object_name, '/', 1), '')::uuid;
exception when invalid_text_representation then return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- Storage policies. All buckets are private. Object names MUST start with the
-- institution UUID. No DELETE policy is granted for training programs.
-- -----------------------------------------------------------------------------
drop policy if exists logo_select on storage.objects;
create policy logo_select on storage.objects for select to authenticated
using (
  bucket_id = 'institution-logos'
  and app_private.can_access_institution(app_private.storage_institution_id(name))
);

drop policy if exists logo_insert on storage.objects;
create policy logo_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'institution-logos'
  and app_private.has_permission('institutions.write', app_private.storage_institution_id(name))
  and app_private.can_access_institution(app_private.storage_institution_id(name))
);

drop policy if exists logo_update on storage.objects;
create policy logo_update on storage.objects for update to authenticated
using (
  bucket_id = 'institution-logos'
  and app_private.has_permission('institutions.write', app_private.storage_institution_id(name))
  and app_private.can_access_institution(app_private.storage_institution_id(name))
)
with check (
  bucket_id = 'institution-logos'
  and app_private.has_permission('institutions.write', app_private.storage_institution_id(name))
  and app_private.can_access_institution(app_private.storage_institution_id(name))
);

drop policy if exists logo_delete on storage.objects;
create policy logo_delete on storage.objects for delete to authenticated
using (
  bucket_id = 'institution-logos'
  and app_private.has_permission('institutions.write', app_private.storage_institution_id(name))
  and app_private.can_access_institution(app_private.storage_institution_id(name))
);

drop policy if exists program_select on storage.objects;
create policy program_select on storage.objects for select to authenticated
using (
  bucket_id = 'training-programs'
  and app_private.can_access_institution(app_private.storage_institution_id(name))
);

drop policy if exists program_insert on storage.objects;
create policy program_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'training-programs'
  and app_private.has_permission('programs.write', app_private.storage_institution_id(name))
  and app_private.can_access_institution(app_private.storage_institution_id(name))
);

drop policy if exists program_update on storage.objects;
create policy program_update on storage.objects for update to authenticated
using (
  bucket_id = 'training-programs'
  and app_private.has_permission('programs.write', app_private.storage_institution_id(name))
  and app_private.can_access_institution(app_private.storage_institution_id(name))
)
with check (
  bucket_id = 'training-programs'
  and app_private.has_permission('programs.write', app_private.storage_institution_id(name))
  and app_private.can_access_institution(app_private.storage_institution_id(name))
);
-- Intentionally no DELETE policy for training-programs. Byte removal requires
-- an explicitly approved retention decision and a privileged operation.

-- -----------------------------------------------------------------------------
-- Authoritative permission catalog (translated from permissions.js).
-- -----------------------------------------------------------------------------
insert into app_private.role_permissions (role, permissions) values
  ('supervisor', array[
    'platform.institutions.write', 'platform.users.write', 'platform.invitations.write',
    'platform.audit.read', 'reports.view', 'years.view', 'programs.write'
  ]),
  ('director', array[
    'students.write', 'students.delete', 'sections.write', 'attendance.write',
    'sessions.write', 'tests.write', 'barme.write', 'results.write',
    'hooper.write', 'measurements.write', 'programs.write', 'notes.write',
    'reports.export', 'conversations.write', 'audit.read', 'reports.view', 'years.view',
    'bulk.write', 'users.write', 'invitations.write', 'years.write',
    'tests.cancel', 'institutions.write'
  ]),
  ('admin', array[
    'students.write', 'students.delete', 'sections.write', 'attendance.write',
    'sessions.write', 'tests.write', 'barme.write', 'results.write',
    'hooper.write', 'measurements.write', 'programs.write', 'notes.write',
    'reports.export', 'conversations.write', 'audit.read', 'reports.view', 'years.view',
    'bulk.write', 'users.write', 'invitations.write'
  ]),
  ('coach', array[
    'reports.view', 'years.view', 'audit.read', 'sessions.write', 'hooper.write', 'attendance.write', 'notebook.write'
  ])
on conflict (role) do update set permissions = excluded.permissions, updated_at = now();

-- -----------------------------------------------------------------------------
-- Institution bootstrap. Creates only the four real test definitions and two
-- empty SUR20 drafts. It is idempotent and audited by table triggers.
-- -----------------------------------------------------------------------------
create or replace function app.seed_institution_defaults(p_institution_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_key text;
begin
  if not app_private.can_access_institution(p_institution_id)
     or not (
       app_private.has_permission('institutions.write', p_institution_id)
       or (
         app_private.current_role() = 'supervisor'
         and app_private.has_permission('platform.institutions.write')
       )
     ) then
    raise exception 'not authorized to seed this institution' using errcode = '42501';
  end if;

  foreach v_key in array array['hold', 'forearm', 'abs', 'navette']
  loop
    insert into public.test_definitions (institution_id, key, enabled, seconds)
    values (p_institution_id, v_key, true, v_key = 'hold')
    on conflict (institution_id, key) do nothing;
  end loop;

  insert into public.sur20_barmes (institution_id, gender, version, label, levels, warnings, active, archived)
  values
    (p_institution_id, 'male', 1, 'SUR20 homme — brouillon', '{}'::jsonb, '[]'::jsonb, false, false),
    (p_institution_id, 'female', 1, 'SUR20 femme — brouillon', '{}'::jsonb, '[]'::jsonb, false, false)
  on conflict (institution_id, gender, version) do nothing;
end;
$$;

create or replace function app.my_context()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_role public.app_role := app_private.current_role();
begin
  return jsonb_build_object(
    'user_id', auth.uid(),
    'role', v_role,
    'active', app_private.is_active_user(),
    'institution_ids', coalesce(
      (select jsonb_agg(x) from app_private.accessible_institution_ids() x), '[]'::jsonb
    ),
    'permissions', coalesce(
      (select to_jsonb(rp.permissions) from app_private.role_permissions rp where rp.role = v_role),
      '[]'::jsonb
    )
  );
end;
$$;

grant execute on function app.seed_institution_defaults(uuid), app.my_context() to authenticated;
-- Storage object policies call this helper as the querying role.
grant execute on function app_private.storage_institution_id(text) to authenticated;

comment on function app.seed_institution_defaults(uuid) is
  'Idempotent bootstrap of the four real tests and two empty SUR20 drafts. No BAREME values are invented.';
