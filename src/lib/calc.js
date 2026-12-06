// Pure calculation engine for PERFORMANCE SPORTIVE.
// No DOM, no storage, no React. Safe to unit-test in Node.
//
// Owner rules encoded here:
//  - Three strength tests: العمود القار (hold), تقوية عضلات الساعدين (forearm),
//    تقوية عضلات البطن (abs). Each is a 60-second repetition test.
//  - Navette 20m is separate.
//  - BARÈME SUR 20 is gender-specific and administrator-defined: 21 marks
//    (0/20-20/20) per active test, with test-specific units and direction.
//  - Every new result binds to the exact active version, gender and system.
//  - Blank/incomplete or contradictory tables never produce an invented mark.
//  - Legacy row-based BARÈME helpers remain only for pre-SUR20 history.
//  - Strength average = sum(scores of completed strength tests) / count(completed).
//  - Navette average = navette assigned score.
//  - General average = (strength average + navette average) / 2, only when both exist.
//  - Hooper total = sleep + fatigue + pain + stress (each 1..7).
//  - BMI = kg / m^2. No BMI categories are invented.

export const TEST_KEYS = Object.freeze({
  HOLD: 'hold',
  FOREARM: 'forearm',
  ABS: 'abs',
  NAVETTE: 'navette'
})

export const STRENGTH_KEYS = Object.freeze(['hold', 'forearm', 'abs'])
export const ALL_TEST_KEYS = Object.freeze(['hold', 'forearm', 'abs', 'navette'])

// Maps a BARÈME column name to a test key. Both Arabic source headers and
// internal keys are accepted so an owner-imported table can be parsed safely.
export const BARME_COLUMNS = Object.freeze({
  forearm: ['forearm', 'pump', 'pompes', 'pump / pompes', 'تمرين الضغط', 'بومبي', 'قوة عضلات الساعدين', 'الساعدين', 'avant-bras', 'forearm strength'],
  navette: ['navette', 'عدو 20 متر', 'عدو 20 متر ذهابا وايابا', 'عدو 20 متر ذهاباً وإياباً', '20m', '20 m'],
  hold: ['hold', 'العمود القار', 'العمود', 'barre fixe', 'static hold'],
  abs: ['abs', 'قوة عضلات البطن', 'البطن', 'abdominaux', 'abdominal strength'],
  assigned: ['assigned', 'العدد المسند', 'عدد مسند', 'score', 'note', 'النقطة']
})

// ---------------------------------------------------------------------------
// BARÈME SUR 20
// ---------------------------------------------------------------------------

export const SUR20_MARKS = Object.freeze(Array.from({ length: 21 }, (_, index) => index))

// Quarter-point scale. It is opt-in per new BARÈME version: existing versions
// without a `scale` field remain on the approved 21-mark integer grid and are
// never rewritten. The quarter grid only defines the available marks; every
// threshold value is still entered by the administrator and is never invented.
export const QUARTER_MARKS = Object.freeze(
  Array.from({ length: 81 }, (_, index) => Math.round(index * 25) / 100)
)

export const BARME_SCALES = Object.freeze(['integer', 'quarter'])

export function marksForScale(scale) {
  return scale === 'quarter' ? QUARTER_MARKS : SUR20_MARKS
}

export function barmeMarks(barme) {
  return marksForScale(barme && barme.scale === 'quarter' ? 'quarter' : 'integer')
}

/** Nearest quarter-point value, or null when the input is not numeric. */
export function roundToQuarter(value) {
  const number = parseNumber(value)
  if (number === null) return null
  return Math.round(number * 4) / 4
}

/** True when the value already sits exactly on the 0.25 grid. */
export function isQuarterPoint(value) {
  const number = parseNumber(value)
  if (number === null) return false
  const scaled = number * 4
  return Math.abs(scaled - Math.round(scaled)) < 1e-9
}


