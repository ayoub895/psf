import test from 'node:test'
import assert from 'node:assert/strict'

import {
  RESULT_STATUSES,
  activeTrainingYear,
  addNotebookEntry,
  addResult,
  auditFor,
  buildSeed,
  deleteNotebookEntry,
  notebookEntriesFor,
  platformAuditFor,
  setResultStatus,
  setStudentTestStatus,
  statusHistoryFor,
  studentSummary,
  updateNotebookEntry
} from '../src/lib/db.js'
import {
  buildStudentReport
} from '../src/lib/reports.js'
import {
  installSur20
} from './_fixtures.mjs'

function user(db, id) {
  return db.users.find(item => item.id === id)
}

function resultPayload(db, overrides = {}) {
  return {
    institutionId: 'inst-main',
    trainingYearId: activeTrainingYear(db, 'inst-main').id,
    studentId: 'st-1',
    testKey: 'hold',
    date: '2026-03-01',
    status: 'pending',
    reason: 'awaiting retest',
    ...overrides
  }
}

test('private notebook entries are owner-only and ignore forged ownership', async () => {
  const db = await buildSeed()
  const coach = user(db, 'u-coach')
  const supervisor = user(db, 'daf76198-448d-43c9-924a-6445178d429a')
  const auditBefore = db.audit.length

  const created = addNotebookEntry(db, coach, {
    studentId: 'st-1',
    title: '  Private note  ',
    text: '  confidential coaching observation  ',
    ownerId: supervisor.id,
    institutionId: 'inst-second'
  })
  assert.equal(created.ok, true)
  assert.equal(created.entry.ownerId, coach.id, 'ownerId cannot be forged by the caller')
  assert.equal(created.entry.institutionId, 'inst-main', 'institution cannot be forged by the caller')
  assert.equal(created.entry.studentId, 'st-1')
  assert.equal(created.entry.title, 'Private note')
  assert.equal(created.entry.text, 'confidential coaching observation')
  assert.ok(created.entry.createdAt)
  assert.ok(created.entry.updatedAt)
  assert.equal(db.coachNotebook.length, 1)
  assert.equal(db.audit.length, auditBefore, 'private notebook writes are not institutional audit events')
  assert.deepEqual(notebookEntriesFor(db, coach).map(entry => entry.id), [created.entry.id])

  assert.equal(addNotebookEntry(db, coach, { text: '   ' }).error, 'required')
  assert.equal(addNotebookEntry(db, coach, { studentId: 'st-7', text: 'foreign student' }).error, 'student')

  const updated = updateNotebookEntry(db, coach, created.entry.id, {
    text: '  revised  ', title: 'Revised', ownerId: supervisor.id, studentId: 'st-2'
  })
  assert.equal(updated.ok, true)
  assert.equal(updated.entry.text, 'revised')
  assert.equal(updated.entry.title, 'Revised')
  assert.equal(updated.entry.ownerId, coach.id)
  assert.equal(updated.entry.studentId, 'st-1', 'a notebook entry cannot be reassigned to another student')
  assert.ok(updated.entry.updatedAt)

  assert.equal(deleteNotebookEntry(db, coach, created.entry.id).ok, true)
  assert.deepEqual(notebookEntriesFor(db, coach), [])
  assert.equal(deleteNotebookEntry(db, coach, created.entry.id).error, 'notfound')
})

test('no supervisor, director, admin or other coach can read or mutate a private notebook', async () => {
  const db = await buildSeed()
  const owner = user(db, 'u-coach')
  const otherCoach = user(db, 'u-coach2')
  const director = user(db, 'u-director')
  const admin = user(db, 'u-admin')
  const supervisor = user(db, 'daf76198-448d-43c9-924a-6445178d429a')
  const scopedSupervisor = { ...supervisor, institutionAccess: ['inst-main'] }
  const created = addNotebookEntry(db, owner, { text: 'only for the owner' })
  assert.equal(created.ok, true)

  for (const actor of [otherCoach, director, admin, supervisor, scopedSupervisor]) {
    assert.deepEqual(notebookEntriesFor(db, actor), [], `${actor.id} must not see the notebook`)
    const expected = actor.role === 'coach' ? 'notfound' : 'forbidden'
    assert.equal(updateNotebookEntry(db, actor, created.entry.id, { text: 'tampered' }).error, expected)
    assert.equal(deleteNotebookEntry(db, actor, created.entry.id).error, expected)
  }
  for (const actor of [director, admin, supervisor, scopedSupervisor]) {
    assert.equal(addNotebookEntry(db, actor, { text: 'tampered' }).error, 'forbidden')
  }
  assert.equal(db.coachNotebook[0].text, 'only for the owner')

  const pendingCoach = { ...owner, membershipStatus: 'pending' }
  assert.deepEqual(notebookEntriesFor(db, pendingCoach), [])
  assert.equal(addNotebookEntry(db, pendingCoach, { text: 'blocked' }).error, 'forbidden')
  assert.equal(updateNotebookEntry(db, pendingCoach, created.entry.id, { text: 'blocked' }).error, 'forbidden')
  assert.equal(deleteNotebookEntry(db, pendingCoach, created.entry.id).error, 'forbidden')
})

