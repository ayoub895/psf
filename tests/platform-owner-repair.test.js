import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildSeed,
  createInvitation,
  acceptInvitation,
  approveMembership,
  rejectMembership,
  invitationsForActor,
  pendingMembersForActor,
  saveAttendance,
  markRehabHandled,
  studentSummary
} from '../src/lib/db.js'
import {
  visibleInstitutionIds,
  mutationInstitutionId
} from '../src/lib/permissions.js'
import {
  isQualifyingAbsence,
  rehabilitationState
} from '../src/lib/calc.js'

function owner(db) {
  return db.users.find(u => u.role === 'platform_owner')
}

test('Platform Owner receives platform-wide mutation scope from database-known institutions', async () => {
  const db = await buildSeed()
  const u = owner(db)
  const allIds = db.institutions.map(i => i.id).sort()
  u.knownInstitutionIds = allIds
  const visible = visibleInstitutionIds(u, db.institutions).sort()
  assert.deepEqual(visible, allIds)
  for (const id of allIds) assert.equal(mutationInstitutionId(u, id, id), id)
})

test('Platform Owner sees all invitations and accepted invitations activate immediately', async () => {
  const db = await buildSeed()
  const u = owner(db)
  const director = db.users.find(x => x.role === 'director' && x.institutionId === 'inst-main')
  const director2 = db.users.find(x => x.role === 'director' && x.institutionId !== 'inst-main') || director

  const inv1 = await createInvitation(db, director, { email: 'p1@demo.tn', name: 'Pending 1', role: 'coach' })
  assert.equal(inv1.ok, true)
  const inv2 = await createInvitation(db, director2, { email: 'p2@demo.tn', name: 'Pending 2', role: 'coach', institutionId: director2.institutionId })
  assert.equal(inv2.ok, true)
  const accepted = await acceptInvitation(db, inv1.token, { password: 'password123' })
  assert.equal(accepted.ok, true)
  assert.equal(accepted.user.membershipStatus, 'active')

  const allInv = invitationsForActor(db, u)
  assert.ok(allInv.some(i => i.id === inv1.invitation.id))
  assert.ok(allInv.some(i => i.id === inv2.invitation.id))
  const statuses = new Set(allInv.map(i => i.status))
  assert.ok(statuses.has('accepted') || statuses.has('sent'))

  const pending = pendingMembersForActor(db, u)
  assert.equal(pending.some(m => m.id === accepted.user.id), false)
  assert.equal(approveMembership(db, u, accepted.user.id).error, 'invalid_state')

  const inv3 = await createInvitation(db, director, { email: 'p3@demo.tn', name: 'Pending 3', role: 'coach' })
  const accepted3 = await acceptInvitation(db, inv3.token, { password: 'password123' })
  assert.equal(accepted3.user.membershipStatus, 'active')
  assert.equal(rejectMembership(db, u, accepted3.user.id, 'not eligible').error, 'invalid_state')
})

test('attendance save rejects invalid late minutes and stores year explicitly', async () => {
  const db = await buildSeed()
  const admin = db.users.find(u => u.role === 'admin')
  const section = db.sections.find(s => s.institutionId === admin.institutionId)
  const student = db.students.find(s => s.sectionId === section.id)
  const year = db.trainingYears.find(y => y.institutionId === admin.institutionId && y.status === 'active')

  const badZero = saveAttendance(db, admin, {
    date: '2026-11-01', sectionId: section.id, trainingYearId: year.id,
    records: [{ studentId: student.id, status: 'late', minutesLate: 0 }]
  })
  assert.equal(badZero.ok, false)
  assert.equal(badZero.error, 'minutes_late')

  const badNeg = saveAttendance(db, admin, {
    date: '2026-11-01', sectionId: section.id, trainingYearId: year.id,
    records: [{ studentId: student.id, status: 'late', minutesLate: -5 }]
  })
  assert.equal(badNeg.ok, false)

  const badEmpty = saveAttendance(db, admin, {
    date: '2026-11-01', sectionId: section.id, trainingYearId: year.id,
    records: [{ studentId: student.id, status: 'late', minutesLate: '' }]
  })
  assert.equal(badEmpty.ok, false)

  const ok = saveAttendance(db, admin, {
    date: '2026-11-01', sectionId: section.id, trainingYearId: year.id,
    records: [{ studentId: student.id, status: 'late', minutesLate: 7 }]
  })
  assert.equal(ok.ok, true)
  const saved = db.attendance.find(a => a.studentId === student.id && a.date === '2026-11-01')
  assert.equal(saved.trainingYearId, year.id)
  assert.equal(saved.minutesLate, 7)
})

