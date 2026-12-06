-- Migration 0023 - conversation tenant integrity (reconstructed from the live schema on 2026-11-30; not the original historical SQL body).
-- Reconstructed from the live Supabase schema on 2026-11-30.
-- Reproducible reconstruction; not the original historical SQL.
begin;
create unique index if not exists conversations_id_institution_unique
  on public.conversations (id, institution_id);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'messages_conversation_tenant_fkey') then
    alter table public.messages add constraint messages_conversation_tenant_fkey
      foreign key (conversation_id, institution_id)
      references public.conversations (id, institution_id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'conversation_participants_conversation_tenant_fkey') then
    alter table public.conversation_participants add constraint conversation_participants_conversation_tenant_fkey
      foreign key (conversation_id, institution_id)
      references public.conversations (id, institution_id) on delete cascade;
  end if;
end $$;
create or replace function app_private.assert_institution_lineage()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare v_row jsonb := to_jsonb(NEW); v_owner uuid;
begin
  if v_row ? 'student_id' and v_row->>'student_id' is not null then
    select s.institution_id into v_owner from public.students s where s.id = (v_row->>'student_id')::uuid;
    if v_owner is null or v_owner <> NEW.institution_id then raise exception 'student does not belong to the target institution' using errcode = '23514'; end if;
  end if;
  if v_row ? 'section_id' and v_row->>'section_id' is not null then
    select s.institution_id into v_owner from public.sections s where s.id = (v_row->>'section_id')::uuid;
    if v_owner is null or v_owner <> NEW.institution_id then raise exception 'section does not belong to the target institution' using errcode = '23514'; end if;
  end if;
  if v_row ? 'training_year_id' and v_row->>'training_year_id' is not null then
    select y.institution_id into v_owner from public.training_years y
    where y.id = (v_row->>'training_year_id')::uuid and (TG_OP <> 'INSERT' or (not y.archived and not y.deletion_pending));
    if v_owner is null and TG_OP <> 'INSERT' then
      select a.institution_id into v_owner from public.year_deletion_archive a where a.original_year_id = (v_row->>'training_year_id')::uuid;
    end if;
    if v_owner is null or v_owner <> NEW.institution_id then raise exception 'training year does not belong to the target institution' using errcode = '23514'; end if;
  end if;
  if v_row ? 'conversation_id' and v_row->>'conversation_id' is not null then
    select c.institution_id into v_owner from public.conversations c where c.id = (v_row->>'conversation_id')::uuid;
    if v_owner is null or v_owner <> NEW.institution_id then raise exception 'conversation does not belong to the target institution' using errcode = '23514'; end if;
  end if;
  if v_row ? 'barme_id' and v_row->>'barme_id' is not null and v_row->>'barme_system' = 'sur20' then
    select b.institution_id into v_owner from public.sur20_barmes b where b.id = (v_row->>'barme_id')::uuid;
    if v_owner is null or v_owner <> NEW.institution_id then raise exception 'BAREME version does not belong to the target institution' using errcode = '23514'; end if;
  end if;
  return NEW;
end;
$function$;
drop trigger if exists trg_assert_institution_lineage on public.messages;
create trigger trg_assert_institution_lineage before insert or update on public.messages for each row execute function app_private.assert_institution_lineage();
drop trigger if exists trg_assert_institution_lineage on public.conversation_participants;
create trigger trg_assert_institution_lineage before insert or update on public.conversation_participants for each row execute function app_private.assert_institution_lineage();
commit;