test('notebook text never appears in institutional notes, reports or audit logs', async () => {
  const db = await buildSeed()
  const coach = user(db, 'u-coach')
  const director = user(db, 'u-director')
  const secret = 'PRIVATE_NOTEBOOK_SENTINEL'
  addNotebookEntry(db, coach, { studentId: 'st-1', title: secret, text: secret })

  const student = db.students.find(item => item.id === 'st-1')
  const summary = studentSummary(db, student, { trainingYearId: activeTrainingYear(db, 'inst-main').id })
  const report = buildStudentReport(db, student, 'en', { actor: director })

  assert.equal(JSON.stringify(db.notes).includes(secret), false)
  assert.equal(JSON.stringify(summary.notes).includes(secret), false)
  assert.equal(JSON.stringify(report.notes).includes(secret), false)
  assert.equal(JSON.stringify(report.results).includes(secret), false)
  assert.equal(JSON.stringify(auditFor(db, 'inst-main')).includes(secret), false)
  assert.equal(JSON.stringify(platformAuditFor(db)).includes(secret), false)
})

test('result statuses are exactly pending, performed and exempt', () => {
  assert.deepEqual([...RESULT_STATUSES], ['pending', 'performed', 'exempt'])
})

test('result status is editable with actor, date, reason and transition history', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  installSur20(db, director)
  const year = activeTrainingYear(db, 'inst-main')
  const created = addResult(db, director, {
    studentId: 'st-1', testKey: 'hold', raw: 22, date: '2026-03-01', trainingYearId: year.id
  })
  assert.equal(created.ok, true)
  assert.equal(created.result.status, 'performed')
  assert.equal(created.result.excluded, false)

  const pending = setResultStatus(db, director, created.result.id, 'pending', 'needs retest')
  assert.equal(pending.ok, true)
  assert.equal(pending.result.status, 'pending')
  assert.equal(pending.result.excluded, false)
  const exempt = setResultStatus(db, director, created.result.id, 'exempt', 'medical exemption')
  assert.equal(exempt.result.status, 'exempt')
  assert.equal(exempt.result.excluded, true)
  const back = setResultStatus(db, director, created.result.id, 'performed', 'retest completed')
  assert.equal(back.result.status, 'performed')
  assert.equal(back.result.excluded, false)
  assert.equal(back.result.statusUpdatedBy, director.id)
  assert.ok(back.result.statusUpdatedAt)

  const history = statusHistoryFor(db, created.result.id)
  assert.ok(history.length >= 3)
  const pendingEntry = history.find(entry => entry.newStatus === 'pending')
  const exemptEntry = history.find(entry => entry.newStatus === 'exempt')
  const performedEntry = history.find(entry => entry.newStatus === 'performed' && entry.reason === 'retest completed')
  for (const entry of [pendingEntry, exemptEntry, performedEntry]) {
    assert.ok(entry)
    assert.equal(entry.resultId, created.result.id)
    assert.equal(entry.studentId, 'st-1')
    assert.equal(entry.testKey, 'hold')
    assert.equal(entry.institutionId, 'inst-main')
    assert.equal(entry.actorId, director.id)
    assert.equal(entry.actorName, director.name)
    assert.match(entry.at, /^\d{4}-\d{2}-\d{2}T/)
  }
  assert.equal(pendingEntry.previousStatus, 'performed')
  assert.equal(pendingEntry.reason, 'needs retest')
  assert.equal(exemptEntry.previousStatus, 'pending')
  assert.equal(exemptEntry.reason, 'medical exemption')
  assert.equal(performedEntry.previousStatus, 'exempt')
  assert.equal(performedEntry.reason, 'retest completed')

  const historyLength = statusHistoryFor(db, created.result.id).length
  assert.equal(setResultStatus(db, director, created.result.id, 'performed').ok, true)
  assert.equal(statusHistoryFor(db, created.result.id).length, historyLength, 'a no-op change adds no transition')
  assert.ok(db.audit.some(entry => entry.action === 'result_status_change' && entry.newValue.reason === 'medical exemption'))
})

test('setStudentTestStatus records a status-only entry without inventing raw values', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const created = setStudentTestStatus(db, director, resultPayload(db, { testKey: 'navette' }))

  assert.equal(created.ok, true)
  const stored = db.results.find(item => item.id === created.result.id)
  assert.equal(stored.status, 'pending')
  assert.equal(stored.raw, null)
  assert.equal(stored.score, null)
  assert.equal(stored.mark, null)
  assert.equal(stored.navette, null)
  assert.equal(stored.source, 'status_entry')
  assert.equal(stored.recordedBy, director.id)
  assert.ok(stored.trainingYearId)
  assert.equal(db.results.length, 1, 'status-only entry does not fabricate a measured result')

  const history = statusHistoryFor(db, stored.id)
  assert.equal(history.length, 1)
  assert.equal(history[0].newStatus, 'pending')
  assert.equal(history[0].previousStatus, null, 'the first status entry has no fabricated prior state')
  assert.equal(history[0].actorId, director.id)
  assert.ok(history[0].at)
  assert.equal(history[0].reason, 'awaiting retest')
  const audit = db.audit[db.audit.length - 1]
  assert.equal(audit.action, 'result_status_change')
  assert.equal(audit.newValue.reason, 'awaiting retest')
})

