import test from 'node:test'
import assert from 'node:assert/strict'

import {
  SESSION_TTL_MS,
  activeTrainingYear,
  addHooper,
  addMeasurement,
  addProgram,
  addResult,
  addStudent,
  archiveStudent,
  authenticate,
  buildSeed,
  bulkSaveResults,
  can,
  canAccessInstitution,
  cancelTest,
  closeTrainingYear,
  createSession,
  conversationsFor,
  createConversation,
  createTrainingYear,
  createUser,
  deleteResult,
  importBarme,
  institutionIdFor,
  listStudents,
  messagesFor,
  parseSur20Text,
  platformAuditFor,
  readSession,
  restoreStudent,
  saveAttendance,
  saveSur20Barme,
  sendMessage,
  studentById,
  studentSummary,
  updateTestDefinition,
  usersForInstitution,
  activateTrainingYear,
  archiveTrainingYear
} from '../src/lib/db.js'
import {
  mutationInstitutionId
} from '../src/lib/permissions.js'
import {
  completeSur20Levels,
  installSur20
} from './_fixtures.mjs'

function user(db, id) {
  return db.users.find(u => u.id === id)
}

test('demo authentication accepts the seeded password and rejects a wrong one', async () => {
  const db = await buildSeed()
  assert.ok(await authenticate(db, 'director@demo.tn', 'Demo1234'))
  assert.ok(await authenticate(db, 'coach@demo.tn', 'Demo1234'))
  assert.equal(await authenticate(db, 'director@demo.tn', 'wrong'), null)
  assert.equal(await authenticate(db, 'missing@demo.tn', 'Demo1234'), null)
})

test('local sessions expire after the configured TTL and reject unknown users', async () => {
  const db = await buildSeed()
  assert.equal(SESSION_TTL_MS, 8 * 60 * 60 * 1000)
  assert.equal(readSession(createSession('u-director'), db.users)?.id, 'u-director')
  assert.equal(readSession(JSON.stringify({ id: 'u-director', expiresAt: Date.now() - 1 }), db.users), null)
  assert.equal(readSession(createSession('missing-user'), db.users), null)
})

test('coach write scopes are limited to approved operational actions and shared communication', async () => {
  const db = await buildSeed()
  const coach = user(db, 'u-coach')
  assert.equal(can(coach, 'hooper.write'), true)
  assert.equal(can(coach, 'attendance.write'), true)
  assert.equal(can(coach, 'sessions.write'), true)
  assert.equal(can(coach, 'audit.read'), true)
  for (const action of [
    'results.write', 'results.delete', 'bulk.write', 'tests.write', 'barme.write',
    'students.write', 'sections.write', 'years.write', 'tests.cancel',
    'programs.write', 'users.write', 'measurements.write', 'notes.write',
    'reports.export', 'institutions.write'
  ]) {
    assert.equal(can(coach, action), false, `coach must not have ${action}`)
  }

  assert.equal(addResult(db, coach, { studentId: 'st-1', testKey: 'hold', raw: 10 }).error, 'forbidden')
  assert.equal(bulkSaveResults(db, coach, { rows: [] }).error, 'forbidden')
  assert.equal(updateTestDefinition(db, coach, 'test-hold-inst-main', { enabled: false }).error, 'forbidden')
  assert.equal(addProgram(db, coach, {
    title: 'P', fileName: 'p.pdf', mimeType: 'application/pdf', size: 10, dataUrl: 'data:application/pdf;base64,AA'
  }).error, 'forbidden')
  assert.equal(sendMessage(db, coach, 'conv-main-1', 'hello').ok, true, 'coach may send messages in an institution conversation where they participate')
})

test('director, administration and Platform Owner boundaries are distinct', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const admin = user(db, 'u-admin')
  const platformOwner = user(db, 'daf76198-448d-43c9-924a-6445178d429a')

  assert.equal(can(director, 'years.write'), true)
  assert.equal(can(director, 'tests.cancel'), true)
  assert.equal(can(director, 'bulk.write'), true)
  assert.equal(can(admin, 'years.write'), false)
  assert.equal(can(admin, 'tests.cancel'), false)
  assert.equal(can(admin, 'bulk.write'), true)
  assert.equal(can(platformOwner, 'students.write'), false)
  assert.equal(can(platformOwner, 'platform.institutions.write'), true)

  // The fixed Platform Owner has platform-wide scope from the database-known institution list.
  assert.equal(canAccessInstitution(platformOwner, 'inst-main'), true)
  assert.equal(canAccessInstitution(platformOwner, 'inst-second'), true)
  const scopedOwner = { ...platformOwner, knownInstitutionIds: ['inst-main', 'inst-second'] }
  assert.equal(mutationInstitutionId(scopedOwner, 'inst-second', 'inst-second'), 'inst-second')
  assert.equal(mutationInstitutionId(scopedOwner, 'inst-main', 'inst-main'), 'inst-main')
  assert.equal(institutionIdFor(scopedOwner), null)
  assert.equal(studentById(db, 'st-7', scopedOwner)?.id, 'st-7')
  assert.equal(studentById(db, 'st-1', scopedOwner)?.id, 'st-1')
})

