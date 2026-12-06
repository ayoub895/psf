import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  activeUsersForInstitution,
  addSession,
  buildSeed,
  saveAttendance,
  updateSession
} from '../src/lib/db.js'
import {
  PERMISSIONS,
  normalizeRole
} from '../src/lib/permissions.js'
import {
  blankSur20Levels,
  rehabilitationState,
  scoreFromSur20
} from '../src/lib/calc.js'
import {
  activateSur20Barme,
  saveSur20Barme
} from '../src/lib/db.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const user = (db, id) => db.users.find(item => item.id === id)

test('conversation picker: coach sees same-institution director/admin, never other institutions or PO', async () => {
  const db = await buildSeed()
  const ids = activeUsersForInstitution(db, 'inst-main').map(item => item.id)
  assert.ok(ids.includes('u-director'))
  assert.ok(ids.includes('u-admin'))
  assert.ok(ids.includes('u-manager'))
  assert.equal(ids.includes('u-coach2'), false)
  assert.equal(ids.includes('daf76198-448d-43c9-924a-6445178d429a'), false)
  const page = read('src/pages/ConversationsPage.jsx')
  assert.match(page, /memberSearch/)
  assert.match(page, /filteredColleagues/)
  assert.match(read('src/lib/supabase/dbAdapter.js'), /conversationMembers\(\)/)
  assert.match(read('supabase/migrations/20261206090000_0047_conversation_members_rpc.sql'), /app\.conversation_members/)
})

test('sessions carry topic/type/note and can be re-saved; attendance links without duplicating records', async () => {
  const db = await buildSeed()
  const coach = user(db, 'u-coach')
  const created = addSession(db, coach, {
    sectionId: 'sec-1', date: '2026-02-03', start: '09:00', end: '10:00',
    topic: 'Échauffement', trainingType: 'Endurance', note: 'Apporter les plots'
  })
  assert.equal(created.ok, true)
  assert.equal(created.session.topic, 'Échauffement')

  const updated = updateSession(db, coach, created.session.id, { topic: 'Séance 2', note: 'note mise à jour' })
  assert.equal(updated.ok, true)
  assert.equal(updated.session.topic, 'Séance 2')
  assert.equal(updated.session.note, 'note mise à jour')
  // Reload-like read: values survive on the stored row.
  assert.equal(db.sessions.find(item => item.id === created.session.id).note, 'note mise à jour')

  const saved = saveAttendance(db, coach, {
    date: '2026-02-03', sectionId: 'sec-1', trainingYearId: 'year-main-demo', sessionId: created.session.id,
    records: [{ studentId: 'st-1', status: 'absent', absenceReason: 'maladie', note: 'certificat à fournir' }]
  })
  assert.equal(saved.ok, true)
  const row = db.attendance.find(item => item.studentId === 'st-1' && item.date === '2026-02-03')
  assert.equal(row.sessionId, created.session.id)
  assert.equal(row.note, 'certificat à fournir')

  // Re-saving the same day updates the same row (no duplicate) and can re-link.
  const again = saveAttendance(db, coach, {
    date: '2026-02-03', sectionId: 'sec-1', trainingYearId: 'year-main-demo', sessionId: created.session.id,
    records: [{ studentId: 'st-1', status: 'present', note: 'revenu' }]
  })
  assert.equal(again.ok, true)
  assert.equal(db.attendance.filter(item => item.studentId === 'st-1' && item.date === '2026-02-03').length, 1)

  // A session from another section must be rejected with zero writes.
  const other = addSession(db, coach, { sectionId: 'sec-2', date: '2026-02-04', start: '09:00', end: '10:00' })
  assert.equal(other.ok, true)
  const before = db.attendance.length
  const wrong = saveAttendance(db, coach, {
    date: '2026-02-04', sectionId: 'sec-1', trainingYearId: 'year-main-demo', sessionId: other.session.id,
    records: [{ studentId: 'st-1', status: 'present' }]
  })
  assert.equal(wrong.ok, false)
  assert.equal(wrong.error, 'session_scope')
  assert.equal(db.attendance.length, before)
})

test('rehab: mixed four reasons trigger; absences do not consume the two attended sessions', () => {
  const reasons = ['permission', 'duty', 'maladie', 'exempt', 'permission']
  const history = reasons.map((absenceReason, index) => ({
    date: `2026-03-0${index + 1}`, status: 'absent', absenceReason
  }))
  history.push({ date: '2026-03-06', status: 'present' })
  const atReturn = rehabilitationState(history)
  assert.equal(atReturn.triggeredAt, '2026-03-06')
  assert.equal(atReturn.markerSessionsLeft, 2)
  const withAbsenceBetween = [...history, { date: '2026-03-07', status: 'absent', absenceReason: 'duty' }]
  assert.equal(rehabilitationState(withAbsenceBetween).markerSessionsLeft, 2)
  const afterTwo = [...withAbsenceBetween,
    { date: '2026-03-08', status: 'present' },
    { date: '2026-03-09', status: 'present' }]
  assert.equal(rehabilitationState(afterTwo).markerSessionsLeft, 0)
})

test('BARÈME quarter scale saves as a new version, activates, and scores quarter marks', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const levels = blankSur20Levels('quarter')
  // Rep thresholds must stay integers and strictly increase with the mark:
  // (mark + 1) * 4 increases by exactly 1 per quarter-point step.
  for (const key of Object.keys(levels)) {
    for (const mark of Object.keys(levels[key])) levels[key][mark] = (Number(mark) + 1) * 4
  }
  const saved = saveSur20Barme(db, director, {
    institutionId: 'inst-main', gender: 'male', scale: 'quarter', levels, label: 'Quarter test'
  })
  assert.equal(saved.ok, true)
  assert.equal(saved.barme.scale, 'quarter')
  assert.equal(activateSur20Barme(db, director, saved.barme.id).ok, true)
  const scored = scoreFromSur20(23, 'forearm', 'male', saved.barme)
  assert.equal(scored.score, 4.75)
})

test('exceptions honored: PO permissions unchanged and supervisor stays non-operational', () => {
  assert.deepEqual([...PERMISSIONS.platform_owner], [
    'platform.institutions.write',
    'platform.users.write',
    'platform.invitations.write',
    'platform.audit.read',
    'reports.view',
    'years.view'
  ])
  assert.equal(normalizeRole('supervisor'), '')
  assert.equal(normalizeRole('manager'), 'director')
})
