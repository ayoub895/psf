import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  acceptInvitation,
  archiveStudent,
  buildSeed,
  createInvitation,
  editMessage,
  listStudents,
  saveAttendance,
  sendMessage
} from '../src/lib/db.js'
import {
  fromRemote,
  toRemote
} from '../src/lib/supabase/dbAdapter.js'
import {
  buildTestAnalysis
} from '../src/lib/analysis.js'
import {
  bmiClassification
} from '../src/lib/calc.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const user = (db, id) => db.users.find(item => item.id === id)

test('adapter toRemote resolves camelCase sources before the snake_case presence check', () => {
  const I1 = '11111111-1111-4111-8111-111111111111'
  const S1 = '22222222-2222-4222-8222-222222222222'
  const attendance = toRemote(
    {
      columns: ['id', 'institution_id', 'student_id', 'attendance_date', 'absence_reason'],
      to: { date: 'attendance_date' }
    },
    { id: '33333333-3333-4333-8333-333333333333', institutionId: I1, studentId: S1, date: '2026-01-10', absenceReason: 'maladie' }
  )
  assert.equal(attendance.institution_id, I1)
  assert.equal(attendance.attendance_date, '2026-01-10')
  assert.equal(attendance.absence_reason, 'maladie')

  const session = toRemote(
    {
      columns: ['id', 'session_date', 'start_time', 'end_time'],
      to: { date: 'session_date', start: 'start_time', end: 'end_time' }
    },
    { id: 'se1', date: '2026-01-10', start: '09:00', end: '10:00' }
  )
  assert.equal(session.session_date, '2026-01-10')
  assert.equal(session.start_time, '09:00')
  assert.equal(session.end_time, '10:00')

  const C1 = '44444444-4444-4444-8444-444444444444'
  const U1 = '55555555-5555-4555-8555-555555555555'
  const message = toRemote(
    {
      columns: ['id', 'conversation_id', 'sender_id', 'edited_at'],
      to: { conversationId: 'conversation_id', editedAt: 'edited_at' }
    },
    { id: '66666666-6666-4666-8666-666666666666', conversationId: C1, senderId: U1, editedAt: '2026-01-10T10:00:00.000Z' }
  )
  assert.equal(message.conversation_id, C1)
  assert.equal(message.sender_id, U1)
  assert.equal(message.edited_at, '2026-01-10T10:00:00.000Z')

  const loaded = fromRemote(
    { from: { session_date: 'date', start_time: 'start', end_time: 'end' } },
    { session_date: '2026-01-10', start_time: '09:00:00', end_time: '10:00:00' }
  )
  assert.equal(loaded.start, '09:00')
  assert.equal(loaded.end, '10:00')
})

test('listStudents honors sectionId, status and includeArchived', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  assert.ok(listStudents(db, 'inst-main', { sectionId: 'sec-1' }).every(s => s.sectionId === 'sec-1'))
  assert.equal(listStudents(db, 'inst-main', { sectionId: 'sec-2' }).length, 3)
  assert.equal(archiveStudent(db, director, 'st-1').ok, true)
  assert.equal(listStudents(db, 'inst-main', { status: 'archived' }).some(s => s.id === 'st-1'), true)
  assert.equal(listStudents(db, 'inst-main', { status: 'all', includeArchived: true }).some(s => s.id === 'st-1'), true)
  assert.equal(listStudents(db, 'inst-main').some(s => s.id === 'st-1'), false)
})

test('saveAttendance aborts the batch on out-of-scope rows and over-long notes', async () => {
  const db = await buildSeed()
  const coach = user(db, 'u-coach')
  const before = db.attendance.length
  const scoped = saveAttendance(db, coach, {
    date: '2026-02-01', sectionId: 'sec-1', trainingYearId: 'year-main-demo',
    records: [{ studentId: 'st-3', status: 'present' }]
  })
  assert.equal(scoped.ok, false)
  assert.equal(scoped.error, 'student_scope')
  assert.equal(db.attendance.length, before)

  const long = saveAttendance(db, coach, {
    date: '2026-02-02', sectionId: 'sec-1', trainingYearId: 'year-main-demo',
    records: [{ studentId: 'st-1', status: 'present', note: 'x'.repeat(2001) }]
  })
  assert.equal(long.ok, false)
  assert.equal(long.error, 'note_too_long')
})