/**
 * Test-specific units and comparison directions. The female static-hold
 * scale is a time scale (lower is better); every other scale is count-based
 * (higher is better). A separate gender version is always stored, so the
 * institution can keep male and female expectations independent.
 */
export const SUR20_TEST_META = Object.freeze({
  hold: Object.freeze({
    unitByGender: Object.freeze({ male: 'reps60', female: 'seconds' }),
    directionByGender: Object.freeze({ male: 'higher', female: 'lower' }),
    genderSpecific: true
  }),
  forearm: Object.freeze({
    unitByGender: Object.freeze({ male: 'reps60', female: 'reps60' }),
    directionByGender: Object.freeze({ male: 'higher', female: 'higher' }),
    genderSpecific: false
  }),
  abs: Object.freeze({
    unitByGender: Object.freeze({ male: 'reps60', female: 'reps60' }),
    directionByGender: Object.freeze({ male: 'higher', female: 'higher' }),
    genderSpecific: false
  }),
  navette: Object.freeze({
    unitByGender: Object.freeze({ male: 'paliers', female: 'paliers' }),
    directionByGender: Object.freeze({ male: 'higher', female: 'higher' }),
    genderSpecific: false
  })
})

export function sur20Unit(testKey, gender) {
  const meta = SUR20_TEST_META[testKey]
  if (!meta) return null
  return meta.unitByGender[gender] || meta.unitByGender.male
}

export function sur20Direction(testKey, gender) {
  const meta = SUR20_TEST_META[testKey]
  if (!meta) return null
  return meta.directionByGender[gender] || meta.directionByGender.male
}

export function blankSur20Levels(scale = 'integer') {
  const marks = marksForScale(scale)
  const levels = {}
  for (const testKey of ALL_TEST_KEYS) {
    levels[testKey] = {}
    for (const mark of marks) levels[testKey][mark] = null
  }
  return levels
}

/**
 * Validate a SUR20 configuration without inventing missing values.
 * Blanks are reported as warnings; activation requires zero warnings.
 */
export function validateSur20Barme(barme) {
  const warnings = []
  if (!barme || typeof barme !== 'object') return { valid: false, warnings: ['no_barme'] }
  const levels = barme.levels || {}
  const marks = barmeMarks(barme)
  for (const testKey of ALL_TEST_KEYS) {
    const series = levels[testKey]
    if (!series || typeof series !== 'object') {
      warnings.push(`missing_test:${testKey}`)
      continue
    }
    const values = []
    for (const mark of marks) {
      const raw = series[mark]
      if (raw === null || raw === undefined || raw === '') {
        warnings.push(`missing:${testKey}:${mark}`)
        values.push(null)
        continue
      }
      const value = parseNumber(raw)
      if (value === null || value < 0) {
        warnings.push(`invalid:${testKey}:${mark}`)
        values.push(null)
        continue
      }
      if (sur20Unit(testKey, barme.gender) === 'seconds' && value === 0) {
        warnings.push(`invalid_time:${testKey}:${mark}`)
        values.push(null)
        continue
      }
      if (sur20Unit(testKey, barme.gender) !== 'seconds' && !Number.isInteger(value)) {
        warnings.push(`non_integer:${testKey}:${mark}`)
        values.push(null)
        continue
      }
      values.push(value)
    }
    const direction = sur20Direction(testKey, barme.gender)
    for (let index = 1; index < values.length; index += 1) {
      const previous = values[index - 1]
      const current = values[index]
      if (previous === null || current === null) continue
      if (direction === 'higher' && current <= previous) {
        warnings.push(`contradictory:${testKey}:${marks[index]}`)
      }
      if (direction === 'lower' && current >= previous) {
        warnings.push(`contradictory:${testKey}:${marks[index]}`)
      }
    }
  }
  return { valid: warnings.length === 0, warnings }
}

