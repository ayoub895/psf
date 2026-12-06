-- =============================================================================
-- PERFORMANCE SPORTIVE — NEW SUPABASE IMPLEMENTATION
-- Migration 0001 — Foundations: schemas, extensions, enumerations
-- =============================================================================
-- Prerequisites:
--   * Empty Supabase database (no existing application schema).
--   * Migration executed in numeric order by the Supabase migration runner.
--     If applied manually with psql, use: psql -v ON_ERROR_STOP=1 -1 -f <file>
--   * No remote operation is performed by this repository itself.
--
-- Scope: schemas and shared enum types only. No application table is created
-- here; every later migration depends on these objects.
-- =============================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Application API schema (SECURITY DEFINER RPC entry points).
create schema if not exists app;

-- Private helper schema. No table privileges are ever granted here; 0010 grants
-- only schema USAGE and EXECUTE on the named helpers that RLS must evaluate.
create schema if not exists app_private;

revoke all on schema app_private from public, anon, authenticated, service_role;
grant usage on schema app to authenticated;
grant usage on schema public to authenticated;

-- -----------------------------------------------------------------------------
-- Enumerations. DO blocks make the migration safely re-runnable at the type
-- level without changing existing enumeration values.
-- -----------------------------------------------------------------------------

do $$ begin
  create type public.app_role as enum ('supervisor', 'platform_owner', 'director', 'admin', 'coach');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.membership_status as enum ('pending', 'active', 'rejected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.invitation_status as enum ('sent', 'accepted', 'expired', 'cancelled', 'revoked');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.year_status as enum ('planning', 'active', 'closed', 'archived');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.result_status as enum ('pending', 'performed', 'exempt');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.attendance_status as enum ('present', 'absent', 'late');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.absence_reason as enum ('ordinary', 'permission', 'exempt', 'duty');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.hooper_classification as enum ('excellent', 'good', 'moderate', 'poor', 'very_poor');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.gender as enum ('male', 'female');
exception when duplicate_object then null; end $$;

comment on type public.app_role is
  'Public roles are platform_owner, director, admin and coach. The legacy supervisor enum label is retained only as an internal compatibility sentinel and is never assignable to a user or membership.';

comment on schema app_private is
  'Private SECURITY DEFINER helpers. No direct privileges are granted to client roles.';
