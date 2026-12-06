// Canonical export datasets.
//
// Each builder returns a definition consumed by export/service.js. A dataset
// declares its columns once; every format is derived from the same rows, in the
// same order, with the same filters. Pages must not reshape data per format.

import {
  ageFromBirthDate,
  bmiClassification,
  compareBmiMeasurements,
  formatScore,
  hooperClassification,
  parseNumber
} from '../calc.js'
import {
  institutionName,
  sectionName,
  studentName
} from '../db.js'
import {
  makeT
} from '../i18n.js'
import {
  buildComparisonExport as buildComparisonExportFor,
  buildResultsExport as buildResultsExportFor,
  testLabel
} from '../reports.js'
import {
  EXPORT_SECTION
} from './constants.js'

function resolveInstitutionName(db, institutionId, lang) {
  const institution = (db.institutions || []).find(item => item.id === institutionId)
  return institution ? institutionName(institution, lang) : ''
}

function resolveYearLabel(db, institutionId, trainingYearId) {
  if (!trainingYearId) return ''
  const year = (db.trainingYears || []).find(item =>
    item.id === trainingYearId && (!institutionId || item.institutionId === institutionId)
  )
  return year?.label || ''
}

function sectionLabelOf(sections, sectionId, lang) {
  const section = (sections || []).find(item => item.id === sectionId)
  return section ? sectionName(section, lang) : ''
}

function baseDefinition({
  section, data, title, subtitle, lang, institution, year, group, test,
  filters, units, tables, landscape = false, logoDataUrl = '', recordCount
}) {
  return {
    section,
    data,
    title,
    subtitle: subtitle !== undefined
      ? subtitle
      : [institution, year].filter(Boolean).join(' — '),
    lang,
    rtl: String(lang || 'fr').toLowerCase() === 'ar',
    landscape,
    logoDataUrl,
    sectionLabel: title,
    filename: { institution, year, group, test },
    metadata: { institution, year, group, test, filters, units },
    recordCount,
    tables
  }
}

function studentGenderLabel(gender, t) {
  if (gender === 'male') return t('common.male')
  if (gender === 'female') return t('common.female')
  return ''
}

// ---------------------------------------------------------------------------
// Students list
// ---------------------------------------------------------------------------