/**
 * Calculate the mark out of 20 from the administrator-defined SUR20 table.
 *
 * For count-based tests, a mark is earned when the raw performance reaches
 * that mark's expected performance. For time-based tests, a mark is earned
 * when the raw time is at or below the expected time. Performance beyond the
 * defined endpoints receives the defined endpoint mark, never an invented
 * number. Incomplete or contradictory tables return null with a warning.
 */
export function scoreFromSur20(rawInput, testKey, gender, barme) {
  const raw = parseNumber(rawInput)
  if (raw === null || raw < 0) return { score: null, mark: null, warning: 'invalid_raw' }
  if (!barme || !ALL_TEST_KEYS.includes(testKey)) return { score: null, mark: null, warning: 'no_barme' }

  const validation = validateSur20Barme(barme)
  if (!validation.valid) {
    return { score: null, mark: null, warning: 'incomplete_barme', warnings: validation.warnings }
  }

  const unit = sur20Unit(testKey, gender)
  const direction = sur20Direction(testKey, gender)
  if (unit === 'seconds' && raw <= 0) return { score: null, mark: null, warning: 'invalid_raw' }
  if (unit !== 'seconds' && !Number.isInteger(raw)) return { score: null, mark: null, warning: 'invalid_raw' }

  const series = barme.levels[testKey]
  let chosen = 0
  for (const mark of [...barmeMarks(barme)].reverse()) {
    const expected = parseNumber(series[mark])
    if (expected === null) continue
    const achieved = direction === 'lower' ? raw <= expected : raw >= expected
    if (achieved) {
      chosen = mark
      break
    }
  }
  return { score: chosen, mark: chosen, warning: null, unit, direction }
}

export function activeSur20BarmeFor(db, institutionId, gender) {
  if (!db || !Array.isArray(db.sur20Barmes)) return null
  const candidates = db.sur20Barmes.filter(
    barme => barme.institutionId === institutionId && barme.gender === gender && barme.active && !barme.archived
  )
  return candidates.sort((a, b) => (b.version || 0) - (a.version || 0))[0] || null
}

