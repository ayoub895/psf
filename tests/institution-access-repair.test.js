import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  acceptInvitation,
  assertInstitutionAccess,
  buildSeed,
  createInvitation,
  institutionIdFor,
  normalizeDB
} from '../src/lib/db.js'
import {
  canAccessInstitution,
  canInviteRole,
  isPlatformOwner,
  mutationInstitutionId,
  visibleInstitutionIds
} from '../src/lib/permissions.js'

function read(rel) {
  return fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
}

function owner() {
  return {
    id: 'daf76198-448d-43c9-924a-6445178d429a',
    email: 'ayoubmalleh772@gmail.com',
    role: 'platform_owner',
    membershipStatus: 'active',
    accountStatus: 'active',
    institutionAccess: ['inst-main', 'inst-second'],
    knownInstitutionIds: ['inst-main', 'inst-second', 'inst-third']
  }
}

test('scenario 1: Platform Owner identity is recognized and active', () => {
  const u = owner()
  assert.equal(isPlatformOwner(u), true)
  assert.equal(u.membershipStatus, 'active')
  assert.equal(canAccessInstitution(u, 'inst-main', 'inst-main'), true)
})

test('scenarios 2,3,4,16: Platform Owner can select and mutate institutions in database-authoritative scope', () => {
  const u = owner()
  const snapshot = [{ id: 'inst-main' }, { id: 'inst-second' }, { id: 'inst-third' }]
  assert.deepEqual(visibleInstitutionIds(u, snapshot).sort(), ['inst-main', 'inst-second', 'inst-third'])
  assert.deepEqual(visibleInstitutionIds(u).sort(), ['inst-main', 'inst-second', 'inst-third'])
  assert.equal(institutionIdFor(u, 'inst-main'), 'inst-main')
  assert.equal(institutionIdFor(u, 'inst-second'), 'inst-second')
  assert.equal(canAccessInstitution(u, 'inst-third'), true)
  assert.equal(canAccessInstitution(u, 'inst-third', 'inst-third'), true)
  assert.equal(mutationInstitutionId(u, 'inst-third', 'inst-third'), 'inst-third')
  assert.equal(mutationInstitutionId(u, 'inst-main', 'inst-main'), 'inst-main')
})

test('scenarios 5,6,7,8: Platform Owner can invite Director/Admin/Coach only', () => {
  const u = owner()
  assert.equal(canInviteRole(u, 'director', 'inst-main'), true)
  assert.equal(canInviteRole(u, 'admin', 'inst-main'), true)
  assert.equal(canInviteRole(u, 'coach', 'inst-main'), true)
  assert.equal(canInviteRole(u, 'platform_owner', 'inst-main'), false)
  assert.equal(canInviteRole(u, 'supervisor', 'inst-main'), false)
  // Legacy manager normalizes to director; invitation matrix applies to the normalized role.
  assert.equal(canInviteRole(u, 'manager', 'inst-main'), true)
})

test('scenarios 9,10: Director sees only authorized institutions and invites Admin/Coach only', () => {
  const director = {
    id: 'dir-1', email: 'd@x.test', role: 'director', membershipStatus: 'active',
    institutionId: 'inst-main', institutionAccess: []
  }
  assert.deepEqual(visibleInstitutionIds(director), ['inst-main'])
  assert.equal(canAccessInstitution(director, 'inst-main'), true)
  assert.equal(canAccessInstitution(director, 'inst-second'), false)
  assert.equal(canInviteRole(director, 'admin', 'inst-main'), true)
  assert.equal(canInviteRole(director, 'coach', 'inst-main'), true)
  assert.equal(canInviteRole(director, 'director', 'inst-main'), false)
  assert.equal(canInviteRole(director, 'platform_owner', 'inst-main'), false)
  assert.equal(canInviteRole(director, 'admin', 'inst-second'), false)
})

