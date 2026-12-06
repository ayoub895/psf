import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  can,
  PERMISSIONS
} from '../src/lib/permissions.js'
import {
  buildSeed,
  addProgram,
  archiveProgram,
  permanentlyDeleteProgram
} from '../src/lib/db.js'

function read(rel) {
  return fs.readFileSync(path.resolve(rel), 'utf8')
}

function user(db, id) {
  return db.users.find(item => item.id === id)
}

test('programs.write is exclusive to director and admin', () => {
  const po = { id: 'daf76198-448d-43c9-924a-6445178d429a', email: 'ayoubmalleh772@gmail.com', role: 'platform_owner' }
  const director = { role: 'director' }
  const admin = { role: 'admin' }
  const coach = { role: 'coach' }

  assert.equal(can(po, 'programs.write'), false)
  assert.equal(can(director, 'programs.write'), true)
  assert.equal(can(admin, 'programs.write'), true)
  assert.equal(can(coach, 'programs.write'), false)
  assert.ok(!PERMISSIONS.platform_owner.includes('programs.write'))
  assert.ok(PERMISSIONS.director.includes('programs.write'))
  assert.ok(PERMISSIONS.admin.includes('programs.write'))
})

test('platform owner retains other platform permissions', () => {
  const po = { id: 'daf76198-448d-43c9-924a-6445178d429a', email: 'ayoubmalleh772@gmail.com', role: 'platform_owner' }
  for (const action of ['platform.institutions.write', 'platform.users.write', 'platform.invitations.write', 'platform.audit.read', 'reports.view', 'years.view']) {
    assert.equal(can(po, action), true, `PO must retain ${action}`)
  }
})

test('program functions remain available to director and admin, denied for platform owner', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const admin = user(db, 'u-admin')
  const po = user(db, 'daf76198-448d-43c9-924a-6445178d429a')

  const payload = { institutionId: 'inst-main', title: 'Plan PO test', fileName: 'plan.pdf', mimeType: 'application/pdf', size: 10, dataUrl: 'data:application/pdf;base64,AA==' }

  const poAdd = await addProgram(db, po, payload)
  assert.equal(poAdd.error, 'forbidden')

  const directorAdd = await addProgram(db, director, payload)
  assert.equal(directorAdd.ok, true)
  const directorProgramId = directorAdd.program.id

  const adminAdd = await addProgram(db, admin, { ...payload, title: 'Plan Admin' })
  assert.equal(adminAdd.ok, true)

  assert.equal(archiveProgram(db, po, directorProgramId).error, 'forbidden')
  assert.equal(archiveProgram(db, admin, directorProgramId).ok, true)
  assert.equal(permanentlyDeleteProgram(db, po, directorProgramId, { confirmation: 'PERMANENT_DELETE' }).error, 'forbidden')
  assert.equal(permanentlyDeleteProgram(db, director, directorProgramId, { confirmation: 'PERMANENT_DELETE' }).ok, true)
})

test('dbAdapter loadSnapshot scopes PO operational data by selected institution', () => {
  const src = read('src/lib/supabase/dbAdapter.js')
  assert.match(src, /loadSnapshot\(options = \{\}\)/)
  assert.match(src, /OPERATIONAL_DOMAINS/)
  assert.match(src, /scopeInstitutionId/)
  assert.match(src, /poScoped/)
  assert.match(src, /if \(poScoped && OPERATIONAL_DOMAINS\.has\(config\.domain\)\)/)
  assert.match(src, /if \(!scopeInstitutionId\) return \[config\.domain, \[\]\]/)
  assert.match(src, /coachNotebook/)
  // operational tables listed
  for (const domain of ['students', 'results', 'attendance', 'hooper', 'measurements', 'programs', 'conversations', 'messages', 'coachNotebook']) {
    assert.match(src, new RegExp(`['\"]${domain}['\"]`), `OPERATIONAL_DOMAINS should include ${domain}`)
  }
})

test('persistMutations preserves snapshot scope', () => {
  const src = read('src/lib/supabase/dbAdapter.js')
  assert.match(src, /export async function persistMutations\(draft, previous, options = \{\}\)/)
  assert.match(src, /return loadSnapshot\(options\)/)
})

test('AppContext passes PO scope to snapshot operations', () => {
  const src = read('src/context/AppContext.jsx')
  assert.match(src, /institutionOverrideRef/)
  assert.match(src, /loadSnapshot\(\{ institutionId: institutionOverrideRef\.current \}\)/)
  assert.match(src, /persistMutations\(draft, current, \{ institutionId: institutionOverrideRef\.current \}\)/)
  assert.match(src, /PO scope refresh failed|poScopeLoadedRef/)
})

test('forward-only migration 0021 removes programs.write from Platform Owner and preserves expiry invariants', () => {
  const src = read('supabase/migrations/20261129004440_0021_preserve_invitation_expiry_and_owner_program_scope.sql')
  assert.match(src, /array_remove\(permissions, 'programs.write'\)/)
  assert.match(src, /where role::text = 'platform_owner'/i)
  assert.match(src, /invitations[\s\S]{0,300}expires_at/)
  assert.match(src, /app\.expire_invitations\(\)/)
})