export function parseNumber(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const cleaned = String(value).trim().replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(',', '.')
  if (cleaned === '') return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

export function round(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null
  const f = 10 ** digits
  return Math.round((Number(value) + Number.EPSILON) * f) / f
}

// ---------------------------------------------------------------------------
// BARÈME scoring
// ---------------------------------------------------------------------------

/**
 * Score a raw performance against one gender BARÈME.
 *
 * @param {number|string} rawInput repetitions (strength) or level/shuttles (navette)
 * @param {'hold'|'forearm'|'abs'|'navette'} testKey
 * @param {{rows: Array<object>}} barme
 * @returns {{score: number|null, match: string|null, threshold: number|null, warning: string|null}}
 *
 * Exact match wins. Otherwise the nearest higher threshold is used. A value
 * below the first threshold uses the first row (it is the nearest higher one).
 * A value above the last threshold has no nearest-higher row, so no score is
 * invented: it returns null with warning 'above_max' for review. A blank
 * assigned cell yields score null with warning 'blank_score' — never 0.
 */
export function scoreFromBarme(rawInput, testKey, barme) {
  const raw = parseNumber(rawInput)
  if (raw === null) return { score: null, match: null, threshold: null, warning: 'invalid_raw' }
  if (!barme || !Array.isArray(barme.rows) || barme.rows.length === 0) {
    return { score: null, match: null, threshold: null, warning: 'no_barme' }
  }

  const thresholds = barme.rows
    .map(row => ({
      raw: parseNumber(row[testKey]),
      score: parseNumber(row.assigned),
      rawAssigned: row.assigned
    }))
    .filter(t => t.raw !== null)
    .sort((a, b) => a.raw - b.raw)

  if (thresholds.length === 0) {
    return { score: null, match: null, threshold: null, warning: 'no_thresholds' }
  }

  const exact = thresholds.find(t => t.raw === raw)
  if (exact) {
    return exact.score === null
      ? { score: null, match: 'blank', threshold: exact.raw, warning: 'blank_score' }
      : { score: exact.score, match: 'exact', threshold: exact.raw, warning: null }
  }

  const min = thresholds[0]
  const max = thresholds[thresholds.length - 1]

  let chosen
  let match
  if (raw < min.raw) {
    chosen = min
    match = 'nearest_higher'
  } else if (raw > max.raw) {
    // No higher threshold exists. Never invent a score for an out-of-range
    // performance; flag it so an administrator can review the table.
    return { score: null, match: 'out_of_range', threshold: max.raw, warning: 'above_max' }
  } else {
    chosen = thresholds.find(t => t.raw > raw)
    match = 'nearest_higher'
  }

  if (!chosen) return { score: null, match: null, threshold: null, warning: 'unmatched' }
  if (chosen.score === null) {
    return { score: null, match: 'blank', threshold: chosen.raw, warning: 'blank_score' }
  }
  return { score: chosen.score, match, threshold: chosen.raw, warning: null }
}

export function activeBarmeFor(db, institutionId, gender) {
  if (!db || !Array.isArray(db.barmes)) return null
  const candidates = db.barmes.filter(
    b => b.institutionId === institutionId && b.gender === gender && b.active
  )
  if (candidates.length === 0) return null
  return candidates.sort((a, b) => (b.version || 0) - (a.version || 0))[0]
}

export function barmeById(db, id) {
  if (!db || !Array.isArray(db.barmes) || !id) return null
  return db.barmes.find(b => b.id === id) || null
}

// ---------------------------------------------------------------------------
// Navette (Léger 20 m)
// ---------------------------------------------------------------------------

/**
 * Speed of a completed Léger level. The established protocol starts at
 * 8.5 km/h and increases by 0.5 km/h each level.
 * Distance and time are derived from the number of completed 20 m shuttles.
 */
export function navetteMetrics(levelInput, shuttlesInput) {
  const level = parseNumber(levelInput)
  const shuttles = parseNumber(shuttlesInput)
  if (level === null || level < 1) {
    return {
      level: null, shuttles, speedKmh: null, speedMs: null,
      distanceM: null, timeSec: null, warning: 'invalid_level'
    }
  }
  const speedKmh = round(8.5 + 0.5 * (level - 1), 2)
  const speedMs = round(speedKmh / 3.6, 3)
  let distanceM = null
  let timeSec = null
  if (shuttles !== null && shuttles >= 0) {
    distanceM = round(shuttles * 20, 2)
    timeSec = round(distanceM / speedMs, 1)
  }
  return { level, shuttles, speedKmh, speedMs, distanceM, timeSec, warning: null }
}

// ---------------------------------------------------------------------------
// Hooper index
// ---------------------------------------------------------------------------

export const HOOPER_INDICATORS = Object.freeze(['sleep', 'fatigue', 'pain', 'stress'])

export function hooperTotal(values) {
  const nums = HOOPER_INDICATORS.map(k => parseNumber(values && values[k]))
  if (nums.some(n => n === null || n < 1 || n > 7 || !Number.isInteger(n))) {
    return { total: null, classification: null, warning: 'invalid_indicator' }
  }
  const total = nums.reduce((a, b) => a + b, 0)
  return { total, classification: hooperClassification(total), warning: null }
}

/**
 * Exact owner classification. Ranges are half-open because the owner supplied
 * decimal upper bounds (7.9, 15.9, 19.9, 23.9). Integer totals land correctly.
 */
export function hooperClassification(totalInput) {
  const total = parseNumber(totalInput)
  if (total === null || total < 4 || total > 28) return null
  if (total < 8) return 'excellent'
  if (total < 16) return 'good'
  if (total < 20) return 'moderate'
  if (total < 24) return 'poor'
  return 'very_poor'
}

/** Indicator descriptors. Pain level 7 is explicitly "very severe". */
export function hooperIndicatorDescriptor(indicator, valueInput) {
  const value = parseNumber(valueInput)
  if (value === null || value < 1 || value > 7 || !Number.isInteger(value)) return null
  if (indicator === 'pain' && value === 7) return 'very_severe'
  if (value <= 2) return 'low'
  if (value <= 4) return 'moderate'
  if (value <= 6) return 'high'
  return 'severe'
}

// ---------------------------------------------------------------------------
// Measurements / BMI
// ---------------------------------------------------------------------------

export function computeBmi(weightKgInput, heightCmInput) {
  const weight = parseNumber(weightKgInput)
  const heightCm = parseNumber(heightCmInput)
  if (weight === null || heightCm === null || weight <= 0 || heightCm <= 0) return null
  const heightM = heightCm / 100
  return round(weight / (heightM * heightM), 2)
}

/** Age in whole years from a birth date, or null when the date is unusable. */
export function ageFromBirthDate(birthDate, today = new Date()) {
  if (birthDate === null || birthDate === undefined || birthDate === '') return null
  const date = new Date(birthDate)
  if (Number.isNaN(date.getTime())) return null
  const reference = today instanceof Date ? today : new Date(today)
  let age = reference.getFullYear() - date.getFullYear()
  const monthDelta = reference.getMonth() - date.getMonth()
  if (monthDelta < 0 || (monthDelta === 0 && reference.getDate() < date.getDate())) age -= 1
  return age >= 0 ? age : null
}

/**
 * Adult-only BMI classification. Minors keep their numeric BMI but receive no
 * category, because pediatric percentiles were not approved for this app.
 */
export function bmiClassification(bmiInput, ageOrBirthDate) {
  const bmi = parseNumber(bmiInput)
  if (bmi === null || bmi <= 0) return null
  const age = typeof ageOrBirthDate === 'number'
    ? ageOrBirthDate
    : ageFromBirthDate(ageOrBirthDate)
  if (age === null || age < 18) return null
  if (bmi < 18.5) return 'underweight'
  if (bmi < 25) return 'normal'
  if (bmi < 30) return 'overweight'
  if (bmi < 35) return 'obesity_i'
  if (bmi < 40) return 'obesity_ii'
  return 'obesity_iii'
}

/**
 * Direct comparison between the last and previous BMI measurements.
 * Returns neutral variation data; no medical diagnosis.
 */
export function compareBmiMeasurements(latest, previous) {
  const currentBmi = parseNumber(latest?.bmi)
  const previousBmi = parseNumber(previous?.bmi)
  if (currentBmi === null || currentBmi <= 0) {
    return { status: 'insufficient', currentBmi: null, previousBmi: previousBmi > 0 ? previousBmi : null }
  }
  if (!previous || previousBmi === null || previousBmi <= 0) {
    return {
      status: 'first',
      currentBmi,
      previousBmi: null,
      diff: null,
      percent: null,
      variation: 'first'
    }
  }
  const diff = round(currentBmi - previousBmi, 2)
  const percent = previousBmi === 0 ? null : round(((currentBmi - previousBmi) / previousBmi) * 100, 2)
  const variation = diff > 0 ? 'increase' : diff < 0 ? 'decrease' : 'stable'
  return {
    status: 'ok',
    currentBmi,
    previousBmi,
    diff,
    percent,
    variation,
    latestDate: latest?.date || null,
    previousDate: previous?.date || null,
    latestWeightKg: parseNumber(latest?.weightKg),
    previousWeightKg: parseNumber(previous?.weightKg),
    latestHeightCm: parseNumber(latest?.heightCm),
    previousHeightCm: parseNumber(previous?.heightCm)
  }
}

// ---------------------------------------------------------------------------
// Averages
// ---------------------------------------------------------------------------

/**
 * @param {object} scores map testKey -> score|null
 * @returns {{average:number|null, count:number, sum:number, completed:string[], missing:string[]}}
 */
export function strengthAverage(scores, options = {}) {
  const completed = []
  const missing = []
  let sum = 0
  const activeTests = options.activeTests
  for (const key of STRENGTH_KEYS) {
    const isActive = activeTests === undefined || (Array.isArray(activeTests) && activeTests.includes(key))
    const value = isActive ? (scores ? scores[key] : null) : null
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) {
      missing.push(key)
    } else {
      completed.push(key)
      sum += Number(value)
    }
  }
  const count = completed.length
  return {
    average: count > 0 ? round(sum / count, 4) : null,
    count,
    sum: round(sum, 4),
    completed,
    missing
  }
}

