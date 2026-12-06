-- =============================================================================
-- Migration 0010 — Audited RPC entry points and final privilege hardening.
-- Depends on: 0009_rls_policies.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Invitations and membership
-- -----------------------------------------------------------------------------
create or replace function app.create_invitation(
  p_email text, p_name text, p_role text, p_institution_id uuid
)
returns table(invitation_id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_role public.app_role := app_private.normalize_role_text(p_role);
  v_token text;
  v_id uuid;
  v_expires timestamptz := now() + interval '7 days';
begin
  if not app_private.can_invite_role(v_role, p_institution_id) then
    raise exception 'not authorized to invite this role into this institution' using errcode = '42501';
  end if;
  if p_email is null or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  if p_name is null or btrim(p_name) = '' then
    raise exception 'name is required' using errcode = '22023';
  end if;
  if exists (
    select 1
    from public.institution_memberships m
    join public.profiles pr on pr.id = m.user_id
    where pr.email = lower(btrim(p_email))
      and m.institution_id = p_institution_id
      and m.status in ('active', 'pending')
  ) then
    raise exception 'this account already has an active or pending membership in the institution' using errcode = '23505';
  end if;
  if exists (
    select 1 from public.invitations i
    where i.email = lower(btrim(p_email))
      and i.institution_id = p_institution_id
      and i.status = 'sent'
      and i.expires_at > now()
  ) then
    raise exception 'a live invitation already exists for this email and institution' using errcode = '23505';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.invitations (
    token_hash, email, name, role, institution_id, invited_by, invited_by_name, expires_at, last_sent_at
  ) values (
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    lower(btrim(p_email)), btrim(p_name), v_role, p_institution_id, auth.uid(),
    coalesce(app_private.audit_actor_name(), ''), v_expires, now()
  ) returning id into v_id;

  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  values (v_id, 'created', auth.uid(), jsonb_build_object('role', v_role::text));

  return query select v_id, v_token, v_expires;
end;
$$;

create or replace function app.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.invitations;
  v_user auth.users;
  v_profile_id uuid;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_token is null or btrim(p_token) = '' then
    raise exception 'invitation token required' using errcode = '22023';
  end if;

  select * into v_inv
  from public.invitations
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    and status = 'sent'
    and expires_at > now();

  if not found then
    raise exception 'invalid, expired or already used invitation' using errcode = '42501';
  end if;

  select * into v_user from auth.users where id = auth.uid();
  if not found or v_user.email is null or lower(v_user.email) <> v_inv.email then
    raise exception 'authenticated email does not match the invitation' using errcode = '42501';
  end if;
  if v_user.email_confirmed_at is null then
    raise exception 'email identity must be verified before accepting' using errcode = '42501';
  end if;

  if exists (select 1 from public.profiles pr where pr.email = v_inv.email and pr.id <> auth.uid()) then
    raise exception 'email already belongs to another account' using errcode = '23505';
  end if;

  select id into v_profile_id from public.profiles where id = auth.uid();
  if v_profile_id is null then
    insert into public.profiles (id, email, full_name)
    values (auth.uid(), v_inv.email, v_inv.name)
    returning id into v_profile_id;
  elsif (select email from public.profiles where id = auth.uid()) <> v_inv.email then
    raise exception 'profile email does not match the invitation' using errcode = '42501';
  end if;

  insert into public.institution_memberships (
    user_id, institution_id, role, status, email_verified_at
  ) values (
    auth.uid(), v_inv.institution_id, v_inv.role, 'pending', v_user.email_confirmed_at
  )
  on conflict (user_id, institution_id) do update
    set role = excluded.role,
        status = 'pending',
        rejected_by = null,
        rejected_at = null,
        rejection_reason = null
    where public.institution_memberships.status = 'rejected';

  update public.invitations set status = 'accepted', accepted_at = now() where id = v_inv.id;
  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  values (v_inv.id, 'accepted', auth.uid(), jsonb_build_object('institution_id', v_inv.institution_id));

  -- Acceptance NEVER activates membership. Supervisor approval is mandatory.
  return v_inv.institution_id;
end;
$$;

create or replace function app.resend_invitation(p_invitation_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_inv public.invitations; v_token text;
begin
  select * into v_inv from public.invitations where id = p_invitation_id;
  if not found or v_inv.status <> 'sent'
     or not app_private.has_permission('invitations.write', v_inv.institution_id) then
    raise exception 'only a live invitation can be resent' using errcode = '42501';
  end if;
  if v_inv.institution_id is not null and not app_private.can_access_institution(v_inv.institution_id) then
    raise exception 'institution scope violation' using errcode = '42501';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  update public.invitations
  set token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex'),
      expires_at = now() + interval '7 days',
      last_sent_at = now(),
      resend_count = resend_count + 1
  where id = p_invitation_id;
  insert into public.invitation_events (invitation_id, event_type, actor_id)
  values (p_invitation_id, 'resent', auth.uid());
  return v_token;
end;
$$;

create or replace function app.cancel_invitation(p_invitation_id uuid, p_reason text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_inv public.invitations;
begin
  select * into v_inv from public.invitations where id = p_invitation_id;
  if not found or v_inv.status <> 'sent'
     or not app_private.has_permission('invitations.write', v_inv.institution_id) then
    raise exception 'only a live invitation can be cancelled' using errcode = '42501';
  end if;
  if v_inv.institution_id is not null and not app_private.can_access_institution(v_inv.institution_id) then
    raise exception 'institution scope violation' using errcode = '42501';
  end if;
  update public.invitations
  set status = 'cancelled', cancelled_at = now(), token_hash = encode(extensions.digest(encode(extensions.gen_random_bytes(32),'hex'),'sha256'),'hex')
  where id = p_invitation_id;
  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  values (p_invitation_id, 'cancelled', auth.uid(), jsonb_build_object('reason', p_reason));
end;
$$;

create or replace function app.approve_membership(p_membership_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_mem public.institution_memberships;
begin
  if app_private.current_role() <> 'supervisor' or not app_private.has_permission('platform.users.write') then
    raise exception 'only a supervisor may approve membership' using errcode = '42501';
  end if;
  select * into v_mem from public.institution_memberships where id = p_membership_id;
  if not found or v_mem.status <> 'pending' then
    raise exception 'membership is not pending' using errcode = '42501';
  end if;
  if v_mem.email_verified_at is null then
    raise exception 'email identity is not verified' using errcode = '42501';
  end if;
  update public.institution_memberships
  set status = 'active', approved_by = auth.uid(), approved_at = now()
  where id = p_membership_id;
  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  select i.id, 'approval_granted', auth.uid(), jsonb_build_object('membership_id', p_membership_id)
  from public.invitations i
  where i.email = (select email from public.profiles where id = v_mem.user_id)
    and i.institution_id = v_mem.institution_id
    and i.status = 'accepted';
end;
$$;

create or replace function app.reject_membership(p_membership_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_mem public.institution_memberships;
begin
  if app_private.current_role() <> 'supervisor' or not app_private.has_permission('platform.users.write') then
    raise exception 'only a supervisor may reject membership' using errcode = '42501';
  end if;
  select * into v_mem from public.institution_memberships where id = p_membership_id;
  if not found or v_mem.status <> 'pending' then
    raise exception 'membership is not pending' using errcode = '42501';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'rejection reason is required' using errcode = '22023';
  end if;
  update public.institution_memberships
  set status = 'rejected', rejected_by = auth.uid(), rejected_at = now(), rejection_reason = btrim(p_reason)
  where id = p_membership_id;
  insert into public.invitation_events (invitation_id, event_type, actor_id, detail)
  select i.id, 'approval_rejected', auth.uid(), jsonb_build_object('membership_id', p_membership_id, 'reason', p_reason)
  from public.invitations i
  where i.email = (select email from public.profiles where id = v_mem.user_id)
    and i.institution_id = v_mem.institution_id
    and i.status = 'accepted';
end;
$$;

create or replace function app.grant_supervisor_access(p_user_id uuid, p_institution_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if app_private.current_role() <> 'supervisor' or not app_private.has_permission('platform.users.write') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  insert into public.supervisor_institution_access (user_id, institution_id, granted_by)
  values (p_user_id, p_institution_id, auth.uid())
  on conflict do nothing;
end;
$$;

create or replace function app.revoke_supervisor_access(p_user_id uuid, p_institution_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if app_private.current_role() <> 'supervisor' or not app_private.has_permission('platform.users.write') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  delete from public.supervisor_institution_access
  where user_id = p_user_id and institution_id = p_institution_id;
end;
$$;

create or replace function app.update_my_profile(p_full_name text, p_phone text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  update public.profiles
  set full_name = coalesce(btrim(p_full_name), full_name), phone = p_phone
  where id = auth.uid();
end;
$$;

create or replace function app.expire_invitations()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  insert into public.invitation_events (invitation_id, event_type, detail)
  select i.id, 'expired', jsonb_build_object('expires_at', i.expires_at)
  from public.invitations i
  where i.status = 'sent' and i.expires_at <= now();
  update public.invitations set status = 'expired'
  where status = 'sent' and expires_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- Domain RPCs with atomic history/archiving
-- -----------------------------------------------------------------------------
create or replace function app.set_result_status(p_result_id uuid, p_status public.result_status, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_res public.results;
begin
  select * into v_res from public.results where id = p_result_id;
  if not found or not app_private.has_permission('results.write', v_res.institution_id) then
    raise exception 'result not found or out of scope' using errcode = '42501';
  end if;
  perform set_config('app.status_reason', coalesce(p_reason, ''), true);
  update public.results
  set status = p_status,
      excluded = case p_status when 'exempt' then true when 'performed' then false else excluded end,
      status_updated_by = auth.uid(),
      status_updated_at = now()
  where id = p_result_id;
  perform set_config('app.status_reason', '', true);
end;
$$;

create or replace function app.mark_rehab_handled(p_student_id uuid, p_triggered_at date)
returns void language plpgsql security definer set search_path = '' as $$
declare v_student public.students;
begin
  select * into v_student from public.students where id = p_student_id;
  if not found or not app_private.has_permission('attendance.write', v_student.institution_id) then
    raise exception 'student not found or out of scope' using errcode = '42501';
  end if;
  insert into public.rehab_handled (institution_id, student_id, triggered_at, marked_by)
  values (v_student.institution_id, p_student_id, p_triggered_at, auth.uid())
  on conflict (student_id, triggered_at) do nothing;
end;
$$;

create or replace function app.activate_sur20_barme(p_barme_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_b public.sur20_barmes;
begin
  select * into v_b from public.sur20_barmes where id = p_barme_id;
  if not found or not app_private.has_permission('barme.write', v_b.institution_id) then
    raise exception 'BAREME not found or out of scope' using errcode = '42501';
  end if;
  if v_b.archived or jsonb_array_length(coalesce(v_b.warnings, '[]'::jsonb)) > 0 then
    raise exception 'BAREME has warnings or is archived and cannot be activated' using errcode = '23514';
  end if;
  update public.sur20_barmes set active = false
  where institution_id = v_b.institution_id and gender = v_b.gender and active;
  update public.sur20_barmes set active = true where id = p_barme_id;
end;
$$;

create or replace function app.request_year_deletion(p_year_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_year public.training_years;
begin
  select * into v_year from public.training_years where id = p_year_id;
  if not found or not app_private.has_permission('years.write', v_year.institution_id) then
    raise exception 'year not found or out of scope' using errcode = '42501';
  end if;
  if v_year.status = 'active' and not v_year.archived then
    raise exception 'an active year cannot be requested for deletion' using errcode = '23514';
  end if;
  update public.training_years
  set deletion_pending = true, deletion_requested_by = auth.uid(), deletion_requested_at = now()
  where id = p_year_id;
end;
$$;

create or replace function app.permanently_delete_year(p_year_id uuid, p_confirmation text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_year public.training_years;
  v_counts jsonb;
begin
  if p_confirmation is distinct from 'PERMANENT_DELETE' then
    raise exception 'permanent year deletion requires exact confirmation' using errcode = '42501';
  end if;
  select * into v_year from public.training_years where id = p_year_id;
  if not found
     or app_private.role_for_institution(v_year.institution_id) <> 'director'::public.app_role
     or not app_private.has_permission('years.write', v_year.institution_id) then
    raise exception 'year not found or out of scope' using errcode = '42501';
  end if;
  if v_year.status = 'active' or not v_year.archived or not v_year.deletion_pending then
    raise exception 'year must be archived with a pending deletion request' using errcode = '23514';
  end if;

  select jsonb_build_object(
    'students', (select count(*) from public.students where training_year_id = p_year_id),
    'results', (select count(*) from public.results where training_year_id = p_year_id),
    'attendance', (select count(*) from public.attendance where training_year_id = p_year_id),
    'hooper', (select count(*) from public.hooper where training_year_id = p_year_id),
    'measurements', (select count(*) from public.measurements where training_year_id = p_year_id),
    'sessions', (select count(*) from public.sessions where training_year_id = p_year_id)
  ) into v_counts;

  insert into public.year_deletion_archive (
    institution_id, original_year_id, label, start_date, end_date, status, linked_counts,
    deletion_requested_by, deletion_requested_at, deleted_by, original_row
  ) values (
    v_year.institution_id, v_year.id, v_year.label, v_year.start_date, v_year.end_date,
    v_year.status::text, v_counts, v_year.deletion_requested_by, v_year.deletion_requested_at,
    auth.uid(), to_jsonb(v_year)
  );
  delete from public.training_years where id = p_year_id;
end;
$$;

create or replace function app.permanently_delete_program(p_program_id uuid, p_confirmation text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_prog public.programs;
begin
  if p_confirmation is distinct from 'PERMANENT_DELETE' then
    raise exception 'permanent program deletion requires exact confirmation' using errcode = '42501';
  end if;
  select * into v_prog from public.programs where id = p_program_id;
  if not found
     or app_private.role_for_institution(v_prog.institution_id) not in ('director', 'admin')
     or not app_private.has_permission('programs.write', v_prog.institution_id) then
    raise exception 'program not found or out of scope' using errcode = '42501';
  end if;
  if not v_prog.archived then
    raise exception 'program must be archived before permanent deletion' using errcode = '23514';
  end if;

  insert into public.program_deletion_archive (
    institution_id, original_program_id, title, file_name, mime_type, size_bytes,
    storage_path, version, lineage, supersedes_id, archived_at, deleted_by, original_row
  ) values (
    v_prog.institution_id, v_prog.id, v_prog.title, v_prog.file_name, v_prog.mime_type,
    v_prog.size_bytes, v_prog.storage_path, v_prog.version,
    jsonb_build_object('supersedes_id', v_prog.supersedes_id, 'uploaded_by', v_prog.uploaded_by),
    v_prog.supersedes_id, v_prog.archived_at, auth.uid(), to_jsonb(v_prog)
  );
  delete from public.programs where id = p_program_id;
  -- Storage objects are retained by policy; byte removal remains an unresolved decision.
end;
$$;

create or replace function app.supervisor_audit(p_institution_id uuid)
returns table(occurred_at timestamptz, action text, entity_type text, entity_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  if app_private.current_role() is distinct from 'supervisor'::public.app_role
     or not app_private.has_permission('platform.audit.read') then
    raise exception 'platform audit permission required' using errcode = '42501';
  end if;
  if p_institution_id is not null and not app_private.can_access_institution(p_institution_id) then
    raise exception 'explicit institution access required' using errcode = '42501';
  end if;
  return query
  select a.occurred_at, a.action, a.entity_type, a.entity_id
  from public.audit_log a
  where (
    (p_institution_id is null
      and a.institution_id is null
      and a.entity_type in ('database', 'institution'))
    or
    (p_institution_id is not null
      and a.institution_id = p_institution_id
      and a.entity_type in ('institution', 'training_year', 'sur20_barme', 'barme', 'section', 'test_definition', 'training_program'))
  )
  order by a.occurred_at desc;
end;
$$;

-- -----------------------------------------------------------------------------
-- Privileges: revoke broad defaults, grant the exact minimum.
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;
revoke all on schema app from anon;
revoke all on schema app_private from anon, authenticated, service_role;

grant usage on schema public to authenticated;
grant usage on schema app to authenticated;
-- RLS policies call named app_private helpers as the querying role. They need
-- schema USAGE plus EXECUTE on those helpers; they receive NO table privileges
-- in app_private, and all helpers are SECURITY DEFINER with a pinned search_path.
grant usage on schema app_private to authenticated;

grant select on public.institutions, public.institution_logo_history, public.profiles,
  public.institution_memberships, public.supervisor_institution_access,
  public.invitations, public.invitation_events, public.legacy_barmes,
  public.result_status_history, public.audit_log, public.year_deletion_archive,
  public.program_deletion_archive, public.barme_cleanup_log to authenticated;

grant select, insert, update on public.institutions, public.sections, public.training_years,
  public.test_definitions, public.sur20_barmes, public.students, public.results,
  public.attendance, public.hooper, public.measurements, public.programs to authenticated;

grant select, insert, update on public.sections, public.student_notes,
  public.coach_notebook to authenticated;
grant delete on public.sections, public.student_notes, public.coach_notebook to authenticated;

grant select, insert on public.sessions, public.rehab_handled, public.conversations,
  public.conversation_participants, public.messages, public.message_reads to authenticated;
grant select, insert, delete on public.test_cancellations to authenticated;

-- The stored token hash is never exposed through table SELECT. RPCs still use
-- it internally for redemption; clients receive no hash column.
revoke select (token_hash) on public.invitations from authenticated;

-- Policy helper functions must remain executable for RLS evaluation.
grant execute on function app_private.current_role(), app_private.is_active_user(),
  app_private.has_permission(text), app_private.has_permission(text, uuid),
  app_private.accessible_institution_ids(), app_private.role_for_institution(uuid),
  app_private.can_access_institution(uuid), app_private.can_invite_role(public.app_role, uuid),
  app_private.is_conversation_participant(uuid) to authenticated;

grant execute on all functions in schema app to authenticated;

comment on schema app is
  'Audited RPC entry points. No direct table write is required for invitation, approval or deletion workflows.';
