import test from 'node:test'
import assert from 'node:assert/strict'

import {
  computeBmi,
  generalAverage,
  groupPerformance,
  hooperClassification,
  hooperTotal,
  navetteMetrics,
  performanceFromResults,
  rehabilitationState,
  scoreFromBarme,
  strengthAverage
} from '../src/lib/calc.js'

// Test-only fixture. The owner did not supply BARÈME values, so this table is
// deliberately synthetic and is never shipped as real data.
const FIXTURE_BARME = {
  id: 'fixture',
  gender: 'male',
  active: true,
  version: 1,
  rows: [
    { forearm: 10, navette: 1, hold: 10, abs: 10, assigned: 4 },
    { forearm: 20, navette: 2, hold: 20, abs: 20, assigned: 8 },
    { forearm: 30, navette: 3, hold: 30, abs: 30, assigned: 12 },
    { forearm: 40, navette: 4, hold: 40, abs: 40, assigned: null }
  ]
}

test('BARÈME: exact match returns the assigned score', () => {
  const result = scoreFromBarme(20, 'forearm', FIXTURE_BARME)
  assert.equal(result.score, 8)
  assert.equal(result.match, 'exact')
  assert.equal(result.warning, null)
})

test('BARÈME: nearest higher threshold is used, not interpolation', () => {
  const result = scoreFromBarme(25, 'hold', FIXTURE_BARME)
  assert.equal(result.score, 12)
  assert.equal(result.match, 'nearest_higher')
  assert.equal(result.threshold, 30)
})

test('BARÈME: values below the minimum use the first row as nearest higher', () => {
  const result = scoreFromBarme(0, 'abs', FIXTURE_BARME)
  assert.equal(result.score, 4)
  assert.equal(result.match, 'nearest_higher')
})

test('BARÈME: values above the maximum are never assigned an invented score', () => {
  const result = scoreFromBarme(999, 'navette', FIXTURE_BARME)
  assert.equal(result.score, null)
  assert.equal(result.warning, 'above_max')
  assert.equal(result.match, 'out_of_range')
  assert.equal(result.threshold, 4)
})

test('BARÈME: blank assigned cells never become zero', () => {
  const result = scoreFromBarme(40, 'forearm', FIXTURE_BARME)
  assert.equal(result.score, null)
  assert.notEqual(result.score, 0)
  assert.equal(result.warning, 'blank_score')
})

test('BARÈME: missing table yields no invented score', () => {
  const result = scoreFromBarme(20, 'forearm', null)
  assert.equal(result.score, null)
  assert.equal(result.warning, 'no_barme')
})

test('Strength average divides by completed tests only', () => {
  const result = strengthAverage({ hold: 10, forearm: 20, abs: null, navette: 99 })
  assert.equal(result.count, 2)
  assert.equal(result.sum, 30)
  assert.equal(result.average, 15)
  assert.deepEqual(result.completed.sort(), ['forearm', 'hold'])
  assert.deepEqual(result.missing, ['abs'])
})

test('Strength average is null when no strength test is completed', () => {
  const result = strengthAverage({ hold: null, forearm: null, abs: null })
  assert.equal(result.average, null)
  assert.equal(result.count, 0)
})

test('General average requires both components', () => {
  assert.equal(generalAverage(12, 8), 10)
  assert.equal(generalAverage(12, null), null)
  assert.equal(generalAverage(null, 8), null)
  assert.equal(generalAverage(null, null), null)
})

test('performanceFromResults excludes navette from strength and marks incomplete', () => {
  const results = [
    { testKey: 'hold', score: 10, date: '2026-01-01' },
    { testKey: 'forearm', score: 20, date: '2026-01-01' },
    { testKey: 'navette', score: 6, date: '2026-01-01' }
  ]
  const perf = performanceFromResults(results)
  assert.equal(perf.strengthCount, 2)
  assert.equal(perf.strengthAverage, 15)
  assert.equal(perf.navetteAverage, 6)
  assert.equal(perf.generalAverage, 10.5)
  assert.equal(perf.complete, true)
})

test('performanceFromResults leaves general average null when a component is missing', () => {
  const perf = performanceFromResults([{ testKey: 'hold', score: 10, date: '2026-01-01' }])
  assert.equal(perf.strengthAverage, 10)
  assert.equal(perf.navetteAverage, null)
  assert.equal(perf.generalAverage, null)
  assert.equal(perf.complete, false)
})

test('performanceFromResults honours the excluded flag', () => {
  const perf = performanceFromResults([
    { testKey: 'hold', score: 10, date: '2026-01-01' },
    { testKey: 'hold', score: 20, date: '2026-01-02', excluded: true }
  ])
  assert.equal(perf.scores.hold, 10)
})

test('performanceFromResults picks the latest result per test', () => {
  const perf = performanceFromResults([
    { testKey: 'hold', score: 10, date: '2026-01-01', recordedAt: '2026-01-01T10:00:00Z' },
    { testKey: 'hold', score: 14, date: '2026-02-01', recordedAt: '2026-02-01T10:00:00Z' }
  ])
  assert.equal(perf.scores.hold, 14)
})

