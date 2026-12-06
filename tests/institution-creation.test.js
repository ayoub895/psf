import test from 'node:test'
import assert from 'node:assert/strict'

import {
  authenticate,
  buildSeed,
  can,
  canAccessInstitution,
  createInstitution,
  institutionIdFor,
  prepareInstitution,
  visibleInstitutionIds
} from '../src/lib/db.js'
import {
  mutationInstitutionId
} from '../src/lib/permissions.js'

async function emptyPlatformDb() {
  const db = await buildSeed()
  // Simulate a freshly installed platform: no institution has been registered.
  db.institutions = []
  db.trainingYears = []
  db.sections = []
  db.students = []
  db.tests = []
  db.sur20Barmes = []
  db.invitations = []
  db.audit = []
  const platformOwner = db.users.find(item => item.role === 'platform_owner')
  platformOwner.institutionAccess = []
  platformOwner.institutionId = null
  return { db, platformOwner }
}

test('Platform Owner registers the first institution while the directory is empty', async () => {
  const { db, platformOwner } = await emptyPlatformDb()
  const before = prepareInstitution(db, platformOwner, {
    code: 'first', nameAr: 'مؤسسة أولى', nameFr: 'Première institution', nameEn: 'First institution'
  })
  assert.equal(before.ok, true)
  assert.equal(db.institutions.length, 0, 'validation must not mutate the database')

  const result = createInstitution(db, platformOwner, {
    code: 'first', nameAr: 'مؤسسة أولى', nameFr: 'Première institution', nameEn: 'First institution'
  })
  assert.equal(result.ok, true)
  assert.equal(db.institutions.length, 1)
  assert.equal(result.institution.code, 'FIRST')
  assert.equal(result.institution.nameAr, 'مؤسسة أولى')
  assert.equal(result.institution.createdBy, platformOwner.id)
  assert.ok(result.institution.id)

  // Creator access is explicit, for the new institution only.
  assert.deepEqual(platformOwner.institutionAccess, [result.institution.id])
  assert.equal(canAccessInstitution(platformOwner, result.institution.id), true)
  // Platform Owner has read visibility over all institutions, but mutation scope is explicit.
  assert.equal(canAccessInstitution(platformOwner, 'inst-main'), true)
  assert.equal(mutationInstitutionId(platformOwner, 'inst-main', 'inst-main'), 'inst-main')
  assert.equal(institutionIdFor(platformOwner), null)
  assert.equal(institutionIdFor(platformOwner, result.institution.id), result.institution.id)

  const audit = db.audit.find(item => item.entity === 'institution' && item.action === 'create')
  assert.equal(audit.institutionId, null, 'creation is a platform audit event')
  assert.equal(audit.entityId, result.institution.id)
  assert.equal(audit.actorId, platformOwner.id)
})

test('Platform Owner registers additional institutions cumulatively', async () => {
  const { db, platformOwner } = await emptyPlatformDb()
  const first = createInstitution(db, platformOwner, { code: 'A1', nameAr: 'الأولى' })
  const second = createInstitution(db, platformOwner, { code: 'B2', nameAr: 'الثانية' })

  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  assert.equal(db.institutions.length, 2)
  assert.deepEqual([...platformOwner.institutionAccess].sort(), [first.institution.id, second.institution.id].sort())
  assert.equal(canAccessInstitution(platformOwner, first.institution.id), true)
  assert.equal(canAccessInstitution(platformOwner, second.institution.id), true)
})