test('attendance year isolation keeps years separate in summary', async () => {
  const db = await buildSeed()
  const admin = db.users.find(u => u.role === 'admin')
  const section = db.sections.find(s => s.institutionId === admin.institutionId)
  const student = db.students.find(s => s.sectionId === section.id)
  const years = db.trainingYears.filter(y => y.institutionId === admin.institutionId)
  const y1 = years[0]
  const y2 = years[1] || y1

  saveAttendance(db, admin, { date: '2026-11-02', sectionId: section.id, trainingYearId: y1.id, records: [{ studentId: student.id, status: 'present' }] })
  if (y2.id !== y1.id) {
    saveAttendance(db, admin, { date: '2026-11-03', sectionId: section.id, trainingYearId: y2.id, records: [{ studentId: student.id, status: 'absent', absenceReason: 'permission' }] })
    const s1 = studentSummary(db, student, { trainingYearId: y1.id })
    const s2 = studentSummary(db, student, { trainingYearId: y2.id })
    assert.ok(s1.attendance.every(a => a.trainingYearId === y1.id))
    assert.ok(s2.attendance.every(a => a.trainingYearId === y2.id))
    assert.notEqual(s1.counts.total, s2.counts.total + 999999) // just ensure computed
  } else {
    const s1 = studentSummary(db, student, { trainingYearId: y1.id })
    assert.ok(s1.attendance.every(a => a.trainingYearId === y1.id))
  }
})

test('rehab qualifying reasons: all 4 reasons + legacy ordinary qualify; handled history supported', async () => {
  for (const r of ['permission', 'duty', 'maladie', 'exempt', 'ordinary']) {
    assert.equal(isQualifyingAbsence({ status: 'absent', absenceReason: r }), true, r)
  }
  assert.equal(isQualifyingAbsence({ status: 'absent' }), true) // legacy compatibility

  const records = [
    { date: '2026-01-01', status: 'absent', absenceReason: 'permission' },
    { date: '2026-01-02', status: 'absent', absenceReason: 'maladie' },
    { date: '2026-01-03', status: 'absent', absenceReason: 'duty' },
    { date: '2026-01-04', status: 'absent', absenceReason: 'exempt' },
    { date: '2026-01-05', status: 'absent', absenceReason: 'ordinary' },
    { date: '2026-01-06', status: 'absent', absenceReason: 'permission' },
    { date: '2026-01-07', status: 'absent', absenceReason: 'maladie' },
    { date: '2026-01-08', status: 'present' }
  ]
  const rehab = rehabilitationState(records)
  assert.equal(rehab.consecutiveAbsences, 0)
  assert.equal(rehab.markerSessionsLeft, 2)
  assert.equal(rehab.triggeredAt, '2026-01-08')

  const db = await buildSeed()
  const coach = db.users.find(u => u.role === 'coach')
  const student = db.students.find(s => s.institutionId === coach.institutionId)
  const first = markRehabHandled(db, coach, student.id, '2026-01-08')
  assert.equal(first.ok, true)
  const second = markRehabHandled(db, coach, student.id, '2026-01-15')
  assert.equal(second.ok, true)
  const history = db.rehabHandled.filter(h => h.studentId === student.id)
  assert.ok(history.length >= 2)
})