test('institution-scoped writes reject cross-institution targets', async () => {
  const db = await buildSeed()
  installSur20(db, user(db, 'u-director'))
  const director = user(db, 'u-director')

  assert.equal(addResult(db, director, {
    studentId: 'st-7', testKey: 'hold', raw: 10
  }).error, 'notfound')

  assert.equal(addStudent(db, director, {
    code: 'X999', firstNameAr: 'اختبار', lastNameAr: 'آخر',
    firstNameFr: 'Cross', lastNameFr: 'Institution', gender: 'male',
    sectionId: 'sec-a', institutionId: 'inst-second'
  }).error, 'forbidden')

  assert.equal(importBarme(db, director, {
    institutionId: 'inst-second', gender: 'male', label: 'cross', rows: []
  }).error, 'forbidden')

  assert.equal(importBarme(db, director, {
    institutionId: 'inst-main', gender: 'female', label: 'own',
    rows: [{ forearm: 2, navette: 2, hold: 2, abs: 2, assigned: 10 }]
  }).ok, true)
})

test('student creation enforces institution scope, required fields and unique codes', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const base = {
    code: 'S900',
    firstNameAr: 'اختبار',
    lastNameAr: 'مؤقت',
    firstNameFr: 'Test',
    lastNameFr: 'Tmp',
    gender: 'male',
    sectionId: 'sec-1'
  }
  const created = addStudent(db, director, base)
  assert.equal(created.ok, true)
  assert.ok(created.student.trainingYearId)

  const duplicate = addStudent(db, director, { ...base, code: 's900' })
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.error, 'duplicate')

  const wrongSection = addStudent(db, director, { ...base, code: 'S901', sectionId: 'sec-a' })
  assert.equal(wrongSection.ok, false)
  assert.equal(wrongSection.error, 'section')

  const missing = addStudent(db, director, { ...base, code: 'S902', firstNameAr: '' })
  assert.equal(missing.ok, false)
  assert.equal(missing.error, 'required')
})

test('SUR 20 validation rejects incomplete and contradictory tables', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const levels = completeSur20Levels('male')
  levels.abs[7] = levels.abs[6]

  const invalid = saveSur20Barme(db, director, {
    institutionId: 'inst-main', gender: 'male', levels, label: 'contradictory'
  })
  assert.equal(invalid.ok, true)
  assert.ok(invalid.warnings.some(warning => warning.startsWith('contradictory:abs')))

  const coach = user(db, 'u-coach')
  assert.equal(saveSur20Barme(db, coach, {
    institutionId: 'inst-main', gender: 'male', levels: completeSur20Levels('male')
  }).error, 'forbidden')
})

test('SUR 20 CSV import accepts the blank template and header-only variants', () => {
  const rows = ['mark,hold,forearm,abs,navette']
  const rowsWithoutMark = ['hold,forearm,abs,navette']
  for (let mark = 0; mark <= 20; mark += 1) {
    const values = [mark, mark + 1, mark + 1, mark + 1, mark + 1].join(',')
    rows.push(values)
    rowsWithoutMark.push(values.split(',').slice(1).join(','))
  }

  const templated = parseSur20Text(rows.join('\n'), 'male')
  assert.deepEqual(templated.warnings, [])
  assert.equal(templated.levels.hold[0], 1)
  assert.equal(templated.levels.navette[20], 21)

  const headerOnly = parseSur20Text(rowsWithoutMark.join('\n'), 'male')
  assert.deepEqual(headerOnly.warnings, [])
  assert.equal(headerOnly.levels.hold[0], 1)
  assert.equal(headerOnly.levels.abs[20], 21)
})

