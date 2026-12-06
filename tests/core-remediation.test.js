import test from 'node:test'
import assert from 'node:assert/strict'

import {
  groupPerformance,
  navetteMetrics
} from '../src/lib/calc.js'
import {
  activeTrainingYear,
  addHooper,
  addProgram,
  addResult,
  archiveProgram,
  archiveTrainingYear,
  backendStatus,
  buildSeed,
  bulkSaveResults,
  closeTrainingYear,
  cancelledTestsFor,
  institutionById,
  markConversationRead,
  parseSur20Text,
  replaceProgram,
  requestTrainingYearDeletion,
  saveAttendance,
  sendMessage,
  setInstitutionLogo,
  setResultExcluded,
  studentSummary,
  updateUserInstitutionAccess
} from '../src/lib/db.js'
import {
  can,
  LEGACY_BLOCKED_ACTIONS,
  normalizeRole,
  PERMISSIONS
} from '../src/lib/permissions.js'
import {
  completeSur20Levels,
  installSur20
} from './_fixtures.mjs'

function user(db, id) {
  return db.users.find(item => item.id === id)
}

test('approved view permissions are separated from export and management rights', async () => {
  const db = await buildSeed()
  const coach = user(db, 'u-coach')
  const admin = user(db, 'u-admin')
  const director = user(db, 'u-director')
  const supervisor = user(db, 'daf76198-448d-43c9-924a-6445178d429a')
  const legacyManager = user(db, 'u-manager')

  assert.equal(can(coach, 'reports.view'), true)
  assert.equal(can(coach, 'years.view'), true)
  assert.equal(can(coach, 'reports.export'), false)
  assert.equal(can(coach, 'years.write'), false)

  assert.equal(can(admin, 'reports.view'), true)
  assert.equal(can(admin, 'years.view'), true)
  assert.equal(can(admin, 'years.write'), false)

  assert.equal(can(supervisor, 'reports.view'), true)
  assert.equal(can(supervisor, 'years.view'), true)
  assert.equal(can(supervisor, 'programs.write'), false)
  assert.equal(can(supervisor, 'students.write'), false)
  assert.equal(can(director, 'programs.write'), true)
  assert.equal(can(admin, 'programs.write'), true)

  // Legacy `manager` is no longer a role: it is normalized to director and the
  // old per-role blocklist is intentionally empty because no official role has
  // the destructive action. The original regression intent is preserved here.
  assert.deepEqual(LEGACY_BLOCKED_ACTIONS, {}, 'legacy per-role blocklist is retired')
  assert.equal(normalizeRole('manager'), 'director')
  assert.equal(legacyManager.role, 'director', 'legacy manager accounts are stored as directors')
  assert.equal(legacyManager.legacyRole, 'manager', 'legacy identity is retained as metadata')
  assert.ok(Object.values(PERMISSIONS).every(actions => !actions.includes('results.delete')))
  assert.equal(can(legacyManager, 'results.delete'), false, 'legacy hard delete is isolated pending owner decision')
})

