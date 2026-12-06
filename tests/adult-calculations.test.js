import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ageFromBirthDate,
  bmiClassification,
  computeBmi,
  groupPerformance,
  hooperIndicatorDescriptor,
  performanceFromResults
} from '../src/lib/calc.js'

test('age is in whole years and respects the birthday boundary', () => {
  const today = new Date('2026-11-22T12:00:00Z')
  assert.equal(ageFromBirthDate('2008-11-22', today), 18)
  assert.equal(ageFromBirthDate('2008-11-23', today), 17)
  assert.equal(ageFromBirthDate('2008-05-10', today), 18)
  assert.equal(ageFromBirthDate('2026-11-23', today), null, 'a future birth date is unusable')
  assert.equal(ageFromBirthDate('', today), null)
  assert.equal(ageFromBirthDate('not-a-date', today), null)
})

test('BMI classification is adult-only and uses the approved cut-offs', () => {
  const adult = 30
  assert.equal(computeBmi(50, 160), 19.53)
  assert.equal(bmiClassification(computeBmi(50, 160), adult), 'normal')
  assert.equal(bmiClassification(18.49, 40), 'underweight')
  assert.equal(bmiClassification(18.5, 40), 'normal')
  assert.equal(bmiClassification(24.99, 40), 'normal')
  assert.equal(bmiClassification(25, 40), 'overweight')
  assert.equal(bmiClassification(29.99, 40), 'overweight')
  assert.equal(bmiClassification(30, 40), 'obesity_i')
  assert.equal(bmiClassification(34.99, 40), 'obesity_i')
  assert.equal(bmiClassification(35, 40), 'obesity_ii')
  assert.equal(bmiClassification(39.99, 40), 'obesity_ii')
  assert.equal(bmiClassification(40, 40), 'obesity_iii')
  assert.equal(bmiClassification(0, 40), null)
  assert.equal(bmiClassification(null, 40), null)
})

test('minors keep their numeric BMI but never receive an adult category', () => {
  const bmi = computeBmi(60, 170)
  assert.equal(bmi, 20.76)
  assert.equal(bmiClassification(bmi, 17), null)
  assert.equal(bmiClassification(bmi, 18), 'normal')
  assert.equal(bmiClassification(bmi, '2009-11-23', new Date('2026-11-22T12:00:00Z')), null)
  assert.equal(bmiClassification(bmi, '2008-11-22', new Date('2026-11-22T12:00:00Z')), 'normal')
  assert.equal(bmiClassification(bmi, null), null)
})

test('Hooper indicator descriptors follow the exact approved ranges', () => {
  for (const indicator of ['sleep', 'fatigue', 'pain', 'stress']) {
    assert.equal(hooperIndicatorDescriptor(indicator, 1), 'low')
    assert.equal(hooperIndicatorDescriptor(indicator, 2), 'low')
    assert.equal(hooperIndicatorDescriptor(indicator, 3), 'moderate')
    assert.equal(hooperIndicatorDescriptor(indicator, 4), 'moderate')
    assert.equal(hooperIndicatorDescriptor(indicator, 5), 'high')
    assert.equal(hooperIndicatorDescriptor(indicator, 6), 'high')
    assert.equal(hooperIndicatorDescriptor(indicator, 7), indicator === 'pain' ? 'very_severe' : 'severe')
    assert.equal(hooperIndicatorDescriptor(indicator, 0), null)
    assert.equal(hooperIndicatorDescriptor(indicator, 8), null)
    assert.equal(hooperIndicatorDescriptor(indicator, 1.5), null)
  }
  assert.equal(hooperIndicatorDescriptor('pain', 7), 'very_severe', 'pain level 7 is explicitly very severe')
})

test('pending and exempt results are status-only entries and never enter averages', () => {
  const perf = performanceFromResults([
    { testKey: 'hold', score: 10, date: '2026-01-01', status: 'performed' },
    { testKey: 'hold', score: 0, date: '2026-02-01', status: 'pending' },
    { testKey: 'forearm', score: 20, date: '2026-02-01', status: 'exempt' },
    { testKey: 'navette', score: 8, date: '2026-02-01', status: 'exempt' }
  ])
  assert.equal(perf.scores.hold, 10, 'a later pending entry does not overwrite a performed result')
  assert.equal(perf.scores.forearm, null, 'an exempt entry has no numeric score')
  assert.equal(perf.scores.navette, null)
  assert.equal(perf.strengthAverage, 10)
  assert.equal(perf.strengthCount, 1)
  assert.equal(perf.navetteAverage, null)
  assert.equal(perf.generalAverage, null)
  assert.equal(perf.complete, false)

  const allPending = performanceFromResults([
    { testKey: 'hold', score: 12, date: '2026-01-01', status: 'pending' },
    { testKey: 'navette', score: 7, date: '2026-01-01', status: 'pending' }
  ])
  assert.equal(allPending.strengthCount, 0)
  assert.equal(allPending.navetteAverage, null)
  assert.equal(allPending.generalAverage, null)
})

test('group general averages count only complete rows and expose each denominator', () => {
  const group = groupPerformance([
    { strengthAverage: 10, navetteAverage: 8, generalAverage: 9, complete: true },
    { strengthAverage: 20, navetteAverage: null, generalAverage: null, complete: false },
    { strengthAverage: 10, navetteAverage: 10, generalAverage: 10, complete: false }
  ])
  assert.equal(group.count, 3)
  assert.equal(group.completeCount, 1)
  assert.equal(group.incompleteCount, 2)
  assert.equal(group.denominator, 1)
  assert.equal(group.generalDenominator, 1)
  assert.equal(group.generalAverage, 9)
  assert.equal(group.strengthCount, 3, 'strength is averaged over rows with a real strength value')
  assert.equal(group.strengthDenominator, 3)
  assert.equal(group.navetteCount, 2)
  assert.equal(group.navetteDenominator, 2)
})
