// Mission 3 regression tests (corrected 0012, hosted-schema aligned).
//
// These are LOCAL unit/mock/static tests only. They do not connect to Supabase,
// do not execute SQL and are not a substitute for PostgreSQL/RLS integration
// tests. The companion supabase/tests/institution-creation.integration.sql file
// is a not-executed test plan for a disposable database.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  fileURLToPath
} from 'node:url'

import {
  createRepositories
} from '../src/lib/supabase/repositories.js'

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = relative => fs.readFileSync(path.join(appDir, relative), 'utf8')

const migration = read('supabase/migrations/0012_atomic_institution_creation.sql')
const repositoriesSource = read('src/lib/supabase/repositories.js')
const adapterSource = read('src/lib/supabase/dbAdapter.js')
const contextSource = read('src/context/AppContext.jsx')
const settingsSource = read('src/pages/SettingsPage.jsx')
const i18nSource = read('src/lib/i18n.js')
const masterSetup = read('supabase/MASTER_SETUP.sql')

function sliceBetween(startToken, endToken, label = startToken) {
  const start = migration.indexOf(startToken)
  const end = migration.indexOf(endToken, start)
  assert.ok(start >= 0 && end > start, `${label} must be present`)
  return migration.slice(start, end)
}

function rpcBody() {
  return sliceBetween(
    'create or replace function app.create_institution(',
    'comment on function app.create_institution',
    'create_institution definition'
  )
}

test('migration 0012 defines one atomic, security-definer creation RPC', () => {
  const body = rpcBody()
  assert.match(body, /returns public\.institutions/i)
  assert.match(body, /security definer/i)
  assert.match(body, /set search_path = ''/i)
  assert.match(body, /v_actor uuid := auth\.uid\(\)/i)
  assert.match(body, /app_private\.current_role\(\) is distinct from 'supervisor'::public\.app_role/i)
  assert.match(body, /app_private\.has_permission\('platform\.institutions\.write'\)/i)
  assert.match(body, /insert into public\.institutions \(code, name_ar, name_fr, name_en, created_by\)/i)
  assert.match(body, /values \(v_code, v_name_ar, v_name_fr, v_name_en, v_actor\)/i)
  assert.match(body, /perform app\.seed_institution_defaults\(v_institution\.id\)/i)
  assert.match(body, /return v_institution/i)
})

test('the RPC accepts no client creator, role, permission or access argument', () => {
  const signature = rpcBody().slice(0, rpcBody().indexOf('returns public.institutions'))
  assert.doesNotMatch(signature, /p_created_by|p_creator|p_role|p_permission|p_user_id/i)
  assert.doesNotMatch(rpcBody(), /insert\s+into\s+public\.supervisor_institution_access/i)
})

test('existing creator-access trigger function is neutralized and returns NEW', () => {
  const body = sliceBetween(
    'create or replace function app_private.grant_creator_access_to_new_institution()',
    'comment on function app_private.grant_creator_access_to_new_institution()'
  )
  assert.match(body, /returns trigger/i)
  assert.match(body, /return NEW/i)
  assert.doesNotMatch(body, /insert\s+into\s+public\.supervisor_institution_access/i)
  assert.doesNotMatch(body, /granted_by\s*=\s*auth\.uid\(\)/i)
})

test('creator access is derived from created_by in accessible_institution_ids', () => {
  const body = sliceBetween(
    'create or replace function app_private.accessible_institution_ids()',
    'comment on function app_private.accessible_institution_ids()'
  )
  assert.match(body, /from public\.supervisor_institution_access s/i)
  assert.match(body, /from public\.institutions i\s+where i\.created_by = auth\.uid\(\)\s+and app_private\.current_role\(\) = 'supervisor'::public\.app_role/i)
  assert.match(body, /from public\.institution_memberships m[\s\S]{0,220}m\.status = 'active'/i)
})

test('role_for_institution recognizes creator-derived supervisor access', () => {
  const body = sliceBetween(
    'create or replace function app_private.role_for_institution(p_institution_id uuid)',
    'comment on function app_private.role_for_institution(uuid)'
  )
  assert.match(body, /when app_private\.current_role\(\) = 'supervisor'::public\.app_role/i)
  assert.match(body, /from public\.supervisor_institution_access s[\s\S]{0,180}s\.institution_id = p_institution_id/i)
  assert.match(body, /from public\.institutions i[\s\S]{0,180}i\.created_by = auth\.uid\(\)/i)
  assert.match(body, /from public\.institution_memberships m[\s\S]{0,220}m\.institution_id = p_institution_id[\s\S]{0,120}m\.status = 'active'/i)
})