export function navetteAverage(score) {
  const n = parseNumber(score)
  return n === null ? null : round(n, 4)
}

/**
 * General average is intentionally null when either component is missing.
 * A replacement value is never invented.
 */
export function generalAverage(strengthAvg, navetteAvg) {
  const s = parseNumber(strengthAvg)
  const n = parseNumber(navetteAvg)
  if (s === null || n === null) return null
  return round((s + n) / 2, 4)
}

/**
 * Latest result per test (by result date, then recordedAt) and the three
 * owner-defined averages.
 *
 * @param {Array<{testKey:string, score:number|null, date:string, recordedAt?:string, excluded?:boolean}>} results
 */
export function performanceFromResults(results, options = {}) {
  const cancelled = new Set(options.cancelledTests || [])
  const activeTests = options.activeTests
  const trainingYearId = options.trainingYearId
  // Legacy records without a year are preserved, but they are excluded from a
  // selected year's statistics unless the caller explicitly opts in.
  const includeUnknownYear = options.unknownYear === 'include'
  const latest = {}
  for (const r of results || []) {
    if (!r || !ALL_TEST_KEYS.includes(r.testKey)) continue
    const status = r.status || (r.excluded ? 'exempt' : 'performed')
    // Pending, exempt and excluded records are never zero and never enter
    // averages. Only eligible actual results contribute to denominators.
    if (status === 'pending' || status === 'exempt' || r.excluded || cancelled.has(r.testKey)) continue
    if (trainingYearId && !r.trainingYearId && !includeUnknownYear) continue
    if (trainingYearId && r.trainingYearId && r.trainingYearId !== trainingYearId) continue
    if (activeTests && !activeTests.includes(r.testKey)) continue
    const current = latest[r.testKey]
    const stamp = `${r.date || ''}|${r.recordedAt || ''}`
    const currentStamp = current ? `${current.date || ''}|${current.recordedAt || ''}` : ''
    if (!current || stamp >= currentStamp) latest[r.testKey] = r
  }

  const scores = {}
  for (const key of ALL_TEST_KEYS) {
    scores[key] = latest[key] && latest[key].score !== null && latest[key].score !== undefined
      ? Number(latest[key].score)
      : null
  }

  const strength = strengthAverage(scores, { activeTests })
  const activeStrengthTests = STRENGTH_KEYS.filter(
    key => (!activeTests || activeTests.includes(key)) && !cancelled.has(key)
  )
  const navette = activeTests && !activeTests.includes('navette') ? null : navetteAverage(scores.navette)
  const general = generalAverage(strength.average, navette)

  return {
    latest,
    scores,
    strengthAverage: strength.average,
    strengthCount: strength.count,
    activeStrengthCount: activeStrengthTests.length,
    activeStrengthTests,
    strengthSum: strength.sum,
    completedStrength: strength.completed,
    missingStrength: strength.missing,
    navetteAverage: navette,
    generalAverage: general,
    complete: strength.average !== null && navette !== null
  }
}