export function studentsExportDefinition({
  students, sections = [], lang = 'fr', institution = '', year = '', filters = []
}) {
  const t = makeT(lang)
  const sectionById = new Map((sections || []).map(section => [section.id, section]))
  const columns = [
    { key: 'code', label: t('students.studentCode'), width: 16 },
    { key: 'name', label: t('common.name'), width: 28 },
    { key: 'lastNameAr', label: `${t('students.lastName')} (AR)`, width: 20 },
    { key: 'firstNameAr', label: `${t('students.firstName')} (AR)`, width: 20 },
    { key: 'lastNameFr', label: `${t('students.lastName')} (FR)`, width: 20 },
    { key: 'firstNameFr', label: `${t('students.firstName')} (FR)`, width: 20 },
    { key: 'gender', label: t('common.gender'), width: 12 },
    { key: 'birthDate', label: t('students.birthDate'), type: 'date', width: 14 },
    { key: 'section', label: t('common.section'), width: 20 },
    { key: 'status', label: t('common.status'), width: 12 }
  ]
  const rows = (students || []).map(student => ({
    code: student.code || '',
    name: studentName(student, lang),
    lastNameAr: student.lastNameAr || '',
    firstNameAr: student.firstNameAr || '',
    lastNameFr: student.lastNameFr || '',
    firstNameFr: student.firstNameFr || '',
    gender: studentGenderLabel(student.gender, t),
    birthDate: student.birthDate || '',
    section: sectionLabelOf(sections, student.sectionId, lang),
    status: student.status === 'archived' ? t('years.archived') : t('common.active')
  }))
  return baseDefinition({
    section: EXPORT_SECTION.students,
    data: 'LIST',
    title: t('nav.students'),
    lang,
    institution,
    year,
    filters,
    recordCount: rows.length,
    tables: [{ name: t('nav.students'), columns, rows }]
  })
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export function resultsExportDefinition({
  db, actor, institutionId, lang = 'fr', sectionId = null, studentId = null,
  testKey = null, trainingYearId = null, override = null
}) {
  const built = buildResultsExportFor(db, {
    actor, institutionId, lang, sectionId, studentId, testKey, trainingYearId, override
  })
  const t = makeT(lang)
  const columns = built.headers.map((label, index) => ({
    key: `column_${index + 1}`,
    label,
    width: index === 1 ? 26 : 16
  }))
  const sectionNameValue = sectionLabelOf(db.sections, sectionId, lang)
  const year = resolveYearLabel(db, institutionId, trainingYearId)
  return baseDefinition({
    section: EXPORT_SECTION.results,
    data: testKey ? String(testKey).toUpperCase() : 'ALL',
    title: t('results.export'),
    lang,
    institution: resolveInstitutionName(db, institutionId, lang),
    year,
    group: sectionNameValue,
    test: testKey ? testLabel(testKey, lang) : '',
    filters: [
      sectionNameValue ? `${t('common.section')}: ${sectionNameValue}` : '',
      studentId ? `${t('common.student')}: ${studentName((db.students || []).find(s => s.id === studentId), lang)}` : '',
      testKey ? `${t('nav.tests')}: ${testLabel(testKey, lang)}` : ''
    ].filter(Boolean),
    recordCount: built.rows.length,
    tables: [{ name: t('results.title'), columns, rows: built.rows }]
  })
}

// ---------------------------------------------------------------------------
// Annual comparison
// ---------------------------------------------------------------------------

export function comparisonExportDefinition({
  db, actor, institutionId, lang = 'fr', level = 'institution', sectionId = null,
  testKeys = [], periodA = null, periodB = null, studentIds = [], trainingYearId = null,
  override = null
}) {
  const built = buildComparisonExportFor(db, {
    actor, institutionId, lang, level, sectionId, testKeys, periodA, periodB,
    studentIds, trainingYearId, override
  })
  const t = makeT(lang)
  const columns = built.headers.map((label, index) => ({
    key: `column_${index + 1}`,
    label,
    width: index === 0 ? 24 : 16
  }))
  const periodLabel = [periodA, periodB]
    .filter(period => period && period.from && period.to)
    .map(period => `${period.from} → ${period.to}`)
    .join(' · ')
  return baseDefinition({
    section: EXPORT_SECTION.comparison,
    data: String(level || 'INSTITUTION').toUpperCase(),
    title: t('comparison.title'),
    lang,
    institution: resolveInstitutionName(db, institutionId, lang),
    year: resolveYearLabel(db, institutionId, trainingYearId),
    group: sectionLabelOf(db.sections, sectionId, lang),
    test: testKeys.map(key => testLabel(key, lang)).join(' · '),
    filters: [
      periodLabel ? `${t('comparison.periodA')} / ${t('comparison.periodB')}: ${periodLabel}` : '',
      level === 'group' ? `${t('comparison.studentsCount')}: ${studentIds.length}` : ''
    ].filter(Boolean),
    recordCount: built.rows.length,
    tables: [{ name: t('comparison.title'), columns, rows: built.rows }]
  })
}

// ---------------------------------------------------------------------------
// Test analysis (general)
// ---------------------------------------------------------------------------

const MISSING_LABEL_KEYS = {
  no_result: 'analysis.missing.no_result',
  excluded: 'analysis.missing.excluded',
  pending: 'analysis.missing.pending',
  cancelled: 'analysis.missing.cancelled',
  invalid: 'analysis.missing.invalid',
  outside_year: 'analysis.missing.outside_year'
}

function missingReasonLabel(reason, t) {
  if (!reason) return ''
  const key = MISSING_LABEL_KEYS[reason]
  return key ? t(key) : String(reason)
}

function resultStatusLabel(result, t) {
  const status = result?.status || (result?.excluded ? 'exempt' : 'performed')
  if (status === 'exempt') return t('results.markExempt')
  if (status === 'pending') return t('results.markPending')
  return t('results.markPerformed')
}

export function analysisExportDefinition({
  analysis, sections = [], lang = 'fr', institution = '', year = '', filters = []
}) {
  const t = makeT(lang)
  const summary = analysis.summary || {}
  const testName = testLabel(analysis.testKey, lang)
  const summaryRows = [
    [t('analysis.participants'), summary.participants ?? 0],
    [t('analysis.withResult'), summary.withResult ?? 0],
    [t('analysis.missing'), summary.missing ?? 0],
    [t('analysis.averageScore'), formatScore(summary.averageScore)],
    [t('analysis.medianScore'), formatScore(summary.medianScore)],
    [t('analysis.minMax'), `${formatScore(summary.minScore)} / ${formatScore(summary.maxScore)}`],
    [t('analysis.rawAverage'), summary.mixedUnits ? t('analysis.mixedUnits') : formatScore(summary.averageRaw)],
    [t('common.unit'), summary.rawUnit || ''],
    [t('analysis.directionHigher'), summary.direction === 'lower' ? t('analysis.directionLower') : t('analysis.directionHigher')],
    [t('analysis.speedKmh'), summary.averageSpeedKmh === null || summary.averageSpeedKmh === undefined ? '' : formatScore(summary.averageSpeedKmh)],
    [t('analysis.speedMs'), summary.averageSpeedMs === null || summary.averageSpeedMs === undefined ? '' : formatScore(summary.averageSpeedMs, 3)],
    [t('analysis.repsPerSecond'), summary.averageRepsPerSecond === null || summary.averageRepsPerSecond === undefined ? '' : formatScore(summary.averageRepsPerSecond, 3)],
    [t('analysis.cancelled'), analysis.cancelled ? t('common.yes') : t('common.no')]
  ]
  const summaryColumns = [
    { key: 'metric', label: t('analysis.reason'), width: 30 },
    { key: 'value', label: t('common.value') || 'Value', width: 30 }
  ]
  const distributionColumns = [
    { key: 'bucket', label: t('analysis.scoreBuckets'), width: 20 },
    { key: 'count', label: t('common.count'), type: 'number', width: 12 }
  ]
  const sectionColumns = [
    { key: 'section', label: t('common.section'), width: 24 },
    { key: 'participants', label: t('analysis.participants'), type: 'number', width: 14 },
    { key: 'withResult', label: t('analysis.withResult'), type: 'number', width: 14 },
    { key: 'missing', label: t('analysis.missing'), type: 'number', width: 14 },
    { key: 'averageScore', label: t('analysis.averageScore'), width: 16 },
    { key: 'averageRaw', label: t('analysis.rawAverage'), width: 18 },
    { key: 'unit', label: t('common.unit'), width: 12 }
  ]
  const detailColumns = [
    { key: 'code', label: t('common.code'), width: 16 },
    { key: 'name', label: t('common.name'), width: 28 },
    { key: 'section', label: t('common.section'), width: 20 },
    { key: 'date', label: t('common.date'), type: 'date', width: 14 },
    { key: 'raw', label: t('tests.rawValue'), width: 14 },
    { key: 'unit', label: t('common.unit'), width: 10 },
    { key: 'score', label: t('tests.score'), width: 14 },
    { key: 'speedKmh', label: t('analysis.speedKmh'), width: 14 },
    { key: 'speedMs', label: t('analysis.speedMs'), width: 14 },
    { key: 'reps', label: t('analysis.repsPerSecond'), width: 16 },
    { key: 'status', label: t('common.status'), width: 18 }
  ]

  const detailRows = (analysis.rows || []).map(row => ({
    code: row.student.code || '',
    name: studentName(row.student, lang),
    section: sectionLabelOf(sections, row.student.sectionId, lang),
    date: row.result?.date || '',
    raw: row.metrics?.raw ?? '',
    unit: row.metrics?.unit || '',
    score: row.result?.score === null || row.result?.score === undefined ? '' : formatScore(row.result.score),
    speedKmh: row.metrics?.conversion?.speedKmh ?? '',
    speedMs: row.metrics?.conversion?.speedMs ?? '',
    reps: row.metrics?.conversion?.repetitionsPerSecond ?? '',
    status: row.eligible ? t('analysis.scored') : missingReasonLabel(row.missingReason, t)
  }))

  return baseDefinition({
    section: EXPORT_SECTION.analysis,
    data: 'GENERAL',
    title: `${t('analysis.title')} — ${testName}`,
    lang,
    institution,
    year,
    test: testName,
    filters,
    recordCount: detailRows.length,
    landscape: detailColumns.length > 7,
    tables: [
      {
        name: t('analysis.summary') || t('analysis.title'),
        title: `${t('analysis.title')} — ${testName}`,
        columns: summaryColumns,
        rows: summaryRows.map(([metric, value]) => ({ metric, value }))
      },
      {
        name: t('analysis.distribution'),
        columns: distributionColumns,
        rows: (analysis.distribution || []).map(bucket => ({ bucket: bucket.label || bucket.key, count: bucket.count }))
      },
      {
        name: t('analysis.sectionBreakdown'),
        columns: sectionColumns,
        rows: (analysis.sections || []).map(entry => ({
          section: sectionName(entry.section, lang),
          participants: entry.summary.participants,
          withResult: entry.summary.withResult,
          missing: entry.summary.missing,
          averageScore: formatScore(entry.summary.averageScore),
          averageRaw: entry.summary.mixedUnits ? t('analysis.mixedUnits') : formatScore(entry.summary.averageRaw),
          unit: entry.summary.rawUnit || ''
        }))
      },
      {
        name: t('analysis.studentsDetail'),
        columns: detailColumns,
        rows: detailRows
      }
    ]
  })
}

// ---------------------------------------------------------------------------
// Individual test analysis
// ---------------------------------------------------------------------------

export function individualAnalysisExportDefinition({
  student, summary, comparisons = [], lang = 'fr', institution = '', year = '',
  section = '', filters = []
}) {
  const t = makeT(lang)
  const resultColumns = [
    { key: 'test', label: t('nav.tests'), width: 22 },
    { key: 'date', label: t('common.date'), type: 'date', width: 14 },
    { key: 'raw', label: t('tests.rawValue'), width: 14 },
    { key: 'unit', label: t('common.unit'), width: 10 },
    { key: 'score', label: t('results.score'), width: 14 },
    { key: 'mark', label: t('results.mark'), width: 14 },
    { key: 'barme', label: t('results.barmeVersion'), width: 20 },
    { key: 'status', label: t('common.status'), width: 18 }
  ]
  const comparisonColumns = [
    { key: 'test', label: t('nav.tests'), width: 22 },
    { key: 'previousDate', label: t('tests.previousDate'), type: 'date', width: 14 },
    { key: 'previousValue', label: t('tests.previousResult'), width: 16 },
    { key: 'latestDate', label: t('tests.latestDate'), type: 'date', width: 14 },
    { key: 'latestValue', label: t('tests.latestResult'), width: 16 },
    { key: 'diff', label: t('tests.absoluteDiff'), width: 14 },
    { key: 'percent', label: t('tests.percentChange'), width: 14 },
    { key: 'evolution', label: t('tests.evolution'), width: 18 }
  ]
  const resultRows = (summary?.results || []).map(result => ({
    test: testLabel(result.testKey, lang),
    date: result.date || '',
    raw: result.raw ?? '',
    unit: result.unit || '',
    score: result.score === null || result.score === undefined ? '' : formatScore(result.score),
    mark: result.mark === null || result.mark === undefined ? '' : formatScore(result.mark),
    barme: result.barmeVersion ? `SUR20 v${result.barmeVersion} (${result.barmeGender || '-'})` : '',
    status: resultStatusLabel(result, t)
  }))
  const comparisonRows = (comparisons || []).map(entry => {
    const evolution = entry.status === 'ok'
      ? t(`tests.${entry.evolution}`)
      : entry.status === 'first'
        ? t('tests.firstMeasure')
        : t('tests.noData')
    return {
      test: testLabel(entry.key, lang),
      previousDate: entry.previous?.date || '',
      previousValue: entry.previousValue === null || entry.previousValue === undefined
        ? '' : `${formatScore(entry.previousValue, 4)} ${entry.unit || ''}`.trim(),
      latestDate: entry.latest?.date || '',
      latestValue: entry.latestValue === null || entry.latestValue === undefined
        ? '' : `${formatScore(entry.latestValue, 4)} ${entry.unit || ''}`.trim(),
      diff: entry.status === 'ok' ? `${entry.diff > 0 ? '+' : ''}${formatScore(entry.diff, 4)}` : '',
      percent: entry.status === 'ok'
        ? (entry.percent === null ? t('tests.notAvailable') : `${entry.percent > 0 ? '+' : ''}${formatScore(entry.percent, 4)}%`)
        : '',
      evolution
    }
  })
  return baseDefinition({
    section: EXPORT_SECTION.analysis,
    data: 'INDIVIDUAL',
    title: `${t('analysis.tab.individual')} — ${studentName(student, lang)}`,
    lang,
    institution,
    year,
    group: section,
    filters,
    recordCount: resultRows.length,
    tables: [
      { name: t('tests.comparisonTitle'), columns: resultColumns, rows: resultRows },
      { name: t('tests.evolution'), columns: comparisonColumns, rows: comparisonRows }
    ]
  })
}

// ---------------------------------------------------------------------------
// Measurements (student-level, not the collective BMI analysis)
// ---------------------------------------------------------------------------

export function measurementsExportDefinition({
  db, students, lang = 'fr', institution = '', year = '', sectionId = null,
  trainingYearId = null, unknownYear = 'exclude', filters = []
}) {
  const t = makeT(lang)
  const sectionById = new Map((db.sections || []).map(section => [section.id, section]))
  const columns = [
    { key: 'code', label: t('students.studentCode'), width: 16 },
    { key: 'name', label: t('common.name'), width: 28 },
    { key: 'section', label: t('common.section'), width: 20 },
    { key: 'date', label: t('measurements.date'), type: 'date', width: 14 },
    { key: 'weightKg', label: t('measurements.weight'), type: 'number', width: 14 },
    { key: 'heightCm', label: t('measurements.height'), type: 'number', width: 14 },
    { key: 'bmi', label: t('measurements.bmi'), type: 'number', width: 12 },
    { key: 'classification', label: t('measurements.bmiClassification'), width: 22 },
    { key: 'previousBmi', label: t('measurements.previousBmi'), type: 'number', width: 14 },
    { key: 'diff', label: t('measurements.absoluteDiff'), type: 'number', width: 14 },
    { key: 'percent', label: t('measurements.percentChange'), width: 14 }
  ]
  const rows = []
  for (const student of students || []) {
    const measurements = (db.measurements || [])
      .filter(item => item.studentId === student.id && item.institutionId === student.institutionId)
      .filter(item => {
        if (!trainingYearId) return true
        if (!item.trainingYearId) return unknownYear === 'include'
        return item.trainingYearId === trainingYearId
      })
      .filter(item => !sectionId || student.sectionId === sectionId)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id || '').localeCompare(String(b.id || '')))
    let previous = null
    for (const measurement of measurements) {
      const bmi = parseNumber(measurement.bmi)
      const age = ageFromBirthDate(student.birthDate, measurement.date)
      const classification = age !== null && age >= 18
        ? bmiClassification(bmi, age)
        : null
      const comparison = compareBmiMeasurements(measurement, previous)
      rows.push({
        code: student.code || '',
        name: studentName(student, lang),
        section: sectionLabelOf(db.sections, student.sectionId, lang),
        date: measurement.date || '',
        weightKg: measurement.weightKg ?? '',
        heightCm: measurement.heightCm ?? '',
        bmi: bmi ?? '',
        classification: classification
          ? t(`bmi.${classification}`)
          : (age !== null && age < 18 ? t('bmi.minor') : (age === null ? t('bmi.ageUnknown') : '')),
        previousBmi: comparison.previousBmi ?? '',
        diff: comparison.diff ?? '',
        percent: comparison.percent === null || comparison.percent === undefined ? '' : comparison.percent
      })
      previous = measurement
    }
  }
  return baseDefinition({
    section: EXPORT_SECTION.measurements,
    data: 'LIST',
    title: t('measurements.title'),
    lang,
    institution,
    year,
    group: sectionLabelOf(db.sections, sectionId, lang),
    units: `${t('measurements.weight')} · ${t('measurements.height')} · ${t('measurements.bmi')}`,
    filters,
    recordCount: rows.length,
    tables: [{ name: t('measurements.history'), columns, rows }]
  })
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