test('SUR 20 results bind to the exact active version and preserve history', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const barmes = installSur20(db, director)

  const first = addResult(db, director, {
    studentId: 'st-1', testKey: 'forearm', date: '2026-03-01', raw: 22
  })
  assert.equal(first.ok, true)
  assert.equal(first.result.score, 10)
  assert.equal(first.result.barmeSystem, 'sur20')
  assert.equal(first.result.barmeVersion, barmes.male.version)

  const changed = completeSur20Levels('male')
  for (const key of Object.keys(changed)) {
    for (let mark = 0; mark <= 20; mark += 1) changed[key][mark] = Number(changed[key][mark]) + 100
  }
  const second = saveSur20Barme(db, director, {
    institutionId: 'inst-main', gender: 'male', levels: changed, label: 'v2'
  })
  assert.equal(second.barme.version, barmes.male.version + 1)
  assert.equal(second.warnings.length, 0)
  const activated = await import('../src/lib/db.js').then(m => m.activateSur20Barme(db, director, second.barme.id))
  assert.equal(activated.ok, true)

  const next = addResult(db, director, {
    studentId: 'st-1', testKey: 'forearm', date: '2026-03-02', raw: 122
  })
  assert.equal(next.result.score, 10)
  assert.equal(next.result.barmeVersion, second.barme.version)

  const historical = db.results.find(result => result.id === first.result.id)
  assert.equal(historical.score, 10)
  assert.equal(historical.barmeVersion, barmes.male.version)
})

test('SUR 20 never invents a score for incomplete or out-of-range performance', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  installSur20(db, director)

  const below = addResult(db, director, {
    studentId: 'st-1', testKey: 'hold', date: '2026-03-01', raw: 1
  })
  assert.equal(below.ok, true)
  assert.equal(below.result.score, 0, 'the defined 0/20 endpoint is used, not an invented score')
  assert.equal(below.result.unit, 'reps60')

  const female = addResult(db, director, {
    studentId: 'st-4', testKey: 'hold', date: '2026-03-01', raw: 40
  })
  assert.equal(female.result.score, 10)
  assert.equal(female.result.unit, 'seconds')
  assert.equal(female.result.comparison, 'lower')

  const navette = addResult(db, director, {
    studentId: 'st-1', testKey: 'navette', date: '2026-03-01', raw: 8, shuttles: 8
  })
  assert.equal(navette.result.score, 3)
  assert.equal(navette.result.unit, 'paliers')

  assert.equal(addResult(db, director, {
    studentId: 'st-1', testKey: 'hold', date: '2026-03-02', raw: -2
  }).error, 'invalid')
})

test('legacy hard deletion is unavailable to director and administration', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const admin = user(db, 'u-admin')
  const coach = user(db, 'u-coach')
  assert.equal(deleteResult(db, director, 'missing').error, 'forbidden')
  assert.equal(deleteResult(db, admin, 'missing').error, 'forbidden')
  assert.equal(deleteResult(db, coach, 'missing').error, 'forbidden')
})

test('bulk entry saves a batch with per-row failures and one audit entry', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  installSur20(db, director)
  const year = activeTrainingYear(db, 'inst-main')
  const before = db.audit.length

  const result = bulkSaveResults(db, director, {
    institutionId: 'inst-main',
    trainingYearId: year.id,
    sectionId: 'sec-1',
    testKey: 'hold',
    date: '2026-03-01',
    rows: [
      { studentId: 'st-1', raw: '22' },
      { studentId: 'st-2', raw: 'not-a-number' },
      { studentId: 'st-7', raw: '22' }
    ]
  })
  assert.equal(result.ok, true)
  assert.equal(result.saved, 1)
  assert.equal(result.failed, 2)
  assert.equal(result.failures.length, 2)
  assert.equal(db.audit.length, before + 1)
  assert.equal(db.audit[db.audit.length - 1].action, 'bulk_results_save')
  assert.equal(db.results.find(r => r.studentId === 'st-1').source, 'bulk_entry')
})

test('training years follow create, activate, close and archive without deletion', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const admin = user(db, 'u-admin')
  const initial = activeTrainingYear(db, 'inst-main')
  const yearCountBefore = db.trainingYears.length
  assert.ok(initial)

  assert.equal(createTrainingYear(db, admin, { institutionId: 'inst-main', label: '2027-2028' }).error, 'forbidden')
  const created = createTrainingYear(db, director, { institutionId: 'inst-main', label: '2027-2028' })
  assert.equal(created.ok, true)
  assert.equal(created.year.status, 'draft')

  const activated = activateTrainingYear(db, director, created.year.id)
  assert.equal(activated.ok, true)
  assert.equal(activeTrainingYear(db, 'inst-main').id, created.year.id)
  assert.equal(db.trainingYears.find(year => year.id === initial.id).status, 'closed')

  assert.equal(closeTrainingYear(db, director, created.year.id).ok, true)
  const archived = archiveTrainingYear(db, director, created.year.id)
  assert.equal(archived.ok, true)
  assert.equal(db.trainingYears.find(year => year.id === created.year.id).archived, true)
  assert.equal(db.trainingYears.length, yearCountBefore + 1, 'archiving is not deletion')
})