export function averageOfNumbers(values) {
  const nums = (values || []).map(parseNumber).filter(v => v !== null)
  if (nums.length === 0) return null
  return round(nums.reduce((a, b) => a + b, 0) / nums.length, 4)
}

export function groupPerformance(rows) {
  const list = rows || []
  // The approved General Average rule is the completeness rule: it is null
  // unless both strength and Navette components exist. Group statistics must
  // expose that denominator instead of silently averaging incomplete rows.
  const completeRows = list.filter(row =>
    row && row.complete !== false &&
    row.generalAverage !== null && row.generalAverage !== undefined
  )
  const incompleteRows = list.filter(row => !completeRows.includes(row))
  const eligibleStrength = list.filter(row => row && row.strengthAverage !== null && row.strengthAverage !== undefined)
  const eligibleNavette = list.filter(row => row && row.navetteAverage !== null && row.navetteAverage !== undefined)
  return {
    count: list.length,
    completeCount: completeRows.length,
    incompleteCount: incompleteRows.length,
    denominator: completeRows.length,
    generalDenominator: completeRows.length,
    strengthAverage: averageOfNumbers(eligibleStrength.map(r => r.strengthAverage)),
    strengthCount: eligibleStrength.length,
    strengthDenominator: eligibleStrength.length,
    navetteAverage: averageOfNumbers(eligibleNavette.map(r => r.navetteAverage)),
    navetteCount: eligibleNavette.length,
    navetteDenominator: eligibleNavette.length,
    generalAverage: averageOfNumbers(completeRows.map(r => r.generalAverage)),
    excludedFromDenominators: list.length - Math.max(eligibleStrength.length, eligibleNavette.length, completeRows.length)
  }
}

