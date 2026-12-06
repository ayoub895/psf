// Read-only analysis and annual-comparison engine.
//
// Every value is derived from stored results. Missing, pending, exempt and
// excluded results are never converted to zero and never enter a denominator.
// Raw values are only averaged together when they share the same unit; scores
// out of 20 remain comparable because they come from the same test scale.

import {
  ALL_TEST_KEYS,
  STRENGTH_KEYS,
  TEST_KEYS,
  ageFromBirthDate,
  averageOfNumbers,
  bmiClassification,
  groupPerformance,
  navetteMetrics,
  parseNumber,
  performanceFromResults,
  round,
  sur20Direction,
  sur20Unit
} from './calc.js'

export const ANALYSIS_MISSING_REASONS = Object.freeze([
  'no_result', 'pending', 'exempt', 'excluded', 'score_missing'
])

export function isEligibleResult(result) {
  if (!result) return false
  const status = result.status || (result.excluded ? 'exempt' : 'performed')
  return status === 'performed' && !result.excluded
}

export function quarterGridPosition(value) {
  const number = parseNumber(value)
  if (number === null) return null
  const scaled = number * 4
  const nearest = Math.round(scaled)
  if (Math.abs(scaled - nearest) < 1e-9) return nearest / 4
  return null
}

/**
 * Convert one stored result to the display metrics allowed by its own test.
 * The raw value is never replaced.
 */
export function resultMetrics(result, definition = null) {
  if (!result) return null
  const testKey = result.testKey
  const raw = parseNumber(result.raw)
  const unit = result.unit || sur20Unit(testKey, result.barmeGender || 'male')
  const direction = result.comparison || sur20Direction(testKey, result.barmeGender || 'male')
  const conversion = { kind: 'none', unit }

  if (testKey === TEST_KEYS.NAVETTE && raw !== null) {
    const metrics = navetteMetrics(raw, result.navette?.shuttles ?? null)
    conversion.kind = 'navette'
    conversion.speedKmh = metrics.speedKmh
    conversion.speedMs = metrics.speedMs
    conversion.distanceM = metrics.distanceM
    conversion.timeSec = metrics.timeSec
    conversion.protocol = definition?.protocol || definition?.protocolSource || null
    conversion.protocolDocumented = Boolean(conversion.protocol)
    conversion.warning = metrics.warning
  } else if (unit === 'reps60' && raw !== null) {
    const seconds = parseNumber(definition?.seconds) || 60
    conversion.kind = 'repetitions'
    conversion.seconds = seconds
    conversion.repetitionsPerSecond = round(raw / seconds, 4)
  } else if (unit === 'seconds') {
    conversion.kind = 'time'
    conversion.timeSec = raw
  }

  return {
    testKey,
    raw,
    score: result.score === null || result.score === undefined ? null : Number(result.score),
    unit,
    direction,
    conversion,
    quarterValue: quarterGridPosition(result.score)
  }
}

function median(values) {
  const nums = (values || []).filter(value => Number.isFinite(value)).sort((a, b) => a - b)
  if (nums.length === 0) return null
  const middle = Math.floor(nums.length / 2)
  return nums.length % 2 ? nums[middle] : round((nums[middle - 1] + nums[middle]) / 2, 4)
}

function distributionOf(scores) {
  const buckets = [
    { key: '0-4', min: 0, max: 4, count: 0 },
    { key: '5-8', min: 5, max: 8, count: 0 },
    { key: '9-12', min: 9, max: 12, count: 0 },
    { key: '13-16', min: 13, max: 16, count: 0 },
    { key: '17-20', min: 17, max: 20, count: 0 }
  ]
  for (const score of scores) {
    const bucket = buckets.find(item => score >= item.min && score <= item.max)
    if (bucket) bucket.count += 1
  }
  return buckets
}