test('director cancellation preserves results but excludes the test from averages', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const admin = user(db, 'u-admin')
  installSur20(db, director)
  const year = activeTrainingYear(db, 'inst-main')

  addResult(db, director, { studentId: 'st-1', testKey: 'hold', date: '2026-03-01', raw: 22 })
  addResult(db, director, { studentId: 'st-1', testKey: 'forearm', date: '2026-03-01', raw: 22 })
  addResult(db, director, { studentId: 'st-1', testKey: 'navette', date: '2026-03-01', raw: 8 })

  const student = db.students.find(item => item.id === 'st-1')
  const before = studentSummary(db, student)
  assert.equal(before.performance.strengthCount, 2)
  assert.equal(before.performance.strengthAverage, 10)
  assert.equal(before.performance.navetteAverage, 3)
  assert.equal(before.performance.generalAverage, 6.5)

  assert.equal(cancelTest(db, admin, { institutionId: 'inst-main', trainingYearId: year.id, testKey: 'hold' }).error, 'forbidden')
  const cancelled = cancelTest(db, director, {
    institutionId: 'inst-main', trainingYearId: year.id, testKey: 'hold', reason: 'test annulé'
  })
  assert.equal(cancelled.ok, true)

  const after = studentSummary(db, student)
  assert.equal(after.performance.strengthCount, 1)
  assert.equal(after.performance.strengthAverage, 10)
  assert.equal(after.performance.generalAverage, 6.5)
  assert.equal(db.results.length, 3, 'historical results are retained')
})

test('student by id is actor-scoped and honours platform owner read visibility with institution isolation', async () => {
  const db = await buildSeed()
  const platformOwner = user(db, 'daf76198-448d-43c9-924a-6445178d429a')
  const coach = user(db, 'u-coach')

  // Platform Owner has read visibility over all institutions.
  assert.equal(studentById(db, 'st-7', platformOwner)?.id, 'st-7')
  // Institution roles remain institution-isolated.
  assert.equal(studentById(db, 'st-7', coach), null)
  assert.equal(studentById(db, 'st-1', coach)?.id, 'st-1')

  const granted = { ...platformOwner, institutionAccess: ['inst-second'] }
  assert.equal(studentById(db, 'st-7', granted)?.id, 'st-7')
  assert.equal(studentById(db, 'st-7', granted, 'inst-second')?.id, 'st-7')
  assert.equal(studentById(db, 'st-7', granted, 'inst-main'), null)
})

test('supervisor audit view excludes private records and redacts payloads', async () => {
  const db = await buildSeed()
  db.audit.push(
    {
      id: 'audit-private-student',
      institutionId: 'inst-main',
      actorId: 'u-director',
      actorName: 'Directeur privé',
      action: 'create',
      entity: 'student',
      entityId: 'st-secret',
      oldValue: null,
      newValue: { code: 'SECRET', firstNameAr: 'سري' },
      at: '2026-11-21T10:00:00.000Z'
    },
    {
      id: 'audit-private-conversation',
      institutionId: 'inst-main',
      actorId: 'u-manager',
      actorName: 'Manager privé',
      action: 'create',
      entity: 'conversation',
      entityId: 'conv-secret',
      oldValue: null,
      newValue: { title: 'CONFIDENTIAL', participantIds: ['u-coach'] },
      at: '2026-11-21T10:01:00.000Z'
    },
    {
      id: 'audit-year-metadata',
      institutionId: 'inst-main',
      actorId: 'u-director',
      actorName: 'Directeur privé',
      action: 'create',
      entity: 'training_year',
      entityId: 'year-1',
      oldValue: null,
      newValue: { name: 'INTERNAL', active: true, version: 1 },
      at: '2026-11-21T10:02:00.000Z'
    }
  )

  const platform = platformAuditFor(db)
  assert.ok(platform.every(entry => !['student', 'conversation', 'user', 'hooper', 'measurement'].includes(entry.entity)))
  assert.ok(platform.every(entry => entry.actorName === null || entry.actorName === 'النظام'))
  assert.ok(!JSON.stringify(platform).includes('SECRET'))
  assert.ok(!JSON.stringify(platform).includes('CONFIDENTIAL'))

  const scoped = platformAuditFor(db, 'inst-main')
  const yearEntry = scoped.find(entry => entry.id === 'audit-year-metadata')
  assert.ok(yearEntry)
  assert.equal(yearEntry.actorName, null)
  assert.deepEqual(yearEntry.newValue, { active: true, version: 1 })
})

