import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildSeed, createInvitation, resendInvitation, cancelInvitation,
  acceptInvitation, approveMembership, rejectMembership,
  pendingMembersForActor, createInstitution
} from '../src/lib/db.js'
import { ROLE_KEYS, PERMISSIONS, normalizeRole, can, isPlatformOwner } from '../src/lib/permissions.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8')

function owner(db) { return db.users.find(u => u.email === 'ayoubmalleh772@gmail.com') }
function director(db) { return db.users.find(u => u.role === 'director') }
function admin(db) { return db.users.find(u => u.role === 'admin') }
function coach(db) { return db.users.find(u => u.role === 'coach') }

test('supervisor role is removed from public role catalog and normalization', () => {
  assert.deepEqual([...ROLE_KEYS], ['platform_owner', 'director', 'admin', 'coach'])
  assert.equal(ROLE_KEYS.includes('supervisor'), false)
  assert.equal(PERMISSIONS.supervisor, undefined)
  assert.equal(normalizeRole('supervisor'), '')
  assert.equal(normalizeRole('Supervisor'), '')
})

test('supervisor is not accepted by permission checks or PO identity guards', () => {
  const fake = { id: 'u1', email: 'x@example.com', role: 'supervisor', membershipStatus: 'active' }
  assert.equal(can(fake, 'platform.users.write'), false)
  assert.equal(can(fake, 'platform.invitations.write'), false)
  assert.equal(can(fake, 'platform.institutions.write'), false)
  assert.equal(isPlatformOwner(fake), false)
  assert.equal(isPlatformOwner({ id: 'daf76198-448d-43c9-924a-6445178d429a', email: 'ayoubmalleh772@gmail.com', role: 'supervisor', membershipStatus: 'active' }), false)
})

test('platform owner has required platform permissions and no programs.write', () => {
  const po = { id: 'daf76198-448d-43c9-924a-6445178d429a', email: 'ayoubmalleh772@gmail.com', role: 'platform_owner', membershipStatus: 'active' }
  for (const perm of ['platform.institutions.write', 'platform.users.write', 'platform.invitations.write', 'platform.audit.read', 'reports.view', 'years.view']) {
    assert.equal(can(po, perm), true, perm)
  }
  assert.equal(can(po, 'programs.write'), false)
})

test('platform owner can manage institutions and invitations end-to-end (local domain)', async () => {
  const db = await buildSeed()
  const po = owner(db)
  assert.ok(po)
  assert.equal(po.role, 'platform_owner')

  // Create institution
  const created = createInstitution(db, po, { code: 'NEW01', nameAr: 'مؤسسة جديدة', nameFr: 'Nouvelle', nameEn: 'New' })
  assert.equal(created.ok, true)
  const instId = created.institution.id

  // Create invitation
  const inv = await createInvitation(db, po, { email: 'coach.new@demo.tn', name: 'Coach New', role: 'coach', institutionId: instId })
  assert.equal(inv.ok, true)
  assert.ok(inv.token)
  assert.equal(inv.invitation.email, 'coach.new@demo.tn')

  // Resend
  const resent = await resendInvitation(db, po, inv.invitation.id)
  assert.equal(resent.ok, true)
  assert.ok(resent.token)

  // Accept invitation -> immediate active membership
  const accepted = await acceptInvitation(db, resent.token, { password: 'Demo1234!' })
  assert.equal(accepted.ok, true)
  assert.equal(accepted.user.membershipStatus, 'active')
  assert.equal(accepted.user.role, 'coach')

  // A newly accepted invitation does not enter an approval queue.
  const pending = pendingMembersForActor(db, po)
  assert.equal(pending.some(u => u.email === 'coach.new@demo.tn'), false)
  assert.equal(approveMembership(db, po, accepted.user.membershipId || accepted.user.id).error, 'invalid_state')

  // Reject flow
  const inv2 = await createInvitation(db, po, { email: 'coach.reject@demo.tn', name: 'Coach Reject', role: 'coach', institutionId: instId })
  const acc2 = await acceptInvitation(db, inv2.token, { password: 'Demo1234!' })
  assert.equal(acc2.user.membershipStatus, 'active')
  assert.equal(rejectMembership(db, po, acc2.user.membershipId || acc2.user.id, 'test reason').error, 'invalid_state')
})

test('platform owner can cancel invitation', async () => {
  const db = await buildSeed()
  const po = owner(db)
  const instId = db.institutions[0].id
  const inv = await createInvitation(db, po, { email: 'cancel.me@demo.tn', name: 'Cancel', role: 'coach', institutionId: instId })
  assert.equal(inv.ok, true)
  const cancelled = await cancelInvitation(db, po, inv.invitation.id)
  assert.equal(cancelled.ok, true)
})

test('ordinary users cannot self-grant platform owner permissions or role', async () => {
  const db = await buildSeed()
  const c = coach(db)
  const d = director(db)
  const a = admin(db)
  for (const u of [c, d, a]) {
    assert.equal(can(u, 'platform.users.write'), false)
    assert.equal(can(u, 'platform.invitations.write'), false)
    assert.equal(can(u, 'platform.institutions.write'), false)
    const attempt = createInstitution(db, u, { code: 'NOPE', nameAr: 'لا', nameFr: 'No', nameEn: 'No' })
    assert.equal(attempt.ok, false)
  }
  // cannot set own role to platform_owner through domain mutation
  const before = c.role
  c.role = 'platform_owner'
  assert.equal(isPlatformOwner(c), false, 'identity guard must block fake platform_owner')
  c.role = before
})

test('director/admin/coach permissions remain intact after supervisor removal', () => {
  const mk = (role) => ({ id: 'u-'+role, email: role+'@x.tn', role, membershipStatus: 'active', institutionId: 'i1' })
  const d = mk('director')
  const a = mk('admin')
  const c = mk('coach')
  assert.equal(can(d, 'programs.write'), true)
  assert.equal(can(a, 'programs.write'), true)
  assert.equal(can(c, 'programs.write'), false)
  assert.equal(can(d, 'years.write'), true)
  assert.equal(can(a, 'years.write'), false)
  assert.equal(can(c, 'notebook.write'), true)
  assert.equal(can(d, 'notebook.write'), false)
  assert.equal(can(c, 'hooper.write'), true)
  assert.equal(can(c, 'attendance.write'), true)
})

test('remote snapshot uses database-authoritative Platform Owner scope without legacy access-table probes', () => {
  const src = read('src/lib/supabase/dbAdapter.js')
  assert.match(src, /accessible_institution_ids|contextInstitutions/)
  assert.match(src, /const accessRows = \[\]/)
  assert.doesNotMatch(src, /supervisor_institution_access|platform_owner_institution_access/)
})