function summarizeRows(rows) {
  const performed = rows.filter(row => row.metrics && row.metrics.score !== null)
  const scores = performed.map(row => row.metrics.score)
  const units = new Set(performed.map(row => row.metrics.unit))
  const raws = performed.map(row => row.metrics.raw).filter(value => value !== null)
  const speedsKmh = performed.map(row => row.metrics.conversion?.speedKmh).filter(value => value !== null && value !== undefined)
  const speedsMs = performed.map(row => row.metrics.conversion?.speedMs).filter(value => value !== null && value !== undefined)
  const repsPerSecond = performed
    .map(row => row.metrics.conversion?.repetitionsPerSecond)
    .filter(value => value !== null && value !== undefined)
  const nonQuarter = performed.filter(row => row.metrics.quarterValue === null).length

  return {
    participants: rows.length,
    withResult: performed.length,
    missing: rows.length - performed.length,
    averageScore: averageOfNumbers(scores),
    minScore: scores.length ? Math.min(...scores) : null,
    maxScore: scores.length ? Math.max(...scores) : null,
    medianScore: median(scores),
    distribution: distributionOf(scores),
    rawUnit: units.size === 1 ? [...units][0] : null,
    mixedUnits: units.size > 1,
    averageRaw: units.size === 1 && raws.length ? averageOfNumbers(raws) : null,
    averageSpeedKmh: speedsKmh.length ? averageOfNumbers(speedsKmh) : null,
    averageSpeedMs: speedsMs.length ? averageOfNumbers(speedsMs) : null,
    averageRepsPerSecond: repsPerSecond.length ? averageOfNumbers(repsPerSecond) : null,
    nonQuarterScores: nonQuarter
  }
}

function missingReasonFor(result) {
  if (!result) return 'no_result'
  if (result.excluded) return 'excluded'
  const status = result.status || 'performed'
  if (status === 'pending') return 'pending'
  if (status === 'exempt') return 'exempt'
  if (result.score === null || result.score === undefined) return 'score_missing'
  return 'no_result'
}

function latestResult(results, studentId, testKey) {
  const rows = results
    .filter(result => result.studentId === studentId && result.testKey === testKey)
    .sort((a, b) => `${b.date || ''}|${b.recordedAt || ''}`.localeCompare(`${a.date || ''}|${a.recordedAt || ''}`))
  return rows[0] || null
}

/**
 * Build one test's analysis for an institution / section / year.
 */
export function buildTestAnalysis(db, institutionId, options = {}) {
  const testKey = options.testKey || TEST_KEYS.HOLD
  const trainingYearId = options.trainingYearId || null
  const sectionId = options.sectionId || null
  const definition = (db.tests || []).find(test => test.institutionId === institutionId && test.key === testKey) || null
  const cancelled = trainingYearId
    ? (db.cancelledTests || []).some(item => item.institutionId === institutionId && item.trainingYearId === trainingYearId && item.testKey === testKey)
    : false

  const students = (options.students || db.students || []).filter(student =>
    student.institutionId === institutionId &&
    student.status !== 'archived' &&
    (!sectionId || student.sectionId === sectionId) &&
    (!trainingYearId || student.trainingYearId === trainingYearId)
  )

  const results = (db.results || []).filter(result =>
    result.institutionId === institutionId &&
    result.testKey === testKey &&
    (!trainingYearId || result.trainingYearId === trainingYearId) &&
    (!sectionId || students.some(student => student.id === result.studentId))
  )

  const rows = students.map(student => {
    const result = latestResult(results, student.id, testKey)
    const eligible = isEligibleResult(result)
    const metrics = eligible ? resultMetrics(result, definition) : null
    return {
      student,
      result: result || null,
      metrics,
      eligible,
      missingReason: metrics ? null : missingReasonFor(result),
      sectionId: student.sectionId
    }
  })

  const summary = summarizeRows(rows)
  const sections = (db.sections || [])
    .filter(section => section.institutionId === institutionId && (!sectionId || section.id === sectionId))
    .map(section => {
      const sectionRows = rows.filter(row => row.sectionId === section.id)
      return { section, summary: summarizeRows(sectionRows) }
    })
    .filter(entry => entry.summary.participants > 0)

  const missingBreakdown = Object.entries(
    rows.reduce((acc, row) => {
      if (!row.missingReason) return acc
      acc[row.missingReason] = (acc[row.missingReason] || 0) + 1
      return acc
    }, {})
  ).map(([reason, count]) => ({ reason, count }))

  return {
    testKey,
    trainingYearId,
    sectionId,
    cancelled,
    definition,
    direction: sur20Direction(testKey, 'male'),
    directionByGender: {
      male: sur20Direction(testKey, 'male'),
      female: sur20Direction(testKey, 'female')
    },
    unitByGender: definition?.unitByGender || null,
    protocolDocumented: Boolean(definition?.protocol || definition?.protocolSource),
    protocolSource: definition?.protocolSource || definition?.protocol || null,
    rows,
    summary,
    sections,
    missingBreakdown
  }
}