test('unknown-year history is preserved but excluded from a selected year', async () => {
  const db = await buildSeed()
  const year = activeTrainingYear(db, 'inst-main')
  const student = db.students.find(item => item.id === 'st-1')

  db.results.push({ id: 'legacy-result', institutionId: 'inst-main', studentId: student.id, testKey: 'hold', score: 10, date: '2020-01-01' })
  db.hooper.push({ id: 'legacy-hooper', institutionId: 'inst-main', studentId: student.id, date: '2020-01-01', sleep: 1, fatigue: 1, pain: 1, stress: 1, total: 4 })
  db.measurements.push({ id: 'legacy-meas', institutionId: 'inst-main', studentId: student.id, date: '2020-01-01', weightKg: 40, heightCm: 150, bmi: 17.78 })
  db.attendance.push({ id: 'legacy-att', institutionId: 'inst-main', studentId: student.id, date: '2020-01-01', status: 'absent' })
  db.notes.push({ id: 'legacy-note', institutionId: 'inst-main', studentId: student.id, text: 'legacy', at: '2020-01-01T00:00:00Z' })
  db.testCancellations.push({ id: 'legacy-cancel', institutionId: 'inst-main', testKey: 'hold' })

  const scoped = studentSummary(db, student, { trainingYearId: year.id })
  assert.equal(scoped.legacyUnknownYearCount, 5)
  assert.equal(scoped.results.some(item => item.id === 'legacy-result'), false)
  assert.equal(scoped.hooper.some(item => item.id === 'legacy-hooper'), false)
  assert.equal(scoped.measurements.some(item => item.id === 'legacy-meas'), false)
  assert.equal(scoped.attendance.some(item => item.id === 'legacy-att'), false)
  assert.equal(scoped.notes.some(item => item.id === 'legacy-note'), false)
  assert.equal(cancelledTestsFor(db, 'inst-main', year.id).includes('hold'), false)

  const included = studentSummary(db, student, { trainingYearId: year.id, unknownYear: 'include' })
  assert.equal(included.results.some(item => item.id === 'legacy-result'), true)
  assert.equal(included.hooper.some(item => item.id === 'legacy-hooper'), true)
  assert.equal(included.measurements.some(item => item.id === 'legacy-meas'), true)
  assert.equal(included.attendance.some(item => item.id === 'legacy-att'), true)
  assert.equal(included.notes.some(item => item.id === 'legacy-note'), true)
  assert.equal(included.legacyUnknownYearCount, 5)
})

test('bulk entry preserves Navette shuttles and never reactivates excluded results', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  installSur20(db, director)
  const year = activeTrainingYear(db, 'inst-main')
  const date = '2026-03-01'

  const created = addResult(db, director, {
    studentId: 'st-1', testKey: 'navette', raw: 8, shuttles: 8, date
  })
  assert.equal(created.ok, true)
  assert.equal(created.result.navette.shuttles, 8)
  assert.equal(setResultExcluded(db, director, created.result.id, true).ok, true)

  const payload = {
    institutionId: 'inst-main',
    trainingYearId: year.id,
    testKey: 'navette',
    date,
    rows: [{ studentId: 'st-1', raw: '9' }]
  }
  // Replacement requires explicit confirmation and shows both values first.
  const unconfirmed = bulkSaveResults(db, director, payload)
  assert.equal(unconfirmed.ok, false)
  assert.equal(unconfirmed.error, 'conflicts')
  assert.equal(unconfirmed.conflicts.length, 1)
  assert.equal(unconfirmed.conflicts[0].existing.raw, 8)
  assert.equal(unconfirmed.conflicts[0].incoming.raw, 9)
  assert.equal(db.results.find(item => item.id === created.result.id).raw, 8, 'no write without confirmation')

  const bulk = bulkSaveResults(db, director, { ...payload, overwrite: true })
  assert.equal(bulk.ok, true)
  assert.equal(bulk.saved, 1)
  assert.equal(bulk.overwrites.length, 1)
  const stored = db.results.find(item => item.id === created.result.id)
  assert.equal(stored.raw, 9)
  assert.equal(stored.navette.shuttles, 8, 'shuttle count survives bulk upsert')
  assert.equal(stored.excluded, true, 'bulk upsert must not reactivate an excluded result')

  const explicit = bulkSaveResults(db, director, {
    institutionId: 'inst-main',
    trainingYearId: year.id,
    testKey: 'navette',
    date,
    rows: [{ studentId: 'st-1', raw: '10', shuttles: 12 }],
    overwrite: true
  })
  assert.equal(explicit.ok, true)
  assert.equal(db.results.find(item => item.id === created.result.id).navette.shuttles, 12)
})

