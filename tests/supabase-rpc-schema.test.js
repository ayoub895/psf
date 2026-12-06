// Regression tests for the supabase-js RPC schema selector.
//
// supabase-js does NOT accept a schema-qualified function name. App functions
// must be called as client.schema('app').rpc('<name>', args). These tests are
// purely local: they read source files and exercise a mock client, with no
// network access and no Supabase connection.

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

const RPC_SOURCES = [
  'src/lib/supabaseClient.js',
  'src/lib/supabase/authService.js',
  'src/lib/supabase/repositories.js',
  'src/pages/AuditPage.jsx',
  'supabase/functions/_shared/server.ts',
  'supabase/functions/invitation-email/index.ts',
  'supabase/functions/invitation-expiry/index.ts'
]

// Exact call counts keep the whole app RPC surface visible: an accidental
// deletion or a duplicated call fails the suite.
const EXPECTED_RPC_COUNTS = {
  // getBackendStatus (supabaseClient) + getContext (authService) +
  // requireContext (Edge _shared/server.ts). The dead getCurrentInstitutionId /
  // getCurrentRole compatibility helpers were removed in the master repair.
  my_context: 3,
  // Both invitation entry points share one redemption helper, so the RPC is
  // named once in the client source and cannot be duplicated accidentally.
  accept_invitation: 1,
  set_result_status: 1,
  year_cleanup_counts: 1,
  year_program_storage_paths: 1,
  archive_training_year: 1,
  request_year_deletion: 1,
  permanently_delete_year: 1,
  permanently_delete_program: 1,
  mark_rehab_handled: 1,
  create_invitation: 2,
  resend_invitation: 2,
  cancel_invitation: 3,
  approve_membership: 1,
  reject_membership: 1,
  expire_invitations: 2,
  conversation_members: 1,
  update_my_profile: 1,
  create_institution: 1,
  platform_owner_audit: 1
}