function defaultPeriods(db, institutionId, trainingYearId) {
  const year = (db.trainingYears || []).find(item => item.id === trainingYearId && item.institutionId === institutionId)
  if (!year || !year.startDate || !year.endDate) return { periodA: null, periodB: null }
  const start = new Date(`${year.startDate}T00:00:00Z`)
  const end = new Date(`${year.endDate}T00:00:00Z`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return { periodA: null, periodB: null }
  const middle = new Date((start.getTime() + end.getTime()) / 2)
  const middleIso = middle.toISOString().slice(0, 10)
  const nextDay = new Date(middle.getTime() + 86400000).toISOString().slice(0, 10)
  return {
    periodA: { from: year.startDate, to: middleIso },
    periodB: { from: nextDay, to: year.endDate }
  }
}

function inPeriod(result, period) {
  if (!period || !period.from || !period.to) return false
  return String(result.date || '') >= period.from && String(result.date || '') <= period.to
}

function latestPerStudent(results, studentIds) {
  const map = new Map()
  for (const result of results) {
    if (!studentIds.has(result.studentId)) continue
    if (!isEligibleResult(result)) continue
    const current = map.get(result.studentId)
    const stamp = `${result.date || ''}|${result.recordedAt || ''}`
    const currentStamp = current ? `${current.date || ''}|${current.recordedAt || ''}` : ''
    if (!current || stamp >= currentStamp) map.set(result.studentId, result)
  }
  return map
}

function summarizePeriod(results, studentIds) {
  const latest = latestPerStudent(results, studentIds)
  const entries = [...latest.values()]
  const scores = entries.map(result => Number(result.score)).filter(Number.isFinite)
  const units = new Set(entries.map(result => result.unit || sur20Unit(result.testKey, result.barmeGender || 'male')))
  const raws = entries.map(result => parseNumber(result.raw)).filter(value => value !== null)
  return {
    latest,
    count: entries.length,
    meanScore: averageOfNumbers(scores),
    meanRaw: units.size === 1 && raws.length ? averageOfNumbers(raws) : null,
    rawUnit: units.size === 1 ? [...units][0] : null,
    mixedUnits: units.size > 1
  }
}

function compareOneTest(testKey, entityStudents, results, periodA, periodB) {
  const ids = new Set(entityStudents.map(student => student.id))
  const a = summarizePeriod(results.filter(result => inPeriod(result, periodA)), ids)
  const b = summarizePeriod(results.filter(result => inPeriod(result, periodB)), ids)
  const pairedIds = [...a.latest.keys()].filter(id => b.latest.has(id))
  const pairedA = pairedIds.map(id => Number(a.latest.get(id).score)).filter(Number.isFinite)
  const pairedB = pairedIds.map(id => Number(b.latest.get(id).score)).filter(Number.isFinite)
  const pairedDelta = pairedA.length && pairedA.length === pairedB.length
    ? round(averageOfNumbers(pairedB) - averageOfNumbers(pairedA), 4)
    : null
  const unitA = a.rawUnit
  const unitB = b.rawUnit
  const rawComparable = Boolean(unitA && unitB && unitA === unitB && a.meanRaw !== null && b.meanRaw !== null)
  return {
    testKey,
    countA: a.count,
    countB: b.count,
    missingA: entityStudents.length - a.count,
    missingB: entityStudents.length - b.count,
    meanScoreA: a.meanScore,
    meanScoreB: b.meanScore,
    deltaScore: a.meanScore !== null && b.meanScore !== null ? round(b.meanScore - a.meanScore, 4) : null,
    pairedCount: pairedIds.length,
    pairedMeanA: pairedA.length ? averageOfNumbers(pairedA) : null,
    pairedMeanB: pairedB.length ? averageOfNumbers(pairedB) : null,
    pairedDelta,
    unitA,
    unitB,
    mixedUnits: a.mixedUnits || b.mixedUnits,
    rawComparable,
    meanRawA: rawComparable ? a.meanRaw : null,
    meanRawB: rawComparable ? b.meanRaw : null,
    deltaRaw: rawComparable ? round(b.meanRaw - a.meanRaw, 4) : null,
    direction: 'higher'
  }
}

/**
 * Compare two periods for the institution, its sections, or an explicit group
 * of students. Every comparison exposes its own participant counts and the
 * paired count so a change in sample size cannot masquerade as progress.
 */
export function buildAnnualComparison(db, institutionId, options = {}) {
  const level = ['institution', 'sections', 'group'].includes(options.level) ? options.level : 'institution'
  const trainingYearId = options.trainingYearId || null
  const sectionId = options.sectionId || null
  const testKeys = (options.testKeys && options.testKeys.length ? options.testKeys : ALL_TEST_KEYS)
    .filter(key => ALL_TEST_KEYS.includes(key))
  const defaults = defaultPeriods(db, institutionId, trainingYearId)
  const periodA = options.periodA || defaults.periodA
  const periodB = options.periodB || defaults.periodB
  if (!periodA || !periodB || !periodA.from || !periodA.to || !periodB.from || !periodB.to) {
    return { ok: false, error: 'invalid_period' }
  }
  if (periodA.from > periodA.to || periodB.from > periodB.to) {
    return { ok: false, error: 'invalid_period' }
  }

  const students = (options.students || db.students || []).filter(student =>
    student.institutionId === institutionId &&
    student.status !== 'archived' &&
    (!trainingYearId || student.trainingYearId === trainingYearId) &&
    (!sectionId || student.sectionId === sectionId)
  )
  const selectedIds = new Set((options.studentIds || []).filter(Boolean))
  const groupStudents = level === 'group' && selectedIds.size
    ? students.filter(student => selectedIds.has(student.id))
    : students
  if (level === 'group' && groupStudents.length === 0) {
    return { ok: false, error: 'empty_group' }
  }

  const entities = level === 'sections'
    ? (db.sections || [])
      .filter(section => section.institutionId === institutionId)
      .map(section => ({
        id: section.id,
        label: section.nameAr || section.nameFr || section.nameEn || section.id,
        section,
        students: groupStudents.filter(student => student.sectionId === section.id)
      }))
      .filter(entity => entity.students.length > 0)
    : [{
      id: level === 'group' ? 'group' : 'institution',
      label: level === 'group' ? 'group' : 'institution',
      section: null,
      students: groupStudents
    }]

  const results = (db.results || []).filter(result =>
    result.institutionId === institutionId &&
    (!trainingYearId || result.trainingYearId === trainingYearId)
  )

  const compared = entities.map(entity => {
    const ids = new Set(entity.students.map(student => student.id))
    const tests = testKeys.map(testKey => compareOneTest(testKey, entity.students, results, periodA, periodB))
    // Restrict the overall comparison to the requested periods.
    const periodResultsA = results.filter(result => ids.has(result.studentId) && inPeriod(result, periodA))
    const periodResultsB = results.filter(result => ids.has(result.studentId) && inPeriod(result, periodB))
    const perfA = performanceFromResults(periodResultsA, { trainingYearId: trainingYearId || undefined })
    const perfB = performanceFromResults(periodResultsB, { trainingYearId: trainingYearId || undefined })
    return {
      entity,
      studentsCount: entity.students.length,
      tests,
      overall: {
        generalAverageA: perfA.generalAverage,
        generalAverageB: perfB.generalAverage,
        strengthAverageA: perfA.strengthAverage,
        strengthAverageB: perfB.strengthAverage,
        navetteAverageA: perfA.navetteAverage,
        navetteAverageB: perfB.navetteAverage,
        completeA: perfA.complete,
        completeB: perfB.complete
      }
    }
  })

  const pairedOverall = new Set()
  for (const entity of entities) {
    for (const testKey of testKeys) {
      const ids = new Set(entity.students.map(student => student.id))
      const a = latestPerStudent(results.filter(result => inPeriod(result, periodA) && result.testKey === testKey), ids)
      const b = latestPerStudent(results.filter(result => inPeriod(result, periodB) && result.testKey === testKey), ids)
      for (const id of a.keys()) if (b.has(id)) pairedOverall.add(id)
    }
  }

  return {
    ok: true,
    level,
    trainingYearId,
    sectionId,
    testKeys,
    periodA,
    periodB,
    studentsCount: groupStudents.length,
    pairedStudents: pairedOverall.size,
    entities: compared
  }
}

export function comparisonEntityLabel(level, lang) {
  if (level === 'sections') return lang === 'ar' ? 'الأقسام' : lang === 'fr' ? 'Classes' : 'Classes'
  if (level === 'group') return lang === 'ar' ? 'المجموعة' : lang === 'fr' ? 'Groupe' : 'Group'
  return lang === 'ar' ? 'المؤسسة' : lang === 'fr' ? 'Établissement' : 'Institution'
}

function matchesYear(record, trainingYearId, unknownYear = 'exclude') {
  if (!trainingYearId) return true
  if (!record?.trainingYearId) return unknownYear === 'include'
  return record.trainingYearId === trainingYearId
}

function latestValidBmiMeasurement(measurements) {
  const sorted = [...(measurements || [])].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id || '').localeCompare(String(a.id || '')))
  return sorted.find(m => parseNumber(m?.bmi) > 0) || null
}