// ---------------------------------------------------------------------------
// Attendance / rehabilitation
// ---------------------------------------------------------------------------

const QUALIFYING_ABSENCE_REASONS = new Set(['permission', 'duty', 'maladie', 'exempt', 'ordinary'])

/**
 * Any recorded absence with a validated reason is qualifying for rehabilitation.
 * Owner decision (2026-11-27): permission, duty, maladie, exempt all qualify.
 * Legacy 'ordinary' remains qualifying for historical compatibility only; it is
 * not selectable for new entries.
 */
export function isQualifyingAbsence(record) {
  if (!record || record.status !== 'absent') return false
  const reason = record.absenceReason || record.absence_reason || 'ordinary'
  return QUALIFYING_ABSENCE_REASONS.has(reason)
}

/**
 * Walk a student's attendance history in date order and compute the
 * consecutive qualifying-absence streak plus the rehabilitation marker.
 *
 * Rule (owner): after 5+ consecutive qualifying absences (permission, duty,
 * maladie, exempt; legacy ordinary also qualifies for history), when the student
 * attends again the coach is notified. The marker stays visible for the next
 * two ACTUAL attended sessions — never calendar days.
 *
 * @param {Array<{date:string, status:'present'|'absent'|'late', absenceReason?:string}>} records
 * @returns {{consecutiveAbsences:number, markerSessionsLeft:number, triggeredAt:string|null}}
 */
export function rehabilitationState(records) {
  const sorted = [...(records || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)))
  let streak = 0
  let markerSessionsLeft = 0
  let triggeredAt = null

  for (const record of sorted) {
    if (record.status === 'absent') {
      if (isQualifyingAbsence(record)) streak += 1
      else streak = 0
      continue
    }
    if (record.status === 'present' || record.status === 'late') {
      if (streak >= 5) {
        // The return session triggers the notification; the marker must then
        // stay visible for the next two ACTUAL attended sessions.
        triggeredAt = record.date
        markerSessionsLeft = 2
      } else if (markerSessionsLeft > 0) {
        markerSessionsLeft -= 1
      }
      streak = 0
    }
  }

  return { consecutiveAbsences: streak, markerSessionsLeft, triggeredAt }
}

// ---------------------------------------------------------------------------
// Formatting helpers (pure)
// ---------------------------------------------------------------------------

export function formatScore(value, digits = 2) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '—'
  return String(round(value, digits))
}

export function todayISO(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