function rpcCalls(source) {
  const found = []
  const pattern = /\.rpc\s*\(\s*['"]([^'"]+)['"]/g
  let match
  while ((match = pattern.exec(source))) {
    const prefix = source.slice(Math.max(0, match.index - 100), match.index)
    found.push({
      fn: match[1],
      schemaScoped: /\.schema\(\s*['"]app['"]\s*\)\s*$/.test(prefix)
    })
  }
  return found
}

test('every app RPC call site selects the app schema before .rpc()', () => {
  for (const file of RPC_SOURCES) {
    const calls = rpcCalls(read(file))
    assert.ok(calls.length > 0, `${file} must contain RPC call sites`)
    for (const call of calls) {
      assert.equal(
        call.schemaScoped, true,
        `${file}: ${call.fn} must be invoked via .schema('app').rpc(...)`
      )
    }
  }
})

test('no RPC passes app.<name> as the function name', () => {
  for (const file of RPC_SOURCES) {
    assert.ok(
      !/\.rpc\s*\(\s*['"]app\./.test(read(file)),
      `${file} still uses the invalid .rpc('app.<name>') form`
    )
  }
})

test('the complete app RPC surface is still invoked with the same counts', () => {
  const counts = {}
  for (const file of RPC_SOURCES) {
    for (const call of rpcCalls(read(file))) {
      counts[call.fn] = (counts[call.fn] || 0) + 1
    }
  }
  assert.deepEqual(counts, EXPECTED_RPC_COUNTS)
})

test('table reads and writes remain on the public schema', () => {
  const all = RPC_SOURCES.map(read).join('\n')
  assert.ok(!/\.schema\(\s*['"]app['"]\s*\)\s*\.from\s*\(/.test(all),
    'app schema must never be used for .from() table access')
  assert.ok(!/db\s*:\s*\{[^}]*schema\s*:/.test(all),
    'the client default schema must not be switched to app')

  const repositories = read('src/lib/supabase/repositories.js')
  for (const table of ['students', 'results', 'attendance', 'coach_notebook', 'invitations']) {
    assert.ok(
      new RegExp(`client\\.from\\(['"]${table}['"]\\)`).test(repositories),
      `repository table access to ${table} must stay on the default (public) schema`
    )
  }
})

test('sign-in, membership checks and JWT verification are unchanged', () => {
  const clientFile = read('src/lib/supabaseClient.js')
  assert.ok(clientFile.includes('auth.signInWithPassword'))
  assert.ok(clientFile.includes('auth.getUser'))
  assert.ok(!clientFile.includes('withInstitutionScope'), 'dead scope helper must stay removed')

  const authFile = read('src/lib/supabase/authService.js')
  assert.ok(authFile.includes('auth.signInWithPassword'))
  assert.ok(!authFile.includes('auth.signUp'), 'invitation acceptance must not attempt duplicate signup')
  assert.ok(authFile.includes('auth.onAuthStateChange'))
  assert.ok(authFile.includes('MembershipNotActiveError'))
  assert.ok(authFile.includes('needsInvitationSession'))

  const server = read('supabase/functions/_shared/server.ts')
  assert.ok(server.includes('export function bearer('))
  assert.ok(server.includes('requirePermission'))
  assert.ok(server.includes('membership_not_active'))

  const config = read('supabase/config.toml')
  assert.equal((config.match(/verify_jwt\s*=\s*true/g) || []).length, 4)
})

test('invitation acceptance uses the Auth-link session, sets password, and never signs up a duplicate user', () => {
  const authFile = read('src/lib/supabase/authService.js')
  assert.ok(authFile.includes('acceptExistingSessionInvitation(token, password)'))
  assert.ok(authFile.includes('auth.updateUser({ password })'))
  assert.ok(authFile.includes('needsInvitationSession'))
  assert.ok(!authFile.includes('auth.signUp'))
  assert.equal(authFile.split('auth.signInWithPassword').length - 1, 1,
    'signInWithPassword must remain only in ordinary login, never in invitation acceptance')

  const appContext = read('src/context/AppContext.jsx')
  assert.ok(appContext.includes('acceptExistingSessionInvitation(token, password)'))
  assert.ok(!appContext.includes('acceptExistingSessionInvitation(inviteParam)'),
    'boot must not redeem the token before the recipient sets a password')

  const loginFile = read('src/pages/LoginPage.jsx')
  // The recipient-chosen password is mandatory in both modes (no known default).
  assert.ok(loginFile.includes('minLength={6}'))
  assert.ok(!loginFile.includes("t('auth.invitationEmail')} required"),
    'the invited email and session are checked before setting the recipient-chosen password')

  const server = read('supabase/functions/_shared/server.ts')
  assert.ok(server.includes("new URL('/', appUrl())"))
  assert.ok(!server.includes("new URL('/login'"))

  const migration = read('supabase/migrations/20261206020000_0040_invitation_acceptance_idempotent.sql')
  assert.ok(migration.includes("'active'"))
  assert.ok(!migration.includes('email_confirmed_at is null'))
  assert.ok(migration.includes("'membership_status', 'active'"))
  assert.ok(migration.includes("set_config('app.invitation_acceptance', 'on', true)"))
  assert.ok(migration.includes('validate_membership_transition'))
  assert.ok(migration.includes("if v_inv.status = 'accepted'"))
  assert.ok(migration.includes('for update'))
  assert.ok(migration.includes('return v_inv.institution_id'))
})

test('service-role remains server-only and limited to the Auth admin client', () => {
  const functionSources = RPC_SOURCES
    .filter(file => file.startsWith('supabase/functions/'))
    .map(read)
    .join('\n')
  assert.equal((functionSources.match(/SUPABASE_SERVICE_ROLE_KEY/g) || []).length, 1)

  const server = read('supabase/functions/_shared/server.ts')
  const adminBlock = server.slice(
    server.indexOf('export function adminClient()'),
    server.indexOf('/** Anon key + user JWT')
  )
  assert.ok(adminBlock.includes('SUPABASE_SERVICE_ROLE_KEY'))
  assert.ok(adminBlock.includes('createClient('))

  const email = read('supabase/functions/invitation-email/index.ts')
  assert.ok(email.includes('admin.auth.admin.inviteUserByEmail'))

  const browserSources = RPC_SOURCES
    .filter(file => file.startsWith('src/'))
    .map(read)
    .join('\n')
  assert.ok(!/SERVICE_ROLE|service_role/i.test(browserSources))
})

test('invitation lifecycle and expiry behavior are unchanged', () => {
  const email = read('supabase/functions/invitation-email/index.ts')
  assert.ok(email.includes("body.action === 'resend'"))
  assert.ok(email.includes('email_delivery_failed'))
  assert.ok(email.includes('inviteUserByEmail'))
  assert.ok(email.includes("'cancel_invitation'"))

  const expiry = read('supabase/functions/invitation-expiry/index.ts')
  assert.ok(expiry.includes('APPLICATION_INVITATION_VALIDITY_DAYS = 7'))
  assert.ok(expiry.includes("context.role !== 'platform_owner'"))

  const decision = read('supabase/functions/membership-decision/index.ts')
  assert.ok(decision.includes('notified: false'))
  assert.ok(decision.includes('auth_email_flow_is_auth_only'))
})

test('exposed schemas are documented as a hosted-project verification item', () => {
  const config = read('supabase/config.toml')
  assert.ok(/schemas\s*=\s*\[[^\]]*["']app["'][^\]]*\]/.test(config))

  const docs = [
    'supabase/docs/EDGE_FUNCTIONS.md',
    'supabase/docs/FRONTEND_INTEGRATION.md',
    'supabase/README.md',
    'supabase/functions/README.md',
    'src/lib/supabase/README.md'
  ].map(read).join('\n')
  assert.ok(/exposed schemas/i.test(docs))
  assert.ok(/unverified|not verified/i.test(docs))
})

test('repository RPC methods issue schema-scoped calls with original arguments', async () => {
  const calls = []
  const builder = () => {
    const chain = {}
    for (const method of ['select', 'eq', 'order', 'upsert', 'insert', 'delete', 'in', 'gte', 'lte']) {
      chain[method] = () => chain
    }
    chain.then = resolve => Promise.resolve({ data: [], error: null }).then(resolve)
    return chain
  }
  const client = {
    from(table) {
      calls.push({ kind: 'from', table })
      return builder()
    },
    schema(name) {
      calls.push({ kind: 'schema', name })
      return {
        rpc(fn, args) {
          calls.push({ kind: 'rpc', fn, args })
          const data = fn === 'create_invitation'
            ? [{ invitation_id: 'inv-1', token: 'token-once', expires_at: '2026-12-01' }]
            : []
          return Promise.resolve({ data, error: null })
        }
      }
    }
  }

  const repositories = createRepositories(client)
  await repositories.setResultStatus('result-1', 'performed', '')
  await repositories.yearCleanupCounts('year-1')
  await repositories.yearProgramStoragePaths('year-1')
  await repositories.archiveTrainingYear('year-1', 'retired at close')
  await repositories.requestYearDeletion('year-1')
  await repositories.permanentlyDeleteYear('year-1', 'PERMANENT_DELETE', 'retired at close')
  await repositories.permanentlyDeleteProgram('program-1', 'PERMANENT_DELETE')
  await repositories.markRehabHandled('student-1', '2026-11-25')
  await repositories.createInvitation('user@example.fr', 'Nom', 'coach', 'inst-1')
  await repositories.resendInvitation('inv-1')
  await repositories.cancelInvitation('inv-1', 'revoked')
  await repositories.approveMembership('membership-1')
  await repositories.rejectMembership('membership-1', 'reason')
  await repositories.expireInvitations()
  await repositories.updateMyProfile('Full Name', null)
  await repositories.listStudents('inst-1')

  const schemaCalls = calls.filter(call => call.kind === 'schema')
  assert.equal(schemaCalls.length, 15)
  assert.ok(schemaCalls.every(call => call.name === 'app'))

  const rpcCallsMade = calls.filter(call => call.kind === 'rpc')
  assert.deepEqual(rpcCallsMade.map(call => call.fn), [
    'set_result_status', 'year_cleanup_counts', 'year_program_storage_paths', 'archive_training_year', 'request_year_deletion', 'permanently_delete_year', 'permanently_delete_program', 'mark_rehab_handled',
    'create_invitation', 'resend_invitation', 'cancel_invitation',
    'approve_membership', 'reject_membership', 'expire_invitations', 'update_my_profile'
  ])
  assert.deepEqual(rpcCallsMade[0].args, {
    p_result_id: 'result-1', p_status: 'performed', p_reason: ''
  })
  assert.deepEqual(rpcCallsMade[1].args, { p_year_id: 'year-1' })
  assert.deepEqual(rpcCallsMade[2].args, { p_year_id: 'year-1' })
  assert.deepEqual(rpcCallsMade[3].args, { p_year_id: 'year-1', p_reason: 'retired at close' })
  assert.deepEqual(rpcCallsMade[4].args, { p_year_id: 'year-1' })
  assert.deepEqual(rpcCallsMade[5].args, { p_year_id: 'year-1', p_confirmation: 'PERMANENT_DELETE', p_reason: 'retired at close' })
  assert.deepEqual(rpcCallsMade[6].args, { p_program_id: 'program-1', p_confirmation: 'PERMANENT_DELETE' })
  assert.deepEqual(rpcCallsMade[7].args, { p_student_id: 'student-1', p_triggered_at: '2026-11-25' })
  assert.deepEqual(rpcCallsMade[8].args, {
    p_email: 'user@example.fr', p_name: 'Nom', p_role: 'coach', p_institution_id: 'inst-1'
  })
  assert.deepEqual(rpcCallsMade[9].args, { p_invitation_id: 'inv-1' })
  assert.deepEqual(rpcCallsMade[10].args, { p_invitation_id: 'inv-1', p_reason: 'revoked' })

  const fromCalls = calls.filter(call => call.kind === 'from')
  assert.equal(fromCalls.length, 1)
  assert.deepEqual(fromCalls[0], { kind: 'from', table: 'students' })
})

test('institution creation is one schema-scoped atomic RPC with no self-grant call', async () => {
  const calls = []
  const client = {
    schema(name) {
      calls.push({ kind: 'schema', name })
      return {
        rpc(fn, args) {
          calls.push({ kind: 'rpc', fn, args })
          return Promise.resolve({
            data: {
              id: '11111111-1111-4111-8111-111111111111',
              code: 'MAIN',
              name_ar: 'مؤسسة',
              name_fr: '',
              name_en: '',
              created_by: 'user-1',
              created_at: '2026-11-24T00:00:00.000Z',
              updated_at: '2026-11-24T00:00:00.000Z'
            },
            error: null
          })
        }
      }
    }
  }
  const repositories = createRepositories(client)
  const row = await repositories.createInstitution({
    code: 'MAIN', nameAr: 'مؤسسة', nameFr: '', nameEn: ''
  })

  const schemaCalls = calls.filter(call => call.kind === 'schema')
  const rpcCalls = calls.filter(call => call.kind === 'rpc')
  assert.deepEqual(schemaCalls, [{ kind: 'schema', name: 'app' }])
  assert.deepEqual(rpcCalls, [{
    kind: 'rpc',
    fn: 'create_institution',
    args: { p_code: 'MAIN', p_name_ar: 'مؤسسة', p_name_fr: '', p_name_en: '' }
  }])
  assert.equal(row.id, '11111111-1111-4111-8111-111111111111')
  assert.ok(!calls.some(call => call.fn === 'grant_supervisor_access'))
  assert.ok(!calls.some(call => call.fn === 'seed_institution_defaults'))
})