function attendanceStatusLabel(status, t) {
  if (status === 'present') return t('attendance.presentCount')
  if (status === 'absent') return t('attendance.absentCount')
  if (status === 'late') return t('attendance.lateCount')
  return status || ''
}

function absenceReasonLabel(reason, t) {
  const keys = {
    permission: 'attendance.absencePermission',
    duty: 'attendance.absenceDuty',
    maladie: 'attendance.absenceMaladie',
    exempt: 'attendance.absenceExempt',
    ordinary: 'attendance.absenceOrdinary'
  }
  return keys[reason] ? t(keys[reason]) : ''
}

export function attendanceExportDefinition({
  db, lang = 'fr', institutionId = '', institution = '', year = '', sectionId = null, studentId = null,
  trainingYearId = null, dateFrom = '', dateTo = '', filters = []
}) {
  const t = makeT(lang)
  const sectionById = new Map((db.sections || []).map(section => [section.id, section]))
  const students = new Map((db.students || []).map(student => [student.id, student]))
  const institutionName = institution || resolveInstitutionName(db, institutionId, lang)
  const columns = [
    { key: 'date', label: t('common.date'), type: 'date', width: 14 },
    { key: 'code', label: t('students.studentCode'), width: 16 },
    { key: 'name', label: t('common.name'), width: 28 },
    { key: 'section', label: t('common.section'), width: 20 },
    { key: 'status', label: t('attendance.status'), width: 14 },
    { key: 'reason', label: t('attendance.reason'), width: 22 },
    { key: 'minutesLate', label: t('attendance.minutesLate'), type: 'number', width: 16 },
    { key: 'note', label: t('common.note'), width: 32 }
  ]
  const rows = (db.attendance || [])
    .filter(item => !institutionId || item.institutionId === institutionId)
    .filter(item => !trainingYearId || item.trainingYearId === trainingYearId)
    .filter(item => !dateFrom || String(item.date) >= dateFrom)
    .filter(item => !dateTo || String(item.date) <= dateTo)
    .filter(item => !studentId || item.studentId === studentId)
    .filter(item => {
      if (!sectionId) return true
      const student = students.get(item.studentId)
      return student?.sectionId === sectionId
    })
    .sort((a, b) =>
      String(a.date).localeCompare(String(b.date)) ||
      String(students.get(a.studentId)?.code || '').localeCompare(String(students.get(b.studentId)?.code || ''))
    )
    .map(item => {
      const student = students.get(item.studentId)
      return {
        date: item.date || '',
        code: student?.code || '',
        name: student ? studentName(student, lang) : '',
        section: student ? sectionName(sectionById.get(student.sectionId), lang) : '',
        status: attendanceStatusLabel(item.status, t),
        reason: item.status === 'absent' ? absenceReasonLabel(item.absenceReason, t) : '',
        minutesLate: item.status === 'late' ? (item.minutesLate ?? '') : '',
        note: item.note || ''
      }
    })
  return baseDefinition({
    section: EXPORT_SECTION.attendance,
    data: 'LIST',
    title: t('attendance.title'),
    lang,
    institution: institutionName,
    year,
    group: sectionLabelOf(db.sections, sectionId, lang),
    filters: [
      dateFrom || dateTo ? `${t('common.from')}: ${dateFrom || '—'} · ${t('common.to')}: ${dateTo || '—'}` : '',
      ...filters
    ].filter(Boolean),
    recordCount: rows.length,
    tables: [{ name: t('attendance.title'), columns, rows }]
  })
}