test('current_role remains platform-only and is not replaced in 0012', () => {
  assert.doesNotMatch(migration, /create or replace function app_private\.current_role\(\)/i)
  assert.doesNotMatch(migration, /coalesce\([\s\S]{0,200}institution_memberships[\s\S]{0,120}platform_role/i)
})

test('institutions_update preserves director institution-scoped permission and platform permission', () => {
  const body = sliceBetween(
    'alter policy institutions_update on public.institutions',
    'revoke insert on public.institutions from authenticated, anon;'
  )
  assert.match(body, /app_private\.has_permission\('institutions\.write', id\)/i)
  assert.match(body, /app_private\.has_permission\('platform\.institutions\.write'\)/i)
  assert.match(body, /app_private\.can_access_institution\(id\)/i)
})

test('seed authorization remains institution-scoped', () => {
  const body = sliceBetween(
    'create or replace function app.seed_institution_defaults(p_institution_id uuid)',
    'comment on function app.seed_institution_defaults(uuid)'
  )
  assert.match(body, /can_access_institution\(p_institution_id\)/i)
  assert.match(body, /has_permission\('institutions\.write', p_institution_id\)/i)
  assert.match(body, /has_permission\('platform\.institutions\.write'\)/i)
  assert.doesNotMatch(body, /has_permission\('institutions\.write'\)\s*or\s*\(/i)
})

test('created_by is immutable and direct client creation is closed', () => {
  assert.match(migration, /protect_institution_created_by/i)
  assert.match(migration, /OLD\.created_by is distinct from NEW\.created_by/i)
  assert.match(migration, /revoke insert on public\.institutions from authenticated, anon/i)
  assert.match(migration, /alter policy institutions_insert[\s\S]{0,160}with check \(false\)/i)
})

test('grant/revoke supervisor access are institution-scoped and reject self-grant', () => {
  const grant = sliceBetween(
    'create or replace function app.grant_supervisor_access(p_user_id uuid, p_institution_id uuid)',
    'create or replace function app.revoke_supervisor_access(p_user_id uuid, p_institution_id uuid)'
  )
  const revokeBody = migration.slice(
    migration.indexOf('create or replace function app.revoke_supervisor_access(p_user_id uuid, p_institution_id uuid)')
  )
  assert.match(grant, /has_permission\('platform\.users\.write'\)/i)
  assert.match(grant, /p_user_id = auth\.uid\(\)/i)
  assert.match(grant, /can_access_institution\(p_institution_id\)/i)
  assert.match(revokeBody, /has_permission\('platform\.users\.write'\)/i)
  assert.match(revokeBody, /can_access_institution\(p_institution_id\)/i)
})

test('frontend invokes app.create_institution exactly once', () => {
  assert.equal((repositoriesSource.match(/\.rpc\('create_institution'/g) || []).length, 1)
  assert.match(adapterSource, /repos\.createInstitution\(\{/i)
  assert.match(contextSource, /createInstitutionRemote\(db, user, data\)/i)
})

test('the old grant + seed + direct insert sequence is absent', () => {
  assert.doesNotMatch(adapterSource, /grantSupervisorAccess|seedInstitutionDefaults/i)
  assert.doesNotMatch(repositoriesSource, /grant_supervisor_access|seed_institution_defaults/i)
  assert.doesNotMatch(adapterSource, /insertRows\('institutions'/i)
  assert.match(adapterSource, /institution_creation_requires_rpc/i)
  assert.match(settingsSource, /code === '42501'/)
  assert.match(settingsSource, /code === '23505'/)
  assert.doesNotMatch(i18nSource, /created_by/)
})

test('one repository call issues exactly one schema-scoped create_institution RPC', async () => {
  const calls = []
  const client = {
    schema(name) {
      calls.push({ kind: 'schema', name })
      return {
        rpc(fn, args) {
          calls.push({ kind: 'rpc', fn, args })
          return Promise.resolve({
            data: [{ id: '22222222-2222-4222-8222-222222222222', code: 'ATOMIC', name_ar: 'ذرية', created_by: 'user-1' }],
            error: null
          })
        }
      }
    }
  }
  const repositories = createRepositories(client)
  const row = await repositories.createInstitution({ code: 'ATOMIC', nameAr: 'ذرية', nameFr: '', nameEn: '' })
  assert.deepEqual(calls, [
    { kind: 'schema', name: 'app' },
    { kind: 'rpc', fn: 'create_institution', args: { p_code: 'ATOMIC', p_name_ar: 'ذرية', p_name_fr: '', p_name_en: '' } }
  ])
  assert.equal(row.code, 'ATOMIC')
})

test('migration 0012 is additive and included in the clean bootstrap', () => {
  assert.doesNotMatch(migration, /drop\s+(table|column|policy|constraint)\b/i)
  assert.doesNotMatch(migration, /delete\s+from\s+public\.(institutions|profiles|institution_memberships|sections|training_years|students|results|attendance|programs)\b/i)
  assert.match(migration, /delete from public\.supervisor_institution_access/i)
  assert.ok(masterSetup.includes('0012_atomic_institution_creation.sql'))
})

test('the real PostgreSQL integration test plan exists but is explicitly not executed', () => {
  const plan = read('supabase/tests/institution-creation.integration.sql')
  assert.match(plan, /NOT EXECUTED/i)
  assert.match(plan, /authorized supervisor creates an institution/i)
  assert.match(plan, /no self-grant row/i)
  assert.match(plan, /role_for_institution/i)
  assert.match(plan, /cannot access unrelated institution/i)
  assert.match(plan, /seed failure rolls back/i)
})