test('Hooper total is the sum of four indicators', () => {
  const result = hooperTotal({ sleep: 1, fatigue: 2, pain: 3, stress: 4 })
  assert.equal(result.total, 10)
  assert.equal(result.classification, 'good')
})

test('Hooper rejects out-of-range indicators', () => {
  assert.equal(hooperTotal({ sleep: 0, fatigue: 2, pain: 3, stress: 4 }).total, null)
  assert.equal(hooperTotal({ sleep: 8, fatigue: 2, pain: 3, stress: 4 }).total, null)
  assert.equal(hooperTotal({ sleep: 1.5, fatigue: 2, pain: 3, stress: 4 }).total, null)
})

test('Hooper classification matches the owner ranges exactly', () => {
  assert.equal(hooperClassification(4), 'excellent')
  assert.equal(hooperClassification(7), 'excellent')
  assert.equal(hooperClassification(8), 'good')
  assert.equal(hooperClassification(15), 'good')
  assert.equal(hooperClassification(16), 'moderate')
  assert.equal(hooperClassification(19), 'moderate')
  assert.equal(hooperClassification(20), 'poor')
  assert.equal(hooperClassification(23), 'poor')
  assert.equal(hooperClassification(24), 'very_poor')
  assert.equal(hooperClassification(28), 'very_poor')
  assert.equal(hooperClassification(3), null)
  assert.equal(hooperClassification(29), null)
})

test('BMI is kg / m^2 and returns null for invalid input', () => {
  assert.equal(computeBmi(50, 160), 19.53)
  assert.equal(computeBmi(0, 160), null)
  assert.equal(computeBmi(50, 0), null)
  assert.equal(computeBmi('x', 160), null)
})

test('Navette metrics derive speed, distance and time from level', () => {
  const metrics = navetteMetrics(3, 10)
  assert.equal(metrics.speedKmh, 9.5)
  assert.equal(metrics.speedMs, 2.639)
  assert.equal(metrics.distanceM, 200)
  assert.equal(metrics.timeSec, 75.8)
})

test('Navette metrics reject invalid levels', () => {
  assert.equal(navetteMetrics(0, 10).level, null)
  assert.equal(navetteMetrics(null, 10).level, null)
})

test('Rehabilitation marker triggers after 5 absences and clears after two actual sessions', () => {
  const records = [
    { date: '2026-01-01', status: 'absent' },
    { date: '2026-01-02', status: 'absent' },
    { date: '2026-01-03', status: 'absent' },
    { date: '2026-01-04', status: 'absent' },
    { date: '2026-01-05', status: 'absent' },
    { date: '2026-01-06', status: 'present' },
    { date: '2026-01-07', status: 'present' },
    { date: '2026-01-08', status: 'present' }
  ]
  const state = rehabilitationState(records)
  assert.equal(state.triggeredAt, '2026-01-06')
  assert.equal(state.markerSessionsLeft, 0, 'marker clears after the two sessions following the return')
  assert.equal(state.consecutiveAbsences, 0)
})

test('Rehabilitation marker counts actual sessions, not calendar days', () => {
  const state = rehabilitationState([
    { date: '2026-01-01', status: 'absent' },
    { date: '2026-01-02', status: 'absent' },
    { date: '2026-01-03', status: 'absent' },
    { date: '2026-01-04', status: 'absent' },
    { date: '2026-01-05', status: 'absent' },
    { date: '2026-01-06', status: 'present' }, // trigger: 2 sessions left
    { date: '2026-01-10', status: 'absent' },  // calendar gap, not a session
    { date: '2026-01-11', status: 'present' }, // 1 session left
    { date: '2026-01-20', status: 'absent' },
    { date: '2026-01-21', status: 'present' }  // marker cleared
  ])
  assert.equal(state.triggeredAt, '2026-01-06')
  assert.equal(state.markerSessionsLeft, 0)
  assert.equal(state.consecutiveAbsences, 0)
})

test('Rehabilitation marker does not trigger below 5 consecutive absences', () => {
  const state = rehabilitationState([
    { date: '2026-01-01', status: 'absent' },
    { date: '2026-01-02', status: 'absent' },
    { date: '2026-01-03', status: 'present' }
  ])
  assert.equal(state.markerSessionsLeft, 0)
  assert.equal(state.triggeredAt, null)
})

test('Group performance averages only real values', () => {
  const group = groupPerformance([
    { strengthAverage: 10, navetteAverage: 8, generalAverage: 9 },
    { strengthAverage: 20, navetteAverage: null, generalAverage: null },
    { strengthAverage: null, navetteAverage: null, generalAverage: null }
  ])
  assert.equal(group.count, 3)
  assert.equal(group.strengthAverage, 15)
  assert.equal(group.navetteAverage, 8)
  assert.equal(group.generalAverage, 9)
})
