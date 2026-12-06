import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSeed,
  markRehabHandled
} from '../src/lib/db.js'

test('rehabilitation follow-up is recorded once per student and trigger date', async () => {
  const db = await buildSeed()
  const coach = db.users.find(user => user.id === 'u-coach')
  const student = db.students.find(item => item.institutionId === coach.institutionId)
  assert.ok(student)

  const first = markRehabHandled(db, coach, student.id, '2026-11-20')
  assert.equal(first.ok, true)
  assert.equal(first.alreadyHandled, undefined)
  assert.equal(db.rehabHandled.length, 1)
  assert.equal(db.rehabHandled[0].studentId, student.id)
  assert.equal(db.rehabHandled[0].triggeredAt, '2026-11-20')

  const repeated = markRehabHandled(db, coach, student.id, '2026-11-20')
  assert.equal(repeated.ok, true)
  assert.equal(repeated.alreadyHandled, true)
  assert.equal(db.rehabHandled.length, 1)
})