test('mutations reject training years from another institution', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  installSur20(db, director)
  const otherYear = activeTrainingYear(db, 'inst-second')

  assert.equal(addResult(db, director, {
    studentId: 'st-1', testKey: 'hold', raw: 22, trainingYearId: otherYear.id
  }).error, 'training_year')

  assert.equal(addHooper(db, user(db, 'u-coach'), {
    studentId: 'st-1', date: '2026-04-01', sleep: 2, fatigue: 2, pain: 2, stress: 2,
    trainingYearId: otherYear.id
  }).error, 'training_year')

  assert.equal(bulkSaveResults(db, director, {
    institutionId: 'inst-main', trainingYearId: otherYear.id, testKey: 'hold',
    rows: [{ studentId: 'st-1', raw: '22' }]
  }).error, 'training_year')

  assert.equal(saveAttendance(db, user(db, 'u-coach'), {
    date: '2026-04-01', sectionId: 'sec-1', trainingYearId: otherYear.id,
    records: [{ studentId: 'st-1', status: 'present' }]
  }).error, 'training_year')
})

test('sending and reading messages creates redacted institution-scoped audit events', async () => {
  const db = await buildSeed()
  const legacyManager = user(db, 'u-manager')
  const coach = user(db, 'u-coach')
  const before = db.audit.length

  const sent = sendMessage(db, legacyManager, 'conv-main-1', 'private text')
  assert.equal(sent.ok, true)
  const sendAudit = db.audit[db.audit.length - 1]
  assert.equal(sendAudit.action, 'send_message')
  assert.equal(sendAudit.entity, 'conversation')
  assert.equal(sendAudit.institutionId, 'inst-main')
  assert.equal(JSON.stringify(sendAudit).includes('private text'), false)

  assert.equal(markConversationRead(db, coach, 'conv-main-1').ok, true)
  const readAudit = db.audit[db.audit.length - 1]
  assert.equal(readAudit.action, 'conversation_read')
  assert.equal(readAudit.institutionId, 'inst-main')
  assert.ok(db.audit.length >= before + 2)
})

test('program replacement and archive are reversible and role-checked', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const coach = user(db, 'u-coach')
  const file = {
    title: 'Programme', fileName: 'p.pdf', mimeType: 'application/pdf',
    size: 1024, dataUrl: 'data:application/pdf;base64,AAAA'
  }
  const created = addProgram(db, director, file)
  assert.equal(created.ok, true)

  assert.equal(replaceProgram(db, coach, created.program.id, file).error, 'forbidden')
  const replaced = replaceProgram(db, director, created.program.id, { ...file, fileName: 'p-v2.pdf' })
  assert.equal(replaced.ok, true)
  assert.equal(replaced.program.version, 2)
  assert.equal(db.programs.length, 2, 'previous program is retained')
  assert.equal(db.programs.find(item => item.id === created.program.id).archived, true)
  assert.equal(db.programs.find(item => item.id === created.program.id).replacedBy, replaced.program.id)

  assert.equal(archiveProgram(db, director, replaced.program.id).ok, true)
  assert.equal(db.programs.length, 2, 'safe archive is not hard deletion')
  assert.equal(db.programs.find(item => item.id === replaced.program.id).archived, true)
})

test('institution logo, explicit supervisor access and safe year deletion stay isolated', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const admin = user(db, 'u-admin')
  const supervisor = user(db, 'daf76198-448d-43c9-924a-6445178d429a')
  const logo = {
    mimeType: 'image/png', size: 100, fileName: 'logo.png',
    dataUrl: 'data:image/png;base64,AAAA'
  }

  assert.equal(setInstitutionLogo(db, director, 'inst-second', logo).error, 'forbidden')
  assert.equal(setInstitutionLogo(db, admin, 'inst-main', logo).error, 'forbidden')
  assert.equal(setInstitutionLogo(db, director, 'inst-main', { ...logo, mimeType: 'text/plain' }).error, 'type')
  assert.equal(setInstitutionLogo(db, director, 'inst-main', logo).ok, true)
  assert.equal(setInstitutionLogo(db, director, 'inst-main', { ...logo, dataUrl: 'data:image/png;base64,BBBB' }).ok, true)
  assert.equal(institutionById(db, 'inst-main').logoHistory.length, 1)
  assert.equal(institutionById(db, 'inst-second').logo, undefined)

  assert.equal(updateUserInstitutionAccess(db, director, supervisor.id, ['inst-main']).error, 'forbidden')
  assert.equal(updateUserInstitutionAccess(db, supervisor, 'u-coach', ['inst-main']).error, 'notfound')
  assert.equal(updateUserInstitutionAccess(db, supervisor, supervisor.id, ['missing']).error, 'institution')
  assert.equal(updateUserInstitutionAccess(db, supervisor, supervisor.id, ['inst-second']).ok, true)
  assert.deepEqual(user(db, supervisor.id).institutionAccess, ['inst-second'])

  const year = activeTrainingYear(db, 'inst-main')
  const countBefore = db.trainingYears.length
  assert.equal(requestTrainingYearDeletion(db, admin, year.id).error, 'forbidden')
  assert.equal(requestTrainingYearDeletion(db, director, year.id).error, 'active_year')
  assert.equal(closeTrainingYear(db, director, year.id).ok, true)
  assert.equal(requestTrainingYearDeletion(db, director, year.id).error, 'not_archived')
  assert.equal(archiveTrainingYear(db, director, year.id).ok, true, 'a closed year can be archived')
  assert.equal(requestTrainingYearDeletion(db, director, year.id).ok, true)
  const stored = db.trainingYears.find(item => item.id === year.id)
  assert.equal(stored.deletionPending, true)
  assert.equal(db.trainingYears.length, countBefore)
  assert.equal(db.results.length, 0, 'no linked history was removed')
})