function adultBmiStats(values) {
  const nums = values.filter(v => Number.isFinite(v))
  if (!nums.length) return { count: 0, avg: null, min: null, max: null }
  const sum = nums.reduce((a, b) => a + b, 0)
  return {
    count: nums.length,
    avg: round(sum / nums.length, 2),
    min: round(Math.min(...nums), 2),
    max: round(Math.max(...nums), 2)
  }
}

/**
 * Collective BMI stats for section/institution.
 * Rule: latest valid BMI measurement per student within the selected period/year.
 * Adults are age >= 18 at measurement date; minors/unknown age never get adult classification.
 * Institution adult average is weighted by valid adult observations (not average of section averages).
 */
export function computeCollectiveBmiStats(db, institutionId, options = {}) {
  const trainingYearId = options.trainingYearId || null
  const unknownYear = options.unknownYear || 'exclude'
  const sectionFilter = options.sectionId || null
  const students = (db.students || []).filter(s => s.institutionId === institutionId && s.status !== 'archived' && (!sectionFilter || s.sectionId === sectionFilter))
  const sections = (db.sections || []).filter(s => s.institutionId === institutionId && (!sectionFilter || s.id === sectionFilter))
  const sectionMap = new Map(sections.map(s => [s.id, s]))

  const rows = students.map(student => {
    const measurements = (db.measurements || []).filter(m => m.studentId === student.id && m.institutionId === institutionId && matchesYear(m, trainingYearId, unknownYear))
    const latest = latestValidBmiMeasurement(measurements)
    const age = latest ? ageFromBirthDate(student.birthDate, latest.date) : ageFromBirthDate(student.birthDate)
    const bmi = latest ? parseNumber(latest.bmi) : null
    const isAdult = age !== null && age >= 18
    const isMinor = age !== null && age < 18
    const adultCategory = isAdult ? bmiClassification(bmi, age) : null
    return { student, sectionId: student.sectionId, latest, bmi, age, isAdult, isMinor, adultCategory }
  })

  function buildGroup(groupRows, section = null) {
    const totalStudents = groupRows.length
    const valid = groupRows.filter(r => r.bmi !== null && r.bmi > 0)
    const missing = totalStudents - valid.length
    const adults = valid.filter(r => r.isAdult)
    const minors = valid.filter(r => r.isMinor)
    const unknownAge = valid.filter(r => !r.isAdult && !r.isMinor)
    const adultStats = adultBmiStats(adults.map(r => r.bmi))
    const minorStats = adultBmiStats(minors.map(r => r.bmi))
    const distribution = { underweight: 0, normal: 0, overweight: 0, obesity_i: 0, obesity_ii: 0, obesity_iii: 0 }
    for (const r of adults) if (r.adultCategory && distribution[r.adultCategory] !== undefined) distribution[r.adultCategory] += 1
    return {
      sectionId: section?.id || null,
      section,
      totalStudents,
      validCount: valid.length,
      missingCount: missing,
      adultCount: adults.length,
      minorCount: minors.length,
      unknownAgeCount: unknownAge.length,
      adultAvg: adultStats.avg,
      adultMin: adultStats.min,
      adultMax: adultStats.max,
      minorAvgDescriptive: minorStats.avg,
      minorMinDescriptive: minorStats.min,
      minorMaxDescriptive: minorStats.max,
      adultDistribution: distribution,
      rows: groupRows
    }
  }

  const bySection = sections.map(section => buildGroup(rows.filter(r => r.sectionId === section.id), section))
  const institution = buildGroup(rows, null)
  // Institution average must be weighted by valid adult observations (already is, since we aggregate all rows).
  institution.sectionCount = sections.length
  return { institution, sections: bySection, rows, referenceRule: 'latest_valid_in_period' }
}

