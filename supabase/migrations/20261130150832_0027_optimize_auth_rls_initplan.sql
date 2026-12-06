-- Migration 0027 - optimize auth RLS initplan (reconstructed from the live schema on 2026-11-30; not the original historical SQL body).
-- Reconstructed performance migration based on live RLS policy definitions.
-- Wrap auth.uid()/auth.jwt()/auth.role() calls in scalar SELECTs to enable
-- PostgreSQL initPlan evaluation. Policy names, commands, roles and mode kept.
begin;
do $migration$
declare
  p record;
  v_roles text;
  v_using text;
  v_check text;
  v_sql text;
begin
  for p in
    select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
    from pg_policies
    where schemaname = 'public'
    order by tablename, policyname
  loop
    select string_agg(quote_ident(role_name::text), ', ' order by role_name::text)
      into v_roles
    from unnest(p.roles) as role_name;

    v_using := p.qual;
    v_check := p.with_check;
    if v_using is not null then
 v_using := regexp_replace(v_using, 'auth\.uid\(\)', '(select auth.uid())', 'gi');
 v_using := regexp_replace(v_using, 'auth\.jwt\(\)', '(select auth.jwt())', 'gi');
 v_using := regexp_replace(v_using, 'auth\.role\(\)', '(select auth.role())', 'gi');
    end if;
    if v_check is not null then
 v_check := regexp_replace(v_check, 'auth\.uid\(\)', '(select auth.uid())', 'gi');
 v_check := regexp_replace(v_check, 'auth\.jwt\(\)', '(select auth.jwt())', 'gi');
 v_check := regexp_replace(v_check, 'auth\.role\(\)', '(select auth.role())', 'gi');
    end if;

    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
 v_sql := format(
      'create policy %I on %I.%I as %s for %s to %s',
      p.policyname, p.schemaname, p.tablename,
 lower(p.permissive), p.cmd, coalesce(v_roles, 'public')
    );
    if v_using is not null then
 v_sql := v_sql || format(' using (%s)', v_using);
    end if;
    if v_check is not null then
 v_sql := v_sql || format(' with check (%s)', v_check);
    end if;
    execute v_sql;
  end loop;
end
$migration$;
commit;