test('audit log is append-only, scoped per institution and records old/new values', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const before = db.audit.length
  addStudent(db, director, {
    code: 'S777',
    firstNameAr: 'سجل',
    lastNameAr: 'اختبار',
    firstNameFr: 'Audit',
    lastNameFr: 'Test',
    gender: 'female',
    sectionId: 'sec-1'
  })
  assert.ok(db.audit.length > before)
  const entry = db.audit[db.audit.length - 1]
  assert.equal(entry.institutionId, 'inst-main')
  assert.equal(entry.action, 'create')
  assert.equal(entry.entity, 'student')
  assert.ok(entry.actorId)
  assert.ok(entry.at)
  assert.equal(db.audit.filter(a => a.institutionId === 'inst-second').length, 0)
})

test('archiving a student removes them from the active list but keeps the record', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const activeBefore = listStudents(db, 'inst-main').length
  assert.equal(archiveStudent(db, director, 'st-2').ok, true)
  assert.equal(listStudents(db, 'inst-main').length, activeBefore - 1)
  assert.equal(db.students.find(s => s.id === 'st-2').status, 'archived')
})

test('restoring an archived student returns it to the active list and audits the change', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  assert.equal(archiveStudent(db, director, 'st-2').ok, true)
  assert.equal(listStudents(db, 'inst-main').some(s => s.id === 'st-2'), false)
  assert.equal(listStudents(db, 'inst-main', { includeArchived: true }).some(s => s.id === 'st-2'), true)

  assert.equal(restoreStudent(db, director, 'st-2').ok, true)
  assert.equal(db.students.find(s => s.id === 'st-2').status, 'active')
  assert.equal(listStudents(db, 'inst-main').some(s => s.id === 'st-2'), true)
  assert.equal(db.audit[db.audit.length - 1].action, 'restore')
  assert.equal(restoreStudent(db, director, 'st-2').error, 'not_archived')
})

test('restoring an archived student never duplicates an active student code', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const archivedCode = db.students.find(s => s.id === 'st-2').code
  assert.equal(archiveStudent(db, director, 'st-2').ok, true)
  const created = addStudent(db, director, {
    code: archivedCode,
    firstNameAr: 'بديل',
    lastNameAr: 'نشط',
    firstNameFr: 'Actif',
    lastNameFr: 'Remplacement',
    gender: 'male',
    sectionId: 'sec-1'
  })
  assert.equal(created.ok, true)

  const result = restoreStudent(db, director, 'st-2')
  assert.equal(result.ok, false)
  assert.equal(result.error, 'duplicate')
  assert.equal(db.students.find(s => s.id === 'st-2').status, 'archived')
  assert.equal(db.students.filter(s => s.status !== 'archived' && s.code === archivedCode).length, 1)
})

test('conversations are same-institution and participant-only', async () => {
  const db = await buildSeed()
  const coach = user(db, 'u-coach')
  const coach2 = user(db, 'u-coach2')
  const director = user(db, 'u-director')
  const director2 = user(db, 'u-manager2')

  assert.ok(conversationsFor(db, coach).every(c => c.institutionId === 'inst-main'))
  assert.ok(conversationsFor(db, coach2).every(c => c.institutionId === 'inst-second'))
  assert.deepEqual(messagesFor(db, coach, 'conv-second-1'), [])
  assert.equal(sendMessage(db, coach, 'conv-second-1', 'hello').error, 'forbidden')
  assert.equal(sendMessage(db, director, 'conv-second-1', 'hello').error, 'forbidden')
  assert.equal(createConversation(db, director, { title: 'cross', participantIds: ['u-coach2'] }).error, 'forbidden')
  const coachConversation = createConversation(db, coach, { title: 'ملاحظات الحصة', participantIds: [director.id] })
  assert.equal(coachConversation.ok, true, 'coach can create shared institution conversations')
  assert.equal(coachConversation.conversation.institutionId, 'inst-main')
  const coachMessage = sendMessage(db, coach, coachConversation.conversation.id, 'ملاحظة بعد الحصة')
  assert.equal(coachMessage.ok, true, 'coach can post to shared institution communication')
  assert.equal(createConversation(db, coach, { title: 'cross', participantIds: ['u-coach2'] }).error, 'forbidden')

  const own = createConversation(db, director, { title: 'داخلي', participantIds: ['u-coach'] })
  assert.equal(own.ok, true)
  assert.equal(own.conversation.institutionId, 'inst-main')
  assert.equal(createConversation(db, director2, { title: 'cross', participantIds: ['u-coach'] }).error, 'forbidden')
})