test('Platform Owner has platform-wide scope over institutions beyond those they created', async () => {
  const { db, platformOwner } = await emptyPlatformDb()
  const created = createInstitution(db, platformOwner, { code: 'MINE', nameAr: 'مؤسستي' })
  const foreign = { id: 'inst-foreign', code: 'FOREIGN', nameAr: 'مؤسسة أخرى' }
  db.institutions.push(foreign)

  // The server context returns all institution IDs for the fixed Platform Owner.
  platformOwner.knownInstitutionIds = db.institutions.map(item => item.id)
  assert.equal(canAccessInstitution(platformOwner, foreign.id), true)
  assert.equal(institutionIdFor(platformOwner, foreign.id), foreign.id)
  const visible = visibleInstitutionIds(platformOwner, db.institutions)
  assert.ok(visible.includes(created.institution.id))
  assert.ok(visible.includes(foreign.id))
  assert.equal(platformOwner.institutionAccess.includes(foreign.id), false)
  assert.equal(mutationInstitutionId(platformOwner, foreign.id, foreign.id), foreign.id)
})

test('coach, director, admin and pending Platform Owner cannot register an institution', async () => {
  const { db } = await emptyPlatformDb()
  for (const role of ['coach', 'director', 'admin']) {
    const actor = db.users.find(item => item.role === role)
    const before = db.institutions.length
    const result = createInstitution(db, actor, { code: `X-${role}`, nameAr: 'محاولة' })
    assert.equal(result.ok, false, `${role} must be denied`)
    assert.equal(result.error, 'forbidden')
    assert.equal(db.institutions.length, before)
  }

  const platformOwner = db.users.find(item => item.role === 'platform_owner')
  const pending = { ...platformOwner, membershipStatus: 'pending' }
  assert.equal(createInstitution(db, pending, { code: 'PENDING', nameAr: 'محاولة' }).error, 'forbidden')
  assert.equal(db.institutions.length, 0)
})

test('institution creation validates required fields, code format and duplicates', async () => {
  const { db, platformOwner } = await emptyPlatformDb()
  assert.equal(createInstitution(db, platformOwner, { code: '', nameAr: 'مؤسسة' }).error, 'required')
  assert.equal(createInstitution(db, platformOwner, { code: 'MAIN', nameAr: '' }).error, 'required')
  assert.equal(createInstitution(db, platformOwner, { code: 'a b', nameAr: 'مؤسسة' }).error, 'code')
  assert.equal(createInstitution(db, platformOwner, { code: 'A', nameAr: 'مؤسسة' }).error, 'code')
  assert.equal(createInstitution(db, platformOwner, { code: 'OK1', nameAr: 'أ'.repeat(121) }).error, 'length')

  assert.equal(createInstitution(db, platformOwner, { code: 'OK1', nameAr: 'مؤسسة' }).ok, true)
  assert.equal(createInstitution(db, platformOwner, { code: 'ok1', nameAr: 'مؤسسة أخرى' }).error, 'duplicate')
  assert.equal(db.institutions.length, 1)
})

test('existing demo login, roles and institutions remain intact', async () => {
  const db = await buildSeed()
  assert.equal(db.institutions.length, 2)
  assert.ok(await authenticate(db, 'ayoubmalleh772@gmail.com', 'Demo1234'))
  assert.ok(await authenticate(db, 'director@demo.tn', 'Demo1234'))
  assert.ok(await authenticate(db, 'coach@demo.tn', 'Demo1234'))
  assert.equal(await authenticate(db, 'coach@demo.tn', 'wrong'), null)

  const platformOwner = db.users.find(item => item.role === 'platform_owner')
  const coach = db.users.find(item => item.role === 'coach')
  assert.equal(can(platformOwner, 'platform.institutions.write'), true)
  assert.equal(can(coach, 'platform.institutions.write'), false)
  assert.equal(can(coach, 'hooper.write'), true)
  // Platform Owner has read visibility over all institutions.
  assert.equal(canAccessInstitution(platformOwner, 'inst-main'), true)

  const created = createInstitution(db, platformOwner, { code: 'THIRD', nameAr: 'مؤسسة ثالثة' })
  assert.equal(created.ok, true)
  assert.equal(db.institutions.length, 3)
  assert.equal(db.institutions[0].id, 'inst-main')
  assert.equal(db.institutions[1].id, 'inst-second')
  assert.deepEqual(platformOwner.institutionAccess, [created.institution.id])
  assert.equal(can(coach, 'hooper.write'), true)
})