test('a status-only entry is reused and editable for the same student, test and date', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const payload = resultPayload(db, { testKey: 'forearm' })
  const first = setStudentTestStatus(db, director, payload)
  assert.equal(first.ok, true)

  const second = setStudentTestStatus(db, director, { ...payload, status: 'exempt', reason: 'absent that day' })
  assert.equal(second.ok, true)
  assert.equal(second.result.id, first.result.id, 'no duplicate result row is created')
  assert.equal(second.result.status, 'exempt')
  assert.equal(second.result.excluded, true)
  assert.equal(second.result.raw, null)
  assert.equal(db.results.length, 1)

  const history = statusHistoryFor(db, first.result.id)
  assert.ok(history.some(entry => entry.newStatus === 'pending' && entry.previousStatus === null && entry.reason === 'awaiting retest'))
  assert.ok(history.some(entry => entry.newStatus === 'exempt' && entry.previousStatus === 'pending' && entry.reason === 'absent that day'))
})

test('status changes remove results from averages while preserving history', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  installSur20(db, director)
  const year = activeTrainingYear(db, 'inst-main')
  for (const [testKey, raw] of [['hold', 22], ['forearm', 22], ['navette', 8]]) {
    const created = addResult(db, director, {
      studentId: 'st-1', testKey, raw, shuttles: 8, date: '2026-03-01', trainingYearId: year.id
    })
    assert.equal(created.ok, true)
  }
  const student = db.students.find(item => item.id === 'st-1')
  const before = studentSummary(db, student)
  assert.equal(before.performance.strengthCount, 2)
  assert.equal(before.performance.strengthAverage, 10)
  assert.equal(before.performance.navetteAverage, 3)
  assert.equal(before.performance.generalAverage, 6.5)

  const hold = db.results.find(item => item.testKey === 'hold')
  const navette = db.results.find(item => item.testKey === 'navette')
  setResultStatus(db, director, hold.id, 'pending', 'not performed yet')
  const afterPending = studentSummary(db, student)
  assert.equal(afterPending.performance.latest.hold, undefined)
  assert.equal(afterPending.performance.scores.hold, null)
  assert.equal(afterPending.performance.strengthCount, 1)
  assert.equal(afterPending.performance.strengthAverage, 10, 'forearm is the only remaining strength result')
  assert.equal(afterPending.performance.generalAverage, 6.5)

  setResultStatus(db, director, navette.id, 'exempt', 'injured')
  const afterExempt = studentSummary(db, student)
  assert.equal(afterExempt.performance.latest.navette, undefined)
  assert.equal(afterExempt.performance.navetteAverage, null)
  assert.equal(afterExempt.performance.generalAverage, null)
  assert.equal(afterExempt.performance.complete, false)

  setResultStatus(db, director, hold.id, 'performed', 'retest done')
  setResultStatus(db, director, navette.id, 'performed', 'retest done')
  const restored = studentSummary(db, student)
  assert.equal(restored.performance.strengthCount, 2)
  assert.equal(restored.performance.generalAverage, 6.5)
  assert.equal(db.results.length, 3, 'no status change deletes historical results')
  assert.ok(statusHistoryFor(db, hold.id).length >= 2)
  assert.ok(statusHistoryFor(db, navette.id).length >= 2)
})

test('status writes enforce role, status vocabulary and institution scope', async () => {
  const db = await buildSeed()
  const director = user(db, 'u-director')
  const director2 = user(db, 'u-manager2')
  const coach = user(db, 'u-coach')
  const payload = resultPayload(db)

  assert.equal(setStudentTestStatus(db, coach, payload).error, 'forbidden')
  assert.equal(setStudentTestStatus(db, director, { ...payload, status: 'unknown' }).error, 'status')
  assert.equal(setStudentTestStatus(db, director2, payload).error, 'forbidden')
  assert.equal(setStudentTestStatus(db, director, { ...payload, institutionId: 'inst-second' }).error, 'forbidden')

  const created = setStudentTestStatus(db, director, payload)
  assert.equal(created.ok, true)
  const resultId = created.result.id
  assert.equal(setResultStatus(db, coach, resultId, 'exempt').error, 'forbidden')
  assert.equal(setResultStatus(db, director2, resultId, 'exempt').error, 'forbidden')
  assert.equal(setResultStatus(db, director, resultId, 'unknown').error, 'status')
  assert.equal(setResultStatus(db, director, 'missing-result', 'exempt').error, 'notfound')
  assert.equal(statusHistoryFor(db, resultId).length, 1)
})