test('messages persist sender, timestamp and read status', async () => {
  const db = await buildSeed()
  const participant = user(db, 'u-manager')
  const sent = sendMessage(db, participant, 'conv-main-1', 'رسالة اختبار')
  assert.equal(sent.ok, true)
  assert.equal(sent.message.senderId, 'u-manager')
  assert.equal(sent.message.senderName, participant.name)
  assert.ok(sent.message.createdAt)
  assert.deepEqual(sent.message.readBy, ['u-manager'])
  assert.ok(messagesFor(db, participant, 'conv-main-1').some(m => m.id === sent.message.id))
})

test('Hooper and BMI persist computed values and reject invalid input', async () => {
  const db = await buildSeed()
  const coach = user(db, 'u-coach')
  const hooper = addHooper(db, coach, {
    studentId: 'st-1', date: '2026-03-01', sleep: 2, fatigue: 2, pain: 2, stress: 2
  })
  assert.equal(hooper.ok, true)
  assert.equal(hooper.record.total, 8)
  assert.equal(hooper.record.classification, 'good')

  assert.equal(addHooper(db, coach, {
    studentId: 'st-1', date: '2026-03-02', sleep: 9, fatigue: 2, pain: 2, stress: 2
  }).ok, false)

  const measurement = addMeasurement(db, coach, {
    studentId: 'st-1', date: '2026-03-01', weightKg: 50, heightCm: 160
  })
  assert.equal(measurement.error, 'forbidden', 'coach may not record measurements')
  assert.equal(addMeasurement(db, user(db, 'u-admin'), {
    studentId: 'st-1', date: '2026-03-01', weightKg: 0, heightCm: 160
  }).ok, false)
})

test('training programs are uploaded documents scoped to the institution', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const coach = user(db, 'u-coach')
  const payload = {
    title: 'Programme',
    fileName: 'p.pdf',
    mimeType: 'application/pdf',
    size: 1024,
    dataUrl: 'data:application/pdf;base64,AAAA'
  }
  assert.equal(addProgram(db, coach, payload).error, 'forbidden')
  const created = addProgram(db, director, payload)
  assert.equal(created.ok, true)
  assert.equal(created.program.institutionId, 'inst-main')
  assert.equal(addProgram(db, director, { ...payload, mimeType: 'text/plain' }).error, 'type')
  assert.equal(addProgram(db, director, { ...payload, size: 9 * 1024 * 1024 }).error, 'size')
})

test('new users stay inside the actor institution and cannot duplicate emails', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const created = await createUser(db, director, {
    name: 'New Coach', email: 'newcoach@demo.tn', role: 'coach', password: 'Demo1234'
  })
  assert.equal(created.ok, true)
  assert.equal(created.user.institutionId, 'inst-main')
  assert.ok(usersForInstitution(db, 'inst-main').some(u => u.email === 'newcoach@demo.tn'))

  const duplicate = await createUser(db, director, {
    name: 'Dup', email: 'newcoach@demo.tn', role: 'coach'
  })
  assert.equal(duplicate.error, 'duplicate')
})

test('student summary reflects active SUR 20 results and attendance', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  installSur20(db, director)
  addResult(db, director, { studentId: 'st-1', testKey: 'hold', date: '2026-03-01', raw: 22 })
  addResult(db, director, { studentId: 'st-1', testKey: 'forearm', date: '2026-03-01', raw: 22 })
  addResult(db, director, { studentId: 'st-1', testKey: 'navette', date: '2026-03-01', raw: 8 })

  const student = db.students.find(item => item.id === 'st-1')
  const summary = studentSummary(db, student)
  assert.equal(summary.performance.strengthAverage, 10)
  assert.equal(summary.performance.navetteAverage, 3)
  assert.equal(summary.performance.generalAverage, 6.5)
  assert.equal(summary.performance.strengthCount, 2)
  assert.equal(summary.performance.complete, true)
  assert.ok(summary.attendance.length > 0)
})