// ---------------------------------------------------------------------------
// Hooper index
// ---------------------------------------------------------------------------

const HOOPER_INDICATORS = [
  ['sleep', 'hooper.sleep'],
  ['fatigue', 'hooper.fatigue'],
  ['pain', 'hooper.pain'],
  ['stress', 'hooper.stress']
]

function hooperLevelLabel(indicator, value, t) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1 || number > 7) return ''
  return t(`hooper.${indicator}.${number}`)
}

export function hooperExportDefinition({
  db, lang = 'fr', institutionId = '', institution = '', year = '', sectionId = null, studentId = null,
  trainingYearId = null, dateFrom = '', dateTo = '', filters = []
}) {
  const t = makeT(lang)
  const sectionById = new Map((db.sections || []).map(section => [section.id, section]))
  const students = new Map((db.students || []).map(student => [student.id, student]))
  const institutionName = institution || resolveInstitutionName(db, institutionId, lang)
  const columns = [
    { key: 'date', label: t('common.date'), type: 'date', width: 14 },
    { key: 'code', label: t('students.studentCode'), width: 16 },
    { key: 'name', label: t('common.name'), width: 28 },
    { key: 'section', label: t('common.section'), width: 20 }
  ]
  for (const [indicator, labelKey] of HOOPER_INDICATORS) {
    columns.push({ key: indicator, label: t(labelKey), type: 'number', width: 12 })
    columns.push({ key: `${indicator}Description`, label: `${t(labelKey)} — ${t('hooper.descriptionLabel')}`, width: 26 })
  }
  columns.push({ key: 'total', label: t('hooper.total'), type: 'number', width: 10 })
  columns.push({ key: 'classification', label: t('hooper.classification'), width: 26 })

  const rows = (db.hooper || [])
    .filter(item => !institutionId || item.institutionId === institutionId)
    .filter(item => !trainingYearId || item.trainingYearId === trainingYearId)
    .filter(item => !dateFrom || String(item.date) >= dateFrom)
    .filter(item => !dateTo || String(item.date) <= dateTo)
    .filter(item => !studentId || item.studentId === studentId)
    .filter(item => {
      if (!sectionId) return true
      const student = students.get(item.studentId)
      return student?.sectionId === sectionId
    })
    .sort((a, b) =>
      String(a.date).localeCompare(String(b.date)) ||
      String(students.get(a.studentId)?.code || '').localeCompare(String(students.get(b.studentId)?.code || ''))
    )
    .map(item => {
      const student = students.get(item.studentId)
      const classification = item.classification || hooperClassification(item.total)
      const row = {
        date: item.date || '',
        code: student?.code || '',
        name: student ? studentName(student, lang) : '',
        section: student ? sectionName(sectionById.get(student.sectionId), lang) : '',
        total: item.total ?? '',
        classification: classification ? t(`hooper.${classification}`) : ''
      }
      for (const [indicator] of HOOPER_INDICATORS) {
        row[indicator] = item[indicator] ?? ''
        row[`${indicator}Description`] = hooperLevelLabel(indicator, item[indicator], t)
      }
      return row
    })
  return baseDefinition({
    section: EXPORT_SECTION.hooper,
    data: 'LIST',
    title: t('hooper.title'),
    lang,
    institution: institutionName,
    year,
    group: sectionLabelOf(db.sections, sectionId, lang),
    filters: [
      dateFrom || dateTo ? `${t('common.from')}: ${dateFrom || '—'} · ${t('common.to')}: ${dateTo || '—'}` : '',
      ...filters
    ].filter(Boolean),
    recordCount: rows.length,
    landscape: true,
    tables: [{ name: t('hooper.title'), columns, rows }]
  })
}