test('SUR20 CSV importer accepts unambiguous Arabic and French headers', () => {
  const levels = completeSur20Levels('male')
  const body = mark => [
    mark, levels.hold[mark], levels.forearm[mark], levels.abs[mark], levels.navette[mark]
  ].join(',')

  const arabic = [
    'النقطة,العمود القار,قوة عضلات الساعدين,قوة عضلات البطن,عدو 20 متر',
    ...Array.from({ length: 21 }, (_, mark) => body(mark))
  ].join('\n')
  const arabicParsed = parseSur20Text(arabic, 'male')
  assert.deepEqual(arabicParsed.warnings, [])
  assert.equal(arabicParsed.levels.hold[7], levels.hold[7])
  assert.equal(arabicParsed.levels.navette[20], levels.navette[20])

  const french = [
    'note,barre fixe,avant-bras,abdominaux,navette',
    ...Array.from({ length: 21 }, (_, mark) => body(mark))
  ].join('\n')
  const frenchParsed = parseSur20Text(french, 'male')
  assert.deepEqual(frenchParsed.warnings, [])
  assert.equal(frenchParsed.levels.abs[12], levels.abs[12])

  const ambiguous = parseSur20Text(
    ['mark,hold,forearm,mystery,navette', ...Array.from({ length: 21 }, (_, mark) => body(mark))].join('\n'),
    'male'
  )
  assert.ok(ambiguous.warnings.includes('missing_columns:abs'))
  assert.ok(ambiguous.warnings.includes('unmapped_header:mystery'))
})

test('calculation contracts expose Navette raw shuttles and group completeness', () => {
  const metrics = navetteMetrics(3, 10)
  assert.equal(metrics.shuttles, 10)
  assert.equal(navetteMetrics(0, 10).shuttles, 10)

  const group = groupPerformance([
    { complete: true, generalAverage: 9, strengthAverage: 10, navetteAverage: 8 },
    { complete: false, generalAverage: null, strengthAverage: 12, navetteAverage: null },
    { complete: false, generalAverage: null, strengthAverage: null, navetteAverage: null }
  ])
  assert.equal(group.count, 3)
  assert.equal(group.completeCount, 1)
  assert.equal(group.incompleteCount, 2)
  assert.equal(group.denominator, 1)
  assert.equal(group.generalAverage, 9)
})

test('backend status never reports an authenticated Supabase connection from env vars', async () => {
  const status = backendStatus()
  assert.equal(status.configured, false)
  assert.equal(status.connected, false)
  assert.equal(status.authenticated, false)
  assert.equal(status.mode, 'local_demo')
  assert.equal(status.labelKey, 'settings.backendLocalDemo')

  const client = await import('../src/lib/supabaseClient.js')
  const config = client.verifyConfig()
  assert.equal(config.clientCreated, false)
  assert.equal(config.connected, false)
  assert.equal(config.authenticated, false)
})