test('invitation acceptance requires a recipient-chosen password', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const created = await createInvitation(db, director, {
    name: 'New Coach', email: 'chosen-pw@demo.tn', role: 'coach', institutionId: 'inst-main'
  })
  assert.equal(created.ok, true)
  const rejected = await acceptInvitation(db, created.token, {})
  assert.equal(rejected.ok, false)
  assert.equal(rejected.error, 'password_weak')
  assert.equal(db.users.some(item => item.email === 'chosen-pw@demo.tn'), false)
})

test('message edit stamps editedAt, bumps conversation activity, and attachments validate', async () => {
  const db = await buildSeed()
  const manager = user(db, 'u-manager')
  const coach = user(db, 'u-coach')
  const original = db.messages.find(item => item.conversationId === 'conv-main-1')
  const edited = editMessage(db, manager, original.id, 'edited body')
  assert.equal(edited.ok, true)
  assert.equal(db.conversations.find(item => item.id === 'conv-main-1').updatedAt, edited.message.editedAt)

  const withAttachment = sendMessage(db, coach, 'conv-main-1', '', {
    kind: 'image', mimeType: 'image/png', fileName: 'x.png', size: 12, dataUrl: 'data:image/png;base64,AAAA'
  })
  assert.equal(withAttachment.ok, true)
  assert.equal(withAttachment.message.attachmentKind, 'image')
  const badKind = sendMessage(db, coach, 'conv-main-1', '', {
    kind: 'document', mimeType: 'application/pdf', fileName: 'x.pdf', size: 12, dataUrl: 'data:application/pdf;base64,AAAA'
  })
  assert.equal(badKind.ok, false)
})

test('analysis contracts: eligible rows, nonQuarterScores and bucket keys', () => {
  const db = {
    students: [{ id: 's1', institutionId: 'i1', sectionId: 'sec1', trainingYearId: 'y1', status: 'active', birthDate: '2010-01-01' }],
    sections: [{ id: 'sec1', institutionId: 'i1', nameAr: 'القسم', nameFr: 'Section', nameEn: 'Section' }],
    tests: [{ institutionId: 'i1', key: 'hold', unit: 'reps60' }],
    testCancellations: [],
    results: [{
      institutionId: 'i1', studentId: 's1', testKey: 'hold', trainingYearId: 'y1',
      date: '2026-01-01', raw: 20, score: 10, status: 'performed', excluded: false, barmeGender: 'male', unit: 'reps60'
    }]
  }
  const analysis = buildTestAnalysis(db, 'i1', { testKey: 'hold', trainingYearId: 'y1' })
  assert.equal(analysis.rows[0].eligible, true)
  assert.equal(analysis.rows[0].missingReason, null)
  assert.equal(analysis.summary.nonQuarterScores, 0)
  assert.equal(analysis.summary.distribution[0].key, '0-4')
  assert.equal(typeof analysis.direction, 'string')
  assert.equal(typeof analysis.protocolSource === 'string' || analysis.protocolSource === null, true)
  // UI and export must consume the same field names the engine produces.
  const page = read('src/pages/AnalysisPage.jsx')
  assert.match(page, /row\.eligible/)
  assert.match(page, /nonQuarterScores/)
  assert.match(page, /bucket\.key/)
  assert.doesNotMatch(page, /row\.scored/)
  assert.match(read('src/lib/export/datasets.js'), /row\.eligible/)
})

test('BMI canonical categories match the SQL contract (migration 0043)', () => {
  assert.equal(bmiClassification(35, 40), 'obesity_ii')
  const sql = read('supabase/migrations/20261206050000_0043_bmi_category_contract.sql')
  assert.match(sql, /'obesity_ii'/)
  assert.match(sql, /'obesity_2'/)
})

test('master repair UI contracts are present', () => {
  assert.match(read('src/pages/PlatformInvitationsPage.jsx'), /pendingMembersForActor/)
  assert.match(read('src/pages/PlatformInvitationsPage.jsx'), /invitations\.approve/)
  assert.match(read('src/pages/ResultsPage.jsx'), /if \(reason === null\) return/)
  assert.match(read('src/App.jsx'), /NotFoundPage/)
  assert.match(read('src/pages/ProgramsPage.jsx'), /createSignedUrl/)
  assert.match(read('src/pages/SettingsPage.jsx'), /settings\.changePassword/)
  assert.doesNotMatch(read('src/pages/SettingsPage.jsx'), /Changer le mot de passe/)
  assert.match(read('src/pages/ConversationsPage.jsx'), /MediaRecorder/)
  assert.match(read('src/pages/ConversationsPage.jsx'), /getUserMedia/)
  assert.match(read('src/lib/supabase/dbAdapter.js'), /rollbackCompleted/)
  assert.match(read('src/lib/supabase/dbAdapter.js'), /conversation-media/)
})