test('scenario 11: Admin can invite Coach only in own institution', () => {
  const admin = {
    id: 'adm-1', email: 'a@x.test', role: 'admin', membershipStatus: 'active',
    institutionId: 'inst-main', institutionAccess: []
  }
  assert.equal(canInviteRole(admin, 'coach', 'inst-main'), true)
  assert.equal(canInviteRole(admin, 'admin', 'inst-main'), false)
  assert.equal(canInviteRole(admin, 'director', 'inst-main'), false)
  assert.equal(canInviteRole(admin, 'coach', 'inst-second'), false)
})

test('scenario 12: Coach cannot invite anyone', () => {
  const coach = {
    id: 'coach-1', email: 'c@x.test', role: 'coach', membershipStatus: 'active',
    institutionId: 'inst-main', institutionAccess: []
  }
  for (const role of ['director', 'admin', 'coach', 'platform_owner']) {
    assert.equal(canInviteRole(coach, role, 'inst-main'), false)
  }
})

test('scenario 13: changing institution_id cannot bypass access guards', async () => {
  const db = await buildSeed()
  const director = db.users.find(u => u.role === 'director' && u.institutionId === 'inst-main')
  assert.ok(director)
  assert.equal(assertInstitutionAccess(director, 'inst-second'), null)
  assert.equal(mutationInstitutionId(director, 'inst-second', 'inst-second'), null)
  assert.equal(canAccessInstitution(director, 'inst-second'), false)
})

test('scenarios 14,15: invitation acceptance activates membership immediately and duplicates are prevented', async () => {
  const db = await buildSeed()
  db.institutions.push({ id: 'inst-test', code: 'TEST', nameAr: 'اختبار', nameFr: 'Test', nameEn: 'Test' })
  const platformOwner = {
    id: 'daf76198-448d-43c9-924a-6445178d429a',
    email: 'ayoubmalleh772@gmail.com',
    name: 'Owner',
    role: 'platform_owner',
    membershipStatus: 'active',
    accountStatus: 'active',
    institutionAccess: ['inst-test'],
    knownInstitutionIds: ['inst-test']
  }
  db.users.push(platformOwner)

  const invite = await createInvitation(db, platformOwner, {
    name: 'Coach Test',
    email: 'coach.test@example.com',
    role: 'coach',
    institutionId: 'inst-test'
  })
  assert.equal(invite.ok, true)
  assert.ok(invite.token)

  const duplicate = await createInvitation(db, platformOwner, {
    name: 'Coach Test 2',
    email: 'coach.test@example.com',
    role: 'coach',
    institutionId: 'inst-test'
  })
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.error, 'duplicate_invitation')

  const accepted = await acceptInvitation(db, invite.token, { password: 'Test1234!' })
  assert.equal(accepted.ok, true)
  assert.equal(accepted.user.role, 'coach')
  assert.equal(accepted.user.membershipStatus, 'active')
  assert.equal(accepted.user.institutionId, 'inst-test')

  const again = await acceptInvitation(db, invite.token, { password: 'Test1234!' })
  assert.equal(again.ok, false)
})

test('scenario 17: institution load failure surfaces explicit error and retry in UI/context source', () => {
  const appContext = read('src/context/AppContext.jsx')
  const settings = read('src/pages/SettingsPage.jsx')
  assert.match(appContext, /institutionLoadError/)
  assert.match(appContext, /setInstitutionLoadError/)
  assert.match(settings, /errors\.institutionsLoadFailed/)
  assert.match(settings, /common\.retry/)
  assert.match(settings, /refresh\(\)/)
})

test('platform owner scope repair: adapter trusts database context and does not query retired access tables', () => {
  const adapter = read('src/lib/supabase/dbAdapter.js')
  const permissions = read('src/lib/permissions.js')
  assert.match(adapter, /contextInstitutions/)
  assert.match(adapter, /knownInstitutionIds/)
  assert.match(adapter, /const accessRows = \[\]/)
  assert.doesNotMatch(adapter, /supervisor_institution_access|platform_owner_institution_access/)
  assert.match(permissions, /knownInstitutionIds/)
})