/**
 * Compare last vs previous eligible performed result for a test.
 * Uses existing direction logic; no missing=0, no retroactive recalculation.
 */
export function compareTestResults(resultsForTest, testKey) {
  const eligible = [...(resultsForTest || [])]
    .filter(r => r && r.testKey === testKey && r.status === 'performed' && !r.excluded)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id || '').localeCompare(String(a.id || '')))
  if (eligible.length === 0) return { status: 'no_data' }
  const latest = eligible[0]
  const previous = eligible[1] || null
  const latestValue = parseNumber(latest.raw)
  const previousValue = previous ? parseNumber(previous.raw) : null
  if (latestValue === null) return { status: 'no_data' }
  if (!previous || previousValue === null) {
    return { status: 'first', latest, previous: null, latestValue, previousValue: null }
  }
  const direction = sur20Direction(testKey, latest.barmeGender || previous.barmeGender || 'male')
  const diff = round(latestValue - previousValue, 4)
  const percent = previousValue === 0 ? null : round(((latestValue - previousValue) / previousValue) * 100, 2)
  let evolution = 'stable'
  if (diff !== 0) {
    const improved = direction === 'higher' ? diff > 0 : diff < 0
    evolution = improved ? 'improved' : 'regressed'
  }
  return {
    status: 'ok',
    latest,
    previous,
    latestValue,
    previousValue,
    diff,
    percent,
    direction,
    evolution,
    unit: latest.unit || previous.unit || sur20Unit(testKey, latest.barmeGender || 'male')
  }
}

export { summarizeRows, distributionOf, latestPerStudent }
