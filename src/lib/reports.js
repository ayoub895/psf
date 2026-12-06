// Report assembly for individual, group and institution-wide exports.
// Every number comes from stored results through the pure calculation engine.
// Building requires reports.view; every export entry point requires reports.export
// and an explicit institution scope. The UI is never the security boundary.

import {
  can,
  canAccessInstitution
} from './permissions.js'
import {
  ALL_TEST_KEYS,
  ageFromBirthDate,
  bmiClassification,
  compareBmiMeasurements,
  formatScore,
  groupPerformance,
  marksForScale,
  parseNumber,
  performanceFromResults,
  round,
  TEST_KEYS
} from './calc.js'
import {
  buildAnnualComparison,
  comparisonEntityLabel,
  computeCollectiveBmiStats,
  resultMetrics
} from './analysis.js'
import {
  activeTestsFor,
  cancelledTestsFor,
  institutionName,
  listStudents,
  resultsForStudent,
  sectionName,
  studentName,
  studentSummary
} from './db.js'
import {
  makeT
} from './i18n.js'
import {
  EXPORT_SECTION
} from './export/constants.js'
import {
  buildExportFilename
} from './export/filename.js'
import {
  downloadExport
} from './export/service.js'
import {
  buildCsv,
  buildDocx,
  buildPdf,
  buildXlsx,
  downloadBytes,
  downloadCsv,
  downloadDocx,
  downloadPdf,
  downloadXlsx,
  DOCX_MIME,
  PDF_MIME,
  XLSX_MIME
} from './office.js'

const VIEW_ACTION = 'reports.view'
const EXPORT_ACTION = 'reports.export'

export function testLabel(key, lang) {
  const t = makeT(lang)
  const map = {
    hold: lang === 'ar' ? 'العمود القار' : lang === 'fr' ? 'Barre fixe (maintien)' : 'Static hold',
    forearm: lang === 'ar' ? 'Pump / Pompes — تمرين الضغط' : lang === 'fr' ? 'Pump / Pompes' : 'Pump / Push-ups',
    abs: lang === 'ar' ? 'تقوية عضلات البطن' : lang === 'fr' ? 'Renforcement abdominal' : 'Abdominal strength',
    navette: 'Navette 20m'
  }
  return map[key] || t('common.none')
}

export function classificationLabel(key, lang) {
  const t = makeT(lang)
  if (!key) return '—'
  return t(`hooper.${key}`)
}

export function statusLabel(status, lang) {
  const t = makeT(lang)
  if (status === 'present') return t('attendance.presentCount')
  if (status === 'absent') return t('attendance.absentCount')
  if (status === 'late') return t('attendance.lateCount')
  return status || '—'
}

export function reasonLabel(reason, lang) {
  const t = makeT(lang)
  const map = {
    permission: 'attendance.absencePermission',
    duty: 'attendance.absenceDuty',
    maladie: 'attendance.absenceMaladie',
    exempt: 'attendance.absenceExempt',
    ordinary: 'attendance.absenceOrdinary'
  }
  return reason ? t(map[reason] || 'common.none') : '—'
}

function barmeLabel(result) {
  if (!result || !result.barmeVersion) return '—'
  const system = result.barmeSystem === 'sur20' ? 'SUR20 ' : ''
  return `${system}v${result.barmeVersion}${result.barmeGender ? ` (${result.barmeGender})` : ''}`
}

// ---------------------------------------------------------------------------
// Authorization
// ---------------------------------------------------------------------------

function assertAuthorized(actor, institutionId, action, override = null) {
  if (!actor) throw new Error('forbidden: an authenticated actor is required')
  if (!can(actor, action)) throw new Error(`forbidden: ${action}`)
  if (!institutionId || !canAccessInstitution(actor, institutionId, override)) {
    throw new Error('forbidden: institution scope')
  }
}

function assertView(actor, institutionId, override = null) {
  // Pure legacy builders stay usable without an actor (unit tests, templates).
  // Every caller that has an actor is checked against the same rule as exports.
  if (!actor) return
  assertAuthorized(actor, institutionId, VIEW_ACTION, override)
}

function assertExport(actor, institutionId, override = null) {
  assertAuthorized(actor, institutionId, EXPORT_ACTION, override)
}

function assertStudentsInScope(students, institutionId) {
  const foreign = (students || []).find(student => !student || student.institutionId !== institutionId)
  if (foreign) throw new Error('forbidden: cross-institution student')
  return students || []
}

function reportSummaryOptions(options) {
  const result = {
    trainingYearId: options.trainingYearId || null,
    unknownYear: options.unknownYear || 'exclude'
  }
  if (options.cancelledTests) result.cancelledTests = options.cancelledTests
  if (options.activeTests) result.activeTests = options.activeTests
  return result
}

function sectionList(db, institutionId) {
  return (db.sections || []).filter(section => section && section.institutionId === institutionId)
}

function round4(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round((number + Number.EPSILON) * 10000) / 10000 : null
}

function describeNumbers(values) {
  const numbers = (values || [])
    .filter(value => value !== null && value !== undefined && value !== '')
    .map(Number)
    .filter(Number.isFinite)
  if (numbers.length === 0) return { count: 0, average: null, min: null, max: null }
  return {
    count: numbers.length,
    average: round4(numbers.reduce((sum, value) => sum + value, 0) / numbers.length),
    min: Math.min(...numbers),
    max: Math.max(...numbers)
  }
}

function dateSeries(rows, valueOf) {
  return (rows || [])
    .map(row => ({ date: row && row.date, value: row ? valueOf(row) : null }))
    .filter(point => point.date && point.value !== null && point.value !== undefined && Number.isFinite(Number(point.value)))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map(point => ({ date: point.date, value: round4(point.value) }))
}

function aggregatePointSeries(seriesArrays) {
  const byDate = new Map()
  for (const series of seriesArrays || []) {
    for (const point of series || []) {
      if (!point || !point.date || !Number.isFinite(Number(point.value))) continue
      const entry = byDate.get(point.date) || { date: point.date, values: [] }
      entry.values.push(Number(point.value))
      byDate.set(point.date, entry)
    }
  }
  return [...byDate.values()]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map(entry => ({
      date: entry.date,
      value: round4(entry.values.reduce((sum, value) => sum + value, 0) / entry.values.length)
    }))
}

function aggregateAttendance(seriesArrays) {
  const byDate = new Map()
  for (const series of seriesArrays || []) {
    for (const row of series || []) {
      if (!row || !row.date) continue
      const entry = byDate.get(row.date) || { date: row.date, present: 0, absent: 0, late: 0, total: 0 }
      for (const key of ['present', 'absent', 'late']) entry[key] += Number(row[key]) || 0
      entry.total += Number(row.total) || 0
      byDate.set(row.date, entry)
    }
  }
  return [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)))
}

function countCards(cards) {
  const completeCount = cards.filter(card => card && card.performance && card.performance.complete === true).length
  const denominator = cards.length
  return { completeCount, incompleteCount: denominator - completeCount, denominator }
}

function studentRef(card) {
  return {
    id: card.student.id,
    name: card.student.name,
    code: card.student.code,
    section: card.student.section
  }
}

// ---------------------------------------------------------------------------
// Individual report
// ---------------------------------------------------------------------------

export function buildStudentReport(db, student, lang, options = {}) {
  if (!student) return null
  assertView(options.actor, student.institutionId, options.override)

  const t = makeT(lang)
  const summary = studentSummary(db, student, reportSummaryOptions(options))
  const perf = summary.performance
  const section = sectionList(db, student.institutionId).find(item => item.id === student.sectionId)
  const institution = (db.institutions || []).find(item => item.id === student.institutionId)
  const cancelled = new Set(
    options.cancelledTests || cancelledTestsFor(db, student.institutionId, options.trainingYearId)
  )
  const active = new Set(options.activeTests || activeTestsFor(db, student.institutionId))
  const storedResults = resultsForStudent(db, student.id, options)

  const results = storedResults.map(r => ({
    testKey: r.testKey,
    test: testLabel(r.testKey, lang),
    raw: r.raw,
    score: r.score,
    mark: r.mark === undefined || r.mark === null ? r.score : r.mark,
    sur20Mark: r.mark === undefined || r.mark === null ? r.score : r.mark,
    unit: r.unit || null,
    comparison: r.comparison || null,
    warning: r.warning || null,
    date: r.date,
    barmeSystem: r.barmeSystem || null,
    barmeId: r.barmeId || null,
    barmeVersion: r.barmeVersion,
    barmeGender: r.barmeGender || null,
    barmeLabel: barmeLabel(r),
    excluded: Boolean(r.excluded),
    navette: r.navette || null
  }))

  const hooper = [...summary.hooper].reverse().map(h => ({
    date: h.date,
    sleep: h.sleep,
    fatigue: h.fatigue,
    pain: h.pain,
    stress: h.stress,
    total: h.total,
    classification: classificationLabel(h.classification, lang)
  }))

  const measurements = summary.measurements.map(m => ({
    date: m.date,
    weightKg: m.weightKg,
    heightCm: m.heightCm,
    bmi: m.bmi
  }))

  const attendance = summary.attendance.map(a => ({
    date: a.date,
    status: statusLabel(a.status, lang),
    rawStatus: a.status,
    reason: reasonLabel(a.absenceReason, lang),
    minutesLate: a.minutesLate || 0
  }))

  const scoreSeries = {}
  for (const key of ALL_TEST_KEYS) {
    scoreSeries[key] = storedResults
      .filter(r => r.testKey === key && !r.excluded && !cancelled.has(key) && active.has(key) && r.score !== null)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .map(r => ({ date: r.date, value: Number(r.score) }))
  }

  const hooperSeries = dateSeries([...summary.hooper].reverse(), row => row.total)
  const measurementSeries = {
    weightKg: dateSeries(summary.measurements, row => row.weightKg),
    heightCm: dateSeries(summary.measurements, row => row.heightCm),
    bmi: dateSeries(summary.measurements, row => row.bmi)
  }

  const byDate = new Map()
  for (const row of summary.attendance) {
    const entry = byDate.get(row.date) || { date: row.date, present: 0, absent: 0, late: 0, total: 0 }
    if (row.status === 'present' || row.status === 'absent' || row.status === 'late') entry[row.status] += 1
    entry.total += 1
    byDate.set(row.date, entry)
  }
  const attendanceSeries = [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)))
  const absenceSeries = attendanceSeries.map(row => ({ date: row.date, value: row.absent }))
  const attendanceCounts = {
    present: summary.attendance.filter(row => row.status === 'present').length,
    absent: summary.attendance.filter(row => row.status === 'absent').length,
    late: summary.attendance.filter(row => row.status === 'late').length,
    total: summary.attendance.length
  }
  const reasonTotals = new Map()
  for (const row of summary.attendance.filter(item => item.status === 'absent')) {
    const key = row.absenceReason || 'unknown'
    reasonTotals.set(key, (reasonTotals.get(key) || 0) + 1)
  }
  const absenceByReason = [...reasonTotals.entries()].map(([reason, count]) => ({
    reason,
    label: reasonLabel(reason, lang),
    count
  }))
  const absenceSegments = [
    { label: t('attendance.presentCount'), value: attendanceCounts.present, color: '#1f7a5c' },
    { label: t('attendance.absentCount'), value: attendanceCounts.absent, color: '#a8425a' },
    { label: t('attendance.lateCount'), value: attendanceCounts.late, color: '#c2703d' }
  ].filter(segment => segment.value > 0)

  const legacyUnknownYearCount = Number.isFinite(Number(summary.legacyUnknownYearCount))
    ? Number(summary.legacyUnknownYearCount)
    : (options.trainingYearId ? storedResults.filter(row => !row.trainingYearId).length : 0)

  return {
    generatedAt: new Date().toISOString(),
    lang,
    institution: institutionName(institution, lang) === '—' ? '' : institutionName(institution, lang),
    institutionId: student.institutionId,
    student: {
      id: student.id,
      name: studentName(student, lang),
      code: student.code,
      section: sectionName(section, lang),
      sectionId: student.sectionId,
      gender: student.gender === 'male' ? t('common.male') : t('common.female'),
      birthDate: student.birthDate || '—'
    },
    summary,
    performance: perf,
    results,
    hooper,
    measurements,
    attendance,
    notes: summary.notes.map(note => ({ at: note.at, author: note.authorName, text: note.text })),
    scoreSeries,
    hooperSeries,
    measurementSeries,
    attendanceSeries,
    absenceSeries,
    attendanceCounts,
    absenceByReason,
    absenceSegments,
    legacyUnknownYearCount,
    chartData: {
      scores: scoreSeries,
      hooper: hooperSeries,
      measurements: measurementSeries,
      attendance: attendanceSeries,
      absence: absenceSeries,
      absenceSegments
    },
    labels: {
      strengthAverage: t('students.strengthAvg'),
      navetteAverage: t('students.navetteAvg'),
      generalAverage: t('students.generalAvg'),
      incomplete: t('students.incomplete'),
      legacyUnknownYear: t('reports.legacyUnknownYear')
    }
  }
}

// ---------------------------------------------------------------------------
// Group report
// ---------------------------------------------------------------------------

export function buildGroupReport(db, students, lang, options = {}) {
  const t = makeT(lang)
  const list = students || []
  const institutionId = options.institutionId || list[0]?.institutionId || null
  assertView(options.actor, institutionId, options.override)
  if (institutionId) assertStudentsInScope(list, institutionId)
  const cards = list.map(student => buildStudentReport(db, student, lang, { ...options, actor: options.actor }))
  const group = groupPerformance(cards.map(card => card.performance))
  const counts = countCards(cards)
  const incompleteStudents = cards
    .filter(card => card.performance && card.performance.complete !== true)
    .map(studentRef)
  const legacyUnknownYearCount = cards.reduce(
    (sum, card) => sum + (Number(card.legacyUnknownYearCount) || 0), 0
  )

  return {
    generatedAt: new Date().toISOString(),
    lang,
    institutionId,
    students: cards,
    group: { ...group, ...counts },
    counts: { ...counts, studentsIncluded: cards.length, studentsExcluded: incompleteStudents.length },
    incompleteStudents,
    legacyUnknownYearCount,
    labels: {
      groupAverage: t('reports.groupAverage'),
      strengthAverage: t('students.strengthAvg'),
      navetteAverage: t('students.navetteAvg'),
      generalAverage: t('students.generalAvg'),
      incomplete: t('students.incomplete'),
      incompleteStudents: t('reports.incompleteStudents'),
      legacyUnknownYear: t('reports.legacyUnknownYear')
    }
  }
}

// ---------------------------------------------------------------------------
// Institution-wide report
// ---------------------------------------------------------------------------

export function buildInstitutionReport(db, institutionId, lang, options = {}) {
  const actor = options.actor
  // Unlike the two legacy builders, this one always requires an actor: an
  // institution-wide report must never be assembled from a forged ID.
  assertAuthorized(actor, institutionId, VIEW_ACTION, options.override)

  const t = makeT(lang)
  const institution = (db.institutions || []).find(item => item && item.id === institutionId)
  if (!institution) throw new Error('institution_not_found')

  const students = listStudents(db, institutionId, { includeArchived: options.includeArchived === true })
  assertStudentsInScope(students, institutionId)
  const sections = sectionList(db, institutionId)
  const cards = students.map(student => buildStudentReport(db, student, lang, {
    ...options,
    actor,
    institutionId
  }))

  const group = groupPerformance(cards.map(card => card.performance))
  const counts = countCards(cards)
  const incompleteStudents = cards
    .filter(card => card.performance && card.performance.complete !== true)
    .map(studentRef)
  const studentIndex = new Map(students.map(student => [student.id, student]))

  const sectionViews = sections.map(section => {
    const sectionCards = cards.filter(card => studentIndex.get(card.student.id)?.sectionId === section.id)
    const performance = groupPerformance(sectionCards.map(card => card.performance))
    const sectionCounts = countCards(sectionCards)
    return {
      id: section.id,
      name: sectionName(section, lang),
      studentCount: sectionCards.length,
      group: { ...performance, ...sectionCounts },
      ...sectionCounts
    }
  })

  const statistics = {
    strength: describeNumbers(cards.map(card => card.performance && card.performance.strengthAverage)),
    navette: describeNumbers(cards.map(card => card.performance && card.performance.navetteAverage)),
    general: describeNumbers(cards.map(card => card.performance && card.performance.generalAverage))
  }

  const measurementSeries = {
    weightKg: aggregatePointSeries(cards.map(card => card.measurementSeries && card.measurementSeries.weightKg)),
    heightCm: aggregatePointSeries(cards.map(card => card.measurementSeries && card.measurementSeries.heightCm)),
    bmi: aggregatePointSeries(cards.map(card => card.measurementSeries && card.measurementSeries.bmi))
  }
  const hooperSeries = aggregatePointSeries(cards.map(card => card.hooperSeries))
  const attendanceSeries = aggregateAttendance(cards.map(card => card.attendanceSeries))
  const absenceSegments = ['present', 'absent', 'late'].map((key, index) => ({
    label: t(['attendance.presentCount', 'attendance.absentCount', 'attendance.lateCount'][index]),
    value: cards.reduce((sum, card) => sum + ((card.attendanceCounts && card.attendanceCounts[key]) || 0), 0),
    color: ['#1f7a5c', '#a8425a', '#c2703d'][index]
  })).filter(segment => segment.value > 0)
  const reasonTotals = new Map()
  for (const card of cards) {
    for (const item of card.absenceByReason) {
      reasonTotals.set(item.label, (reasonTotals.get(item.label) || 0) + item.count)
    }
  }
  const absenceByReason = [...reasonTotals.entries()].map(([label, count]) => ({ label, count }))
  const legacyUnknownYearCount = cards.reduce(
    (sum, card) => sum + (Number(card.legacyUnknownYearCount) || 0), 0
  )

  const chartData = {
    sections: sectionViews.map(section => ({ label: section.name, value: section.group.generalAverage })),
    measurements: measurementSeries,
    hooper: hooperSeries,
    attendance: attendanceSeries,
    absence: attendanceSeries.map(row => ({ date: row.date, value: row.absent })),
    absenceSegments
  }

  const latestMeasurements = cards
    .filter(card => card.measurements.length > 0)
    .map(card => ({
      studentId: card.student.id,
      student: card.student.name,
      section: card.student.section,
      ...card.measurements[0]
    }))

  return {
    generatedAt: new Date().toISOString(),
    lang,
    institutionId,
    institution: institutionName(institution, lang),
    actorId: actor.id,
    sections: sectionViews,
    students: cards,
    group: { ...group, ...counts },
    counts: {
      ...counts,
      studentsIncluded: cards.length,
      studentsExcluded: incompleteStudents.length,
      sectionCount: sections.length
    },
    incompleteStudents,
    legacyUnknownYearCount,
    statistics,
    chartData,
    summaries: {
      measurements: {
        count: cards.reduce((sum, card) => sum + card.measurements.length, 0),
        latest: latestMeasurements,
        series: measurementSeries
      },
      bmi: {
        count: measurementSeries.bmi.length,
        latest: describeNumbers(latestMeasurements.map(row => row.bmi)),
        series: measurementSeries.bmi
      },
      hooper: {
        count: cards.reduce((sum, card) => sum + card.hooper.length, 0),
        latest: describeNumbers(cards.map(card => card.hooper[0] && card.hooper[0].total)),
        series: hooperSeries
      },
      absence: {
        counts: {
          present: absenceSegments.find(segment => segment.label === t('attendance.presentCount'))?.value || 0,
          absent: absenceSegments.find(segment => segment.label === t('attendance.absentCount'))?.value || 0,
          late: absenceSegments.find(segment => segment.label === t('attendance.lateCount'))?.value || 0,
          total: cards.reduce((sum, card) => sum + card.attendanceCounts.total, 0)
        },
        byReason: absenceByReason,
        series: attendanceSeries,
        segments: absenceSegments
      }
    },
    labels: {
      institutionWide: t('reports.institutionWide'),
      allInstitutionStudents: t('reports.allInstitutionStudents'),
      incompleteStudents: t('reports.incompleteStudents'),
      legacyUnknownYear: t('reports.legacyUnknownYear'),
      studentsIncluded: t('reports.studentsIncluded'),
      studentsExcluded: t('reports.studentsExcluded'),
      sections: t('reports.sections'),
      institutionSummary: t('reports.institutionSummary'),
      measurementCharts: t('reports.measurementCharts'),
      hooperChart: t('reports.hooperChart'),
      absenceChart: t('reports.absenceChart'),
      incomplete: t('students.incomplete')
    }
  }
}

// ---------------------------------------------------------------------------
// Spreadsheet / document projections
// ---------------------------------------------------------------------------

function safeFile(name) {
  return String(name || 'report').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-').slice(0, 60)
}

export function studentXlsxSheets(report) {
  const t = makeT(report.lang)
  const p = report.performance
  const identityRows = [
    [t('students.studentCard')],
    [t('common.name'), report.student.name],
    [t('students.studentCode'), report.student.code],
    [t('common.section'), report.student.section],
    [t('common.gender'), report.student.gender],
    [t('students.birthDate'), report.student.birthDate],
    [t('common.institution'), report.institution],
    [t('reports.generatedAt'), report.generatedAt.slice(0, 10)],
    [t('reports.legacyUnknownYear'), report.legacyUnknownYearCount],
    [],
    [t('reports.overview')],
    [t('students.strengthAvg'), formatScore(p.strengthAverage)],
    [t('students.navetteAvg'), formatScore(p.navetteAverage)],
    [t('students.generalAvg'), p.generalAverage === null ? t('students.incomplete') : formatScore(p.generalAverage)],
    [t('students.completedStrength'), `${p.strengthCount}/${p.activeStrengthCount ?? p.completedStrength.length}`],
    []
  ]

  const resultHeader = [t('common.date'), t('nav.tests'), t('students.rawResult'), t('students.assignedScore'), t('results.mark'), t('results.warning'), t('results.barmeVersion')]
  const resultRows = report.results.map(r => [r.date, r.test, r.raw, r.score === null ? t('tests.unscored') : r.score, r.mark ?? '—', r.warning || '—', r.barmeLabel])

  const hooperHeader = [t('common.date'), t('hooper.sleep'), t('hooper.fatigue'), t('hooper.pain'), t('hooper.stress'), t('hooper.total'), t('hooper.classification')]
  const hooperRows = report.hooper.map(h => [h.date, h.sleep, h.fatigue, h.pain, h.stress, h.total, h.classification])

  const measureHeader = [t('common.date'), t('measurements.weight'), t('measurements.height'), t('measurements.bmi')]
  const measureRows = report.measurements.map(m => [m.date, m.weightKg, m.heightCm, m.bmi])

  const attendanceHeader = [t('common.date'), t('attendance.status'), t('attendance.reason'), t('attendance.minutesLate')]
  const attendanceRows = report.attendance.map(a => [a.date, a.status, a.reason, a.minutesLate])

  const notesHeader = [t('common.date'), t('common.by'), t('common.notes')]
  const notesRows = report.notes.map(note => [note.at.slice(0, 10), note.author, note.text])

  const rows = [
    ...identityRows,
    [t('reports.testScores')],
    resultHeader,
    ...resultRows,
    [],
    [t('reports.hooperHistory')],
    hooperHeader,
    ...hooperRows,
    [],
    [t('reports.measurementHistory')],
    measureHeader,
    ...measureRows,
    [],
    [t('reports.attendanceHistory')],
    attendanceHeader,
    ...attendanceRows,
    [],
    [t('students.notesHistory')],
    notesHeader,
    ...notesRows
  ]

  return [{
    name: t('reports.individualReport'),
    rows,
    headerRows: 0,
    titleRows: 1,
    widths: [22, 24, 18, 18, 18, 18, 18],
    rtl: report.lang === 'ar'
  }]
}

export function groupXlsxSheets(report) {
  const t = makeT(report.lang)
  const summaryHeader = [
    t('common.name'), t('students.studentCode'), t('common.section'), t('students.strengthAvg'),
    t('students.navetteAvg'), t('students.generalAvg'), t('students.completedStrength'),
    t('students.incomplete'), 'completeCount', 'incompleteCount', 'denominator'
  ]
  const summaryRows = report.students.map(studentCard => {
    const p = studentCard.performance
    return [
      studentCard.student.name,
      studentCard.student.code,
      studentCard.student.section,
      formatScore(p.strengthAverage),
      formatScore(p.navetteAverage),
      p.generalAverage === null ? t('students.incomplete') : formatScore(p.generalAverage),
      `${p.strengthCount}/${p.activeStrengthCount ?? p.completedStrength.length}`,
      p.complete === true ? t('common.no') : t('common.yes'),
      p.complete === true ? 1 : 0,
      p.complete === true ? 0 : 1,
      1
    ]
  })

  const resultHeader = [t('common.name'), t('common.date'), t('nav.tests'), t('students.rawResult'), t('students.assignedScore'), t('results.barmeVersion')]
  const resultRows = []
  for (const card of report.students) {
    for (const result of card.results) {
      resultRows.push([card.student.name, result.date, result.test, result.raw, result.score === null ? t('tests.unscored') : result.score, result.barmeLabel])
    }
  }

  return [
    {
      name: t('reports.groupReport'),
      rows: [
        [t('reports.groupReport')],
        [t('reports.generatedAt'), report.generatedAt.slice(0, 10)],
        [t('reports.studentsIncluded'), report.students.length],
        [t('reports.incompleteStudents'), report.group.incompleteCount],
        [t('reports.legacyUnknownYear'), report.legacyUnknownYearCount],
        [],
        [t('reports.groupAverage')],
        [t('students.strengthAvg'), formatScore(report.group.strengthAverage)],
        [t('students.navetteAvg'), formatScore(report.group.navetteAverage)],
        [t('students.generalAvg'), formatScore(report.group.generalAverage)],
        ['completeCount', report.group.completeCount],
        ['incompleteCount', report.group.incompleteCount],
        ['denominator', report.group.denominator],
        [],
        summaryHeader,
        ...summaryRows
      ],
      titleRows: 1,
      widths: [26, 16, 18, 16, 16, 16, 18],
      rtl: report.lang === 'ar'
    },
    {
      name: t('reports.testScores'),
      rows: [resultHeader, ...resultRows],
      headerRows: 1,
      widths: [26, 14, 24, 14, 16, 18],
      rtl: report.lang === 'ar'
    }
  ]
}

export function institutionXlsxSheets(report) {
  const t = makeT(report.lang)
  const sectionHeader = [
    t('common.name'), t('reports.studentsIncluded'), t('students.strengthAvg'),
    t('students.navetteAvg'), t('students.generalAvg'), 'completeCount', 'incompleteCount', 'denominator'
  ]
  const sectionRows = report.sections.map(section => [
    section.name,
    section.studentCount,
    formatScore(section.group.strengthAverage),
    formatScore(section.group.navetteAverage),
    formatScore(section.group.generalAverage),
    section.group.completeCount,
    section.group.incompleteCount,
    section.group.denominator
  ])
  const studentHeader = [
    t('common.name'), t('students.studentCode'), t('common.section'), t('students.strengthAvg'),
    t('students.navetteAvg'), t('students.generalAvg'), t('students.incomplete'),
    t('reports.legacyUnknownYear')
  ]
  const studentRows = report.students.map(card => [
    card.student.name,
    card.student.code,
    card.student.section,
    formatScore(card.performance.strengthAverage),
    formatScore(card.performance.navetteAverage),
    formatScore(card.performance.generalAverage),
    card.performance.complete === true ? t('common.no') : t('common.yes'),
    card.legacyUnknownYearCount
  ])
  const chartRows = [
    [t('reports.measurementCharts')],
    [t('common.date'), t('measurements.weight'), t('measurements.height'), t('measurements.bmi')],
    ...report.chartData.measurements.bmi.map((point, index) => [
      point.date,
      report.chartData.measurements.weightKg[index]?.value ?? '—',
      report.chartData.measurements.heightCm[index]?.value ?? '—',
      point.value
    ]),
    [],
    [t('reports.hooperChart')],
    [t('common.date'), t('hooper.total')],
    ...report.chartData.hooper.map(point => [point.date, point.value]),
    [],
    [t('reports.absenceChart')],
    [t('common.date'), t('attendance.presentCount'), t('attendance.absentCount'), t('attendance.lateCount'), t('common.total')],
    ...report.chartData.attendance.map(row => [row.date, row.present, row.absent, row.late, row.total])
  ]

  return [
    {
      name: t('reports.institutionSummary'),
      rows: [
        [t('reports.institutionWide')],
        [t('common.institution'), report.institution],
        [t('reports.generatedAt'), report.generatedAt.slice(0, 10)],
        [t('reports.studentsIncluded'), report.counts.studentsIncluded],
        [t('reports.studentsExcluded'), report.counts.studentsExcluded],
        [t('reports.incompleteStudents'), report.counts.incompleteCount],
        [t('reports.legacyUnknownYear'), report.legacyUnknownYearCount],
        [],
        [t('reports.institutionSummary')],
        [t('students.strengthAvg'), formatScore(report.group.strengthAverage)],
        [t('students.navetteAvg'), formatScore(report.group.navetteAverage)],
        [t('students.generalAvg'), formatScore(report.group.generalAverage)],
        ['completeCount', report.group.completeCount],
        ['incompleteCount', report.group.incompleteCount],
        ['denominator', report.group.denominator],
        [],
        [t('reports.sections')],
        sectionHeader,
        ...sectionRows
      ],
      titleRows: 1,
      widths: [26, 18, 18, 18, 18, 16, 16, 16],
      rtl: report.lang === 'ar'
    },
    {
      name: t('reports.allInstitutionStudents'),
      rows: [studentHeader, ...studentRows],
      headerRows: 1,
      widths: [26, 16, 18, 16, 16, 16, 14, 18],
      rtl: report.lang === 'ar'
    },
    {
      name: t('reports.charts'),
      rows: chartRows,
      titleRows: 1,
      widths: [22, 18, 18, 18, 18],
      rtl: report.lang === 'ar'
    }
  ]
}

export function studentDocx(report) {
  const t = makeT(report.lang)
  const p = report.performance
  return {
    title: t('reports.individualReport'),
    subtitle: `${report.student.name} — ${report.student.code}`,
    blocks: [
      { type: 'heading', level: 1, text: t('students.identity') },
      { type: 'table', headers: [t('common.name'), t('common.section'), t('common.gender'), t('common.institution')], rows: [[report.student.name, report.student.section, report.student.gender, report.institution]] },
      { type: 'paragraph', text: `${t('students.studentCode')}: ${report.student.code} — ${t('students.birthDate')}: ${report.student.birthDate}` },
      { type: 'heading', level: 1, text: t('reports.overview') },
      { type: 'table', headers: [t('students.strengthAvg'), t('students.navetteAvg'), t('students.generalAvg'), t('reports.legacyUnknownYear')], rows: [[formatScore(p.strengthAverage), formatScore(p.navetteAverage), p.generalAverage === null ? t('students.incomplete') : formatScore(p.generalAverage), report.legacyUnknownYearCount]] },
      { type: 'heading', level: 1, text: t('reports.testScores') },
      { type: 'table', headers: [t('common.date'), t('nav.tests'), t('students.rawResult'), t('students.assignedScore'), t('results.mark'), t('results.barmeVersion')], rows: report.results.map(result => [result.date, result.test, result.raw, result.score === null ? t('tests.unscored') : result.score, result.mark ?? '—', result.barmeLabel]) },
      { type: 'heading', level: 1, text: t('reports.hooperHistory') },
      { type: 'table', headers: [t('common.date'), t('hooper.total'), t('hooper.classification')], rows: report.hooper.map(row => [row.date, row.total, row.classification]) },
      { type: 'heading', level: 1, text: t('reports.measurementHistory') },
      { type: 'table', headers: [t('common.date'), t('measurements.weight'), t('measurements.height'), t('measurements.bmi')], rows: report.measurements.map(row => [row.date, row.weightKg, row.heightCm, row.bmi]) },
      { type: 'heading', level: 1, text: t('reports.attendanceHistory') },
      { type: 'table', headers: [t('common.date'), t('attendance.status'), t('attendance.reason'), t('attendance.minutesLate')], rows: report.attendance.map(row => [row.date, row.status, row.reason, row.minutesLate]) },
      { type: 'heading', level: 1, text: t('students.notesHistory') },
      { type: 'table', headers: [t('common.date'), t('common.by'), t('common.notes')], rows: report.notes.map(note => [note.at.slice(0, 10), note.author, note.text]) },
      { type: 'small', text: `${t('reports.generatedAt')}: ${report.generatedAt.slice(0, 10)} — ${t('measurements.bmiNote')}` }
    ]
  }
}

export function groupDocx(report) {
  const t = makeT(report.lang)
  return {
    title: t('reports.groupReport'),
    subtitle: `${t('reports.studentsIncluded')}: ${report.students.length}`,
    blocks: [
      { type: 'table', headers: ['completeCount', 'incompleteCount', 'denominator', t('reports.legacyUnknownYear')], rows: [[report.group.completeCount, report.group.incompleteCount, report.group.denominator, report.legacyUnknownYearCount]] },
      { type: 'heading', level: 1, text: t('reports.groupAverage') },
      { type: 'table', headers: [t('students.strengthAvg'), t('students.navetteAvg'), t('students.generalAvg')], rows: [[formatScore(report.group.strengthAverage), formatScore(report.group.navetteAverage), formatScore(report.group.generalAverage)]] },
      { type: 'heading', level: 1, text: t('reports.studentCards') },
      ...report.students.flatMap(card => [
        { type: 'heading', level: 2, text: `${card.student.name} — ${card.student.code}` },
        { type: 'table', headers: [t('students.strengthAvg'), t('students.navetteAvg'), t('students.generalAvg'), t('students.incomplete')], rows: [[formatScore(card.performance.strengthAverage), formatScore(card.performance.navetteAverage), card.performance.generalAverage === null ? t('students.incomplete') : formatScore(card.performance.generalAverage), card.performance.complete === true ? t('common.no') : t('common.yes')]] },
        { type: 'table', headers: [t('nav.tests'), t('students.rawResult'), t('students.assignedScore'), t('results.barmeVersion')], rows: card.results.map(result => [result.test, result.raw, result.score === null ? t('tests.unscored') : result.score, result.barmeLabel]) }
      ]),
      { type: 'small', text: `${t('reports.generatedAt')}: ${report.generatedAt.slice(0, 10)}` }
    ]
  }
}

export function institutionDocx(report) {
  const t = makeT(report.lang)
  return {
    title: t('reports.institutionWide'),
    subtitle: `${report.institution} — ${t('reports.generatedAt')}: ${report.generatedAt.slice(0, 10)}`,
    rtl: report.lang === 'ar',
    blocks: [
      { type: 'heading', level: 1, text: t('reports.institutionSummary') },
      { type: 'table', headers: [t('reports.studentsIncluded'), t('reports.studentsExcluded'), t('reports.sections'), t('reports.legacyUnknownYear')], rows: [[report.counts.studentsIncluded, report.counts.studentsExcluded, report.counts.sectionCount, report.legacyUnknownYearCount]] },
      { type: 'table', headers: [t('students.strengthAvg'), t('students.navetteAvg'), t('students.generalAvg')], rows: [[formatScore(report.group.strengthAverage), formatScore(report.group.navetteAverage), formatScore(report.group.generalAverage)]] },
      { type: 'table', headers: ['completeCount', 'incompleteCount', 'denominator'], rows: [[report.group.completeCount, report.group.incompleteCount, report.group.denominator]] },
      { type: 'heading', level: 1, text: t('reports.sections') },
      { type: 'table', headers: [t('common.name'), t('reports.studentsIncluded'), t('students.strengthAvg'), t('students.navetteAvg'), t('students.generalAvg')], rows: report.sections.map(section => [section.name, section.studentCount, formatScore(section.group.strengthAverage), formatScore(section.group.navetteAverage), formatScore(section.group.generalAverage)]) },
      { type: 'heading', level: 1, text: t('reports.allInstitutionStudents') },
      { type: 'table', headers: [t('common.name'), t('students.studentCode'), t('common.section'), t('students.generalAvg'), t('students.incomplete')], rows: report.students.map(card => [card.student.name, card.student.code, card.student.section, formatScore(card.performance.generalAverage), card.performance.complete === true ? t('common.no') : t('common.yes')]) },
      { type: 'heading', level: 1, text: t('reports.measurementCharts') },
      { type: 'table', headers: [t('common.date'), t('measurements.weight'), t('measurements.height'), t('measurements.bmi')], rows: report.chartData.measurements.bmi.map((point, index) => [point.date, report.chartData.measurements.weightKg[index]?.value ?? '—', report.chartData.measurements.heightCm[index]?.value ?? '—', point.value]) },
      { type: 'heading', level: 1, text: t('reports.hooperChart') },
      { type: 'table', headers: [t('common.date'), t('hooper.total')], rows: report.chartData.hooper.map(point => [point.date, point.value]) },
      { type: 'heading', level: 1, text: t('reports.absenceChart') },
      { type: 'table', headers: [t('common.date'), t('attendance.presentCount'), t('attendance.absentCount'), t('attendance.lateCount'), t('common.total')], rows: report.chartData.attendance.map(row => [row.date, row.present, row.absent, row.late, row.total]) },
      { type: 'small', text: `${t('reports.generatedAt')}: ${report.generatedAt.slice(0, 10)} — ${t('measurements.bmiNote')}` }
    ]
  }
}

// ---------------------------------------------------------------------------
// Export entry points (authorization is mandatory)
// ---------------------------------------------------------------------------

async function downloadPdfDoc(doc, filename, lang, options = {}) {
  return downloadPdf(doc.blocks, filename, {
    title: doc.title,
    subtitle: doc.subtitle || '',
    lang,
    rtl: doc.rtl !== undefined ? doc.rtl : lang === 'ar',
    generatedAt: options.generatedAt,
    logoDataUrl: options.logoDataUrl
  })
}

export async function exportStudentXlsx(db, student, lang, options = {}) {
  assertExport(options.actor, student && student.institutionId, options.override)
  assertStudentsInScope([student], student.institutionId)
  const report = buildStudentReport(db, student, lang, options)
  return downloadXlsx(studentXlsxSheets(report), buildExportFilename({
    section: EXPORT_SECTION.student,
    data: student.code || 'STUDENT',
    institution: report.institution,
    date: report.generatedAt.slice(0, 10),
    format: 'xlsx'
  }))
}

export async function exportStudentDocx(db, student, lang, options = {}) {
  assertExport(options.actor, student && student.institutionId, options.override)
  assertStudentsInScope([student], student.institutionId)
  const report = buildStudentReport(db, student, lang, options)
  return downloadDocx(studentDocx(report), buildExportFilename({
    section: EXPORT_SECTION.student,
    data: student.code || 'STUDENT',
    institution: report.institution,
    date: report.generatedAt.slice(0, 10),
    format: 'docx'
  }))
}

export async function exportStudentPdf(db, student, lang, options = {}) {
  assertExport(options.actor, student && student.institutionId, options.override)
  assertStudentsInScope([student], student.institutionId)
  const report = buildStudentReport(db, student, lang, options)
  const doc = studentDocx(report)
  return downloadPdfDoc(doc, buildExportFilename({
    section: EXPORT_SECTION.student,
    data: student.code || 'STUDENT',
    institution: report.institution,
    date: report.generatedAt.slice(0, 10),
    format: 'pdf'
  }), report.lang, options)
}

export function exportStudentCsv(db, student, lang, options = {}) {
  assertExport(options.actor, student && student.institutionId, options.override)
  assertStudentsInScope([student], student.institutionId)
  const report = buildStudentReport(db, student, lang, options)
  const t = makeT(lang)
  const rows = [
    [t('common.name'), report.student.name],
    [t('students.studentCode'), report.student.code],
    [t('students.strengthAvg'), formatScore(report.performance.strengthAverage)],
    [t('students.navetteAvg'), formatScore(report.performance.navetteAverage)],
    [t('students.generalAvg'), formatScore(report.performance.generalAverage)],
    [t('reports.legacyUnknownYear'), report.legacyUnknownYearCount],
    [],
    [t('common.date'), t('nav.tests'), t('students.rawResult'), t('students.assignedScore'), t('results.mark'), t('results.barmeVersion')],
    ...report.results.map(result => [result.date, result.test, result.raw, result.score, result.mark ?? '—', result.barmeLabel])
  ]
  return downloadCsv(rows, buildExportFilename({
    section: EXPORT_SECTION.student,
    data: student.code || 'STUDENT',
    institution: report.institution,
    date: report.generatedAt.slice(0, 10),
    format: 'csv'
  }))
}

function groupExportScope(students, options) {
  const list = students || []
  const institutionId = options.institutionId || list[0]?.institutionId || null
  assertExport(options.actor, institutionId, options.override)
  assertStudentsInScope(list, institutionId)
  return institutionId
}

export async function exportGroupXlsx(db, students, lang, options = {}) {
  groupExportScope(students, options)
  const report = buildGroupReport(db, students, lang, options)
  return downloadXlsx(groupXlsxSheets(report), buildExportFilename({
    section: EXPORT_SECTION.groupReport,
    data: 'GROUP',
    institution: report.institution || '',
    date: report.generatedAt.slice(0, 10),
    format: 'xlsx'
  }))
}

export async function exportGroupDocx(db, students, lang, options = {}) {
  groupExportScope(students, options)
  const report = buildGroupReport(db, students, lang, options)
  return downloadDocx(groupDocx(report), buildExportFilename({
    section: EXPORT_SECTION.groupReport,
    data: 'GROUP',
    institution: report.institution || '',
    date: report.generatedAt.slice(0, 10),
    format: 'docx'
  }))
}

export async function exportGroupPdf(db, students, lang, options = {}) {
  groupExportScope(students, options)
  const report = buildGroupReport(db, students, lang, options)
  const doc = groupDocx(report)
  return downloadPdfDoc(doc, buildExportFilename({
    section: EXPORT_SECTION.groupReport,
    data: 'GROUP',
    institution: report.institution || '',
    date: report.generatedAt.slice(0, 10),
    format: 'pdf'
  }), report.lang, options)
}

export function exportGroupCsv(db, students, lang, options = {}) {
  groupExportScope(students, options)
  const report = buildGroupReport(db, students, lang, options)
  const t = makeT(lang)
  const rows = [
    [t('common.name'), t('students.studentCode'), t('students.strengthAvg'), t('students.navetteAvg'), t('students.generalAvg'), t('students.incomplete')],
    ...report.students.map(card => [
      card.student.name,
      card.student.code,
      formatScore(card.performance.strengthAverage),
      formatScore(card.performance.navetteAverage),
      formatScore(card.performance.generalAverage),
      card.performance.complete === true ? t('common.no') : t('common.yes')
    ]),
    [],
    ['completeCount', report.group.completeCount],
    ['incompleteCount', report.group.incompleteCount],
    ['denominator', report.group.denominator],
    [t('reports.legacyUnknownYear'), report.legacyUnknownYearCount]
  ]
  return downloadCsv(rows, buildExportFilename({
    section: EXPORT_SECTION.groupReport,
    data: 'GROUP',
    institution: report.institution || '',
    date: report.generatedAt.slice(0, 10),
    format: 'csv'
  }))
}

function institutionExportReport(db, institutionId, lang, options) {
  assertExport(options.actor, institutionId, options.override)
  return buildInstitutionReport(db, institutionId, lang, options)
}

export async function exportInstitutionXlsx(db, institutionId, lang, options = {}) {
  const report = institutionExportReport(db, institutionId, lang, options)
  return downloadXlsx(institutionXlsxSheets(report), buildExportFilename({
    section: EXPORT_SECTION.institutionReport,
    data: 'INSTITUTION',
    institution: report.institution,
    date: report.generatedAt.slice(0, 10),
    format: 'xlsx'
  }))
}

export async function exportInstitutionDocx(db, institutionId, lang, options = {}) {
  const report = institutionExportReport(db, institutionId, lang, options)
  return downloadDocx(institutionDocx(report), buildExportFilename({
    section: EXPORT_SECTION.institutionReport,
    data: 'INSTITUTION',
    institution: report.institution,
    date: report.generatedAt.slice(0, 10),
    format: 'docx'
  }))
}

export async function exportInstitutionPdf(db, institutionId, lang, options = {}) {
  const report = institutionExportReport(db, institutionId, lang, options)
  const doc = institutionDocx(report)
  return downloadPdfDoc(doc, buildExportFilename({
    section: EXPORT_SECTION.institutionReport,
    data: 'INSTITUTION',
    institution: report.institution,
    date: report.generatedAt.slice(0, 10),
    format: 'pdf'
  }), report.lang, options)
}

export function exportInstitutionCsv(db, institutionId, lang, options = {}) {
  const report = institutionExportReport(db, institutionId, lang, options)
  const t = makeT(lang)
  const rows = [
    [t('reports.institutionWide'), report.institution],
    [t('reports.generatedAt'), report.generatedAt.slice(0, 10)],
    [t('reports.studentsIncluded'), report.counts.studentsIncluded],
    [t('reports.studentsExcluded'), report.counts.studentsExcluded],
    [t('reports.legacyUnknownYear'), report.legacyUnknownYearCount],
    ['completeCount', report.group.completeCount],
    ['incompleteCount', report.group.incompleteCount],
    ['denominator', report.group.denominator],
    [],
    [t('common.name'), t('students.studentCode'), t('common.section'), t('students.strengthAvg'), t('students.navetteAvg'), t('students.generalAvg'), t('students.incomplete')],
    ...report.students.map(card => [
      card.student.name,
      card.student.code,
      card.student.section,
      formatScore(card.performance.strengthAverage),
      formatScore(card.performance.navetteAverage),
      formatScore(card.performance.generalAverage),
      card.performance.complete === true ? t('common.no') : t('common.yes')
    ])
  ]
  return downloadCsv(rows, buildExportFilename({
    section: EXPORT_SECTION.institutionReport,
    data: 'INSTITUTION',
    institution: report.institution,
    date: report.generatedAt.slice(0, 10),
    format: 'csv'
  }))
}

/**
 * Authorized results export. The filter is re-applied here from the database,
 * so the page cannot export rows outside its institution even if it builds a
 * different table for display.
 */
export function buildResultsExport(db, options = {}) {
  const institutionId = options.institutionId
  if (!institutionId) throw new Error('institution_required')
  assertExport(options.actor, institutionId, options.override)
  const lang = options.lang || 'fr'
  const t = makeT(lang)
  const students = listStudents(db, institutionId).filter(student => {
    if (options.sectionId && student.sectionId !== options.sectionId) return false
    if (options.studentId && student.id !== options.studentId) return false
    return true
  })
  const allowed = new Set(students.map(student => student.id))
  const results = (db.results || [])
    .filter(result =>
      result.institutionId === institutionId &&
      allowed.has(result.studentId) &&
      (!options.testKey || result.testKey === options.testKey) &&
      (!options.trainingYearId || result.trainingYearId === options.trainingYearId)
    )
    .sort((a, b) => `${b.date || ''}|${b.recordedAt || ''}`.localeCompare(`${a.date || ''}|${a.recordedAt || ''}`))
  const definitions = new Map(
    (db.tests || []).filter(test => test.institutionId === institutionId).map(test => [test.key, test])
  )
  const headers = [
    t('students.studentCode'),
    t('common.name'),
    t('common.section'),
    t('common.date'),
    t('nav.tests'),
    t('students.rawResult'),
    t('common.unit'),
    t('students.assignedScore'),
    t('results.mark'),
    t('analysis.speedKmh'),
    t('analysis.speedMs'),
    t('analysis.repsPerSecond'),
    t('results.warning'),
    t('results.barmeVersion'),
    t('common.status')
  ]
  const rows = results.map(result => {
    const student = students.find(item => item.id === result.studentId)
    const section = (db.sections || []).find(item => item.id === student?.sectionId)
    const metrics = resultMetrics(result, definitions.get(result.testKey))
    const status = result.status || (result.excluded ? 'exempt' : 'performed')
    return [
      student?.code || '',
      student ? studentName(student, lang) : '',
      section ? sectionName(section, lang) : '',
      result.date || '',
      testLabel(result.testKey, lang),
      result.raw === null || result.raw === undefined ? '' : result.raw,
      metrics?.unit || '',
      formatScore(result.score),
      result.mark === null || result.mark === undefined ? '' : result.mark,
      metrics?.conversion?.speedKmh ?? '',
      metrics?.conversion?.speedMs ?? '',
      metrics?.conversion?.repetitionsPerSecond ?? '',
      result.warning || '',
      result.barmeVersion ? `SUR20 v${result.barmeVersion} (${result.barmeGender || '-'})` : '',
      t(status === 'exempt' ? 'results.markExempt' : status === 'pending' ? 'results.markPending' : 'results.markPerformed')
    ]
  })
  return { headers, rows, count: rows.length, filename: `resultats-${todayFileStamp()}.xlsx` }
}

export async function exportResultsXlsx(db, options = {}) {
  const built = buildResultsExport(db, options)
  const lang = options.lang || 'fr'
  return downloadXlsx([{
    name: makeT(lang)('results.title'),
    rows: [built.headers, ...built.rows],
    headerRows: 1,
    widths: [16, 24, 18, 14, 24, 14, 12, 16, 12, 14, 14, 16, 18, 20, 14],
    rtl: lang === 'ar'
  }], built.filename)
}

export function exportResultsCsv(db, options = {}) {
  const built = buildResultsExport(db, options)
  return downloadCsv([built.headers, ...built.rows], built.filename.replace(/\.xlsx$/i, '.csv'))
}

export async function exportResultsPdf(db, options = {}) {
  const built = buildResultsExport(db, options)
  return downloadPdf({
    title: built.title,
    subtitle: built.subtitle || '',
    blocks: [{ type: 'table', headers: built.headers, rows: built.rows }],
    lang: options.lang,
    rtl: String(options.lang || '').toLowerCase() === 'ar',
    landscape: true
  }, built.filename.replace(/\.xlsx$/i, '.pdf'))
}

export async function exportResultsDocx(db, options = {}) {
  const built = buildResultsExport(db, options)
  return downloadDocx({
    title: built.title,
    subtitle: built.subtitle || '',
    blocks: [{ type: 'table', headers: built.headers, rows: built.rows }],
    rtl: String(options.lang || '').toLowerCase() === 'ar',
    landscape: true
  }, built.filename.replace(/\.xlsx$/i, '.docx'))
}

/**
 * Annual comparison export. It uses the same comparison engine as the screen
 * and includes both period counts and the paired-student counts.
 */
export function buildComparisonExport(db, options = {}) {
  const institutionId = options.institutionId
  if (!institutionId) throw new Error('institution_required')
  assertExport(options.actor, institutionId, options.override)
  const lang = options.lang || 'fr'
  const t = makeT(lang)
  const comparison = buildAnnualComparison(db, institutionId, options)
  if (!comparison.ok) throw new Error(comparison.error)
  const headers = [
    t('comparison.entity'),
    t('nav.tests'),
    t('comparison.countA'),
    t('comparison.countB'),
    t('comparison.paired'),
    t('comparison.meanA'),
    t('comparison.meanB'),
    t('comparison.delta'),
    t('comparison.missingA'),
    t('comparison.missingB'),
    t('comparison.unitA'),
    t('comparison.unitB'),
    t('comparison.meanRawA'),
    t('comparison.meanRawB'),
    t('comparison.deltaRaw')
  ]
  const rows = []
  for (const entry of comparison.entities) {
    const entityLabel = entry.entity.section
      ? sectionName(entry.entity.section, lang)
      : comparisonEntityLabel(comparison.level, lang)
    for (const test of entry.tests) {
      rows.push([
        entityLabel,
        testLabel(test.testKey, lang),
        test.countA,
        test.countB,
        test.pairedCount,
        formatScore(test.meanScoreA),
        formatScore(test.meanScoreB),
        test.deltaScore === null ? '' : formatScore(test.deltaScore),
        test.missingA,
        test.missingB,
        test.unitA || '',
        test.unitB || '',
        test.rawComparable ? formatScore(test.meanRawA) : t('comparison.rawNotCompared'),
        test.rawComparable ? formatScore(test.meanRawB) : t('comparison.rawNotCompared'),
        test.rawComparable && test.deltaRaw !== null ? formatScore(test.deltaRaw) : ''
      ])
    }
    rows.push([
      entityLabel,
      t('comparison.generalAverage'),
      entry.overall.completeA ? entry.studentsCount : 0,
      entry.overall.completeB ? entry.studentsCount : 0,
      '',
      formatScore(entry.overall.generalAverageA),
      formatScore(entry.overall.generalAverageB),
      entry.overall.generalAverageA !== null && entry.overall.generalAverageB !== null
        ? formatScore(entry.overall.generalAverageB - entry.overall.generalAverageA)
        : '',
      '',
      '',
      '',
      '',
      '',
      '',
      ''
    ])
  }
  return {
    comparison,
    headers,
    rows,
    filename: `comparaison-annuelle-${todayFileStamp()}.xlsx`
  }
}

export async function exportComparisonXlsx(db, options = {}) {
  const built = buildComparisonExport(db, options)
  const lang = options.lang || 'fr'
  const meta = [
    [makeT(lang)('comparison.title')],
    [makeT(lang)('comparison.periodA'), built.comparison.periodA.from, built.comparison.periodA.to],
    [makeT(lang)('comparison.periodB'), built.comparison.periodB.from, built.comparison.periodB.to],
    [makeT(lang)('comparison.studentsCount'), built.comparison.studentsCount],
    [makeT(lang)('comparison.pairedStudents'), built.comparison.pairedStudents],
    []
  ]
  return downloadXlsx([{
    name: makeT(lang)('comparison.title'),
    rows: [...meta, built.headers, ...built.rows],
    headerRows: 1,
    widths: [22, 24, 12, 12, 12, 14, 14, 14, 12, 12, 12, 12, 14, 14, 14],
    rtl: lang === 'ar'
  }], built.filename)
}

export function exportComparisonCsv(db, options = {}) {
  const built = buildComparisonExport(db, options)
  return downloadCsv([built.headers, ...built.rows], built.filename.replace(/\.xlsx$/i, '.csv'))
}

export async function exportComparisonPdf(db, options = {}) {
  const built = buildComparisonExport(db, options)
  return downloadPdf({
    title: built.title,
    subtitle: built.subtitle || '',
    blocks: [{ type: 'table', headers: built.headers, rows: built.rows }],
    lang: options.lang,
    rtl: String(options.lang || '').toLowerCase() === 'ar',
    landscape: true
  }, built.filename.replace(/\.xlsx$/i, '.pdf'))
}

export async function exportComparisonDocx(db, options = {}) {
  const built = buildComparisonExport(db, options)
  return downloadDocx({
    title: built.title,
    subtitle: built.subtitle || '',
    blocks: [{ type: 'table', headers: built.headers, rows: built.rows }],
    rtl: String(options.lang || '').toLowerCase() === 'ar',
    landscape: true
  }, built.filename.replace(/\.xlsx$/i, '.docx'))
}

function todayFileStamp() {
  return new Date().toISOString().slice(0, 10)
}

export function barmeTemplateCsv() {
  return buildCsv([
    ['قوة عضلات الساعدين', 'عدو 20 متر', 'العمود القار', 'قوة عضلات البطن', 'العدد المسند'],
    ['', '', '', '', ''],
    ['', '', '', '', '']
  ])
}

/** Blank SUR 20 import template. No performance values are invented. */
export function sur20TemplateCsv(scale = 'integer') {
  const marks = marksForScale(scale)
  return buildCsv([
    ['mark', 'hold', 'forearm', 'abs', 'navette'],
    ...marks.map(mark => [mark, '', '', '', ''])
  ])
}

// ---------------------------------------------------------------------------
// BMI / IMC independent export
// ---------------------------------------------------------------------------

function bmiCategoryLabel(key, lang) {
  const t = makeT(lang)
  return key ? t(`bmi.${key}`) : '—'
}

export function buildBmiExport(db, lang, options = {}) {
  const t = makeT(lang)
  const institutionId = options.institutionId || options.actor?.institutionId || null
  assertExport(options.actor, institutionId, options.override)
  const sectionId = options.sectionId || null
  const trainingYearId = options.trainingYearId || null
  const unknownYear = options.unknownYear || 'exclude'
  const students = listStudents(db, institutionId, { sectionId, status: 'all' }).filter(s => s.status !== 'archived')
  assertStudentsInScope(students, institutionId)
  const sections = (db.sections || []).filter(s => s.institutionId === institutionId && (!sectionId || s.id === sectionId))
  const sectionByIdMap = new Map((db.sections || []).map(s => [s.id, s]))
  const inst = (db.institutions || []).find(i => i.id === institutionId)

  const individualRows = []
  for (const student of students) {
    const measurements = (db.measurements || [])
      .filter(m => m.studentId === student.id && m.institutionId === institutionId)
      .filter(m => {
        if (!trainingYearId) return true
        if (!m.trainingYearId) return unknownYear === 'include'
        return m.trainingYearId === trainingYearId
      })
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id || '').localeCompare(String(b.id || '')))
    let prev = null
    for (const m of measurements) {
      const bmi = parseNumber(m.bmi)
      const age = ageFromBirthDate(student.birthDate, m.date)
      const cls = (age !== null && age >= 18) ? bmiClassification(bmi, age) : null
      const cmp = compareBmiMeasurements(m, prev)
      individualRows.push({
        code: student.code || '',
        name: studentName(student, lang),
        section: sectionName(sectionByIdMap.get(student.sectionId), lang),
        date: m.date || '',
        weightKg: m.weightKg ?? '',
        heightCm: m.heightCm ?? '',
        age: age ?? '',
        bmi: bmi ?? '',
        classification: cls ? bmiCategoryLabel(cls, lang) : (age !== null && age < 18 ? t('bmi.minor') : (age === null ? t('bmi.ageUnknown') : '')),
        previousBmi: cmp.previousBmi ?? '',
        diff: cmp.diff ?? '',
        percent: cmp.percent === null || cmp.percent === undefined ? '' : cmp.percent
      })
      prev = m
    }
  }

  const collective = computeCollectiveBmiStats(db, institutionId, { sectionId, trainingYearId, unknownYear })
  const collectiveRows = collective.sections.map(sec => ({
    name: sectionName(sec.section, lang),
    totalStudents: sec.totalStudents,
    validCount: sec.validCount,
    missingCount: sec.missingCount,
    adultAvg: sec.adultAvg ?? '',
    adultMin: sec.adultMin ?? '',
    adultMax: sec.adultMax ?? '',
    adultCount: sec.adultCount,
    minorCount: sec.minorCount,
    distribution: sec.adultDistribution
  }))
  const institutionRow = {
    name: institutionName(inst, lang),
    totalStudents: collective.institution.totalStudents,
    validCount: collective.institution.validCount,
    missingCount: collective.institution.missingCount,
    adultAvg: collective.institution.adultAvg ?? '',
    adultMin: collective.institution.adultMin ?? '',
    adultMax: collective.institution.adultMax ?? '',
    adultCount: collective.institution.adultCount,
    minorCount: collective.institution.minorCount,
    distribution: collective.institution.adultDistribution,
    sectionCount: collective.institution.sectionCount || sections.length
  }
  return { generatedAt: new Date().toISOString(), lang, institution: institutionName(inst, lang), institutionId, sectionId, trainingYearId, referenceRule: t('bmi.referencePeriod'), individualRows, collectiveRows, institutionRow }
}

function bmiIndividualHeaders(t) {
  return [t('students.studentCode'), t('common.name'), t('common.section'), t('common.date'), t('measurements.weight'), t('measurements.height'), t('bmi.age'), t('measurements.bmi'), t('measurements.bmiClassification'), t('measurements.previousBmi'), t('measurements.absoluteDiff'), t('measurements.percentChange')]
}
function bmiCollectiveHeaders(t) {
  return [t('common.section'), t('bmi.totalStudents'), t('bmi.validMeasures'), t('bmi.missingMeasures'), t('bmi.adultAvg'), t('bmi.adultMin'), t('bmi.adultMax'), t('bmi.adultCount'), t('bmi.minorCount'), t('bmi.underweight'), t('bmi.normal'), t('bmi.overweight'), t('bmi.obesity_i'), t('bmi.obesity_ii'), t('bmi.obesity_iii')]
}
function bmiCollectiveRow(r) {
  const d = r.distribution || {}
  return [r.name, r.totalStudents, r.validCount, r.missingCount, r.adultAvg, r.adultMin, r.adultMax, r.adultCount, r.minorCount, d.underweight ?? 0, d.normal ?? 0, d.overweight ?? 0, d.obesity_i ?? 0, d.obesity_ii ?? 0, d.obesity_iii ?? 0]
}

function bmiIndividualColumns(t) {
  return bmiIndividualHeaders(t).map((label, index) => ({
    key: `column_${index + 1}`,
    label,
    width: index === 1 ? 28 : (index === 2 ? 20 : 16)
  }))
}

function bmiCollectiveColumns(t) {
  return bmiCollectiveHeaders(t).map((label, index) => ({
    key: `column_${index + 1}`,
    label,
    width: index === 0 ? 26 : 16
  }))
}

/**
 * Central BMI export definition. Individual measurements and collective
 * adult-only statistics stay in the same file/source as before; only the
 * format handlers and filename are centralized.
 */
export function bmiExportDefinition(report) {
  const t = makeT(report.lang)
  const individualRows = report.individualRows.map(row => [
    row.code, row.name, row.section, row.date, row.weightKg, row.heightCm,
    row.age, row.bmi, row.classification, row.previousBmi, row.diff,
    row.percent === '' ? '' : `${row.percent}%`
  ])
  const collectiveRows = [
    ...report.collectiveRows.map(bmiCollectiveRow),
    bmiCollectiveRow(report.institutionRow)
  ]
  return {
    section: EXPORT_SECTION.bmi,
    data: 'ANALYSIS',
    title: t('bmi.exportTitle'),
    subtitle: report.institution,
    lang: report.lang,
    rtl: report.lang === 'ar',
    generatedAt: report.generatedAt,
    sectionLabel: t('bmi.exportTitle'),
    filename: { institution: report.institution, date: report.generatedAt.slice(0, 10) },
    metadata: {
      institution: report.institution,
      filters: [report.referenceRule],
      units: `${t('measurements.weight')} · ${t('measurements.height')} · ${t('measurements.bmi')}`
    },
    landscape: true,
    tables: [
      {
        name: t('bmi.exportIndividual'),
        columns: bmiIndividualColumns(t),
        rows: individualRows
      },
      {
        name: t('bmi.exportCollective'),
        columns: bmiCollectiveColumns(t),
        rows: collectiveRows
      }
    ]
  }
}

export async function exportBmiXlsx(db, lang, options = {}) {
  const report = buildBmiExport(db, lang, options)
  return downloadExport(bmiExportDefinition(report), 'xlsx')
}

export function exportBmiCsv(db, lang, options = {}) {
  const report = buildBmiExport(db, lang, options)
  return downloadExport(bmiExportDefinition(report), 'csv')
}

export async function exportBmiDocx(db, lang, options = {}) {
  const report = buildBmiExport(db, lang, options)
  return downloadExport(bmiExportDefinition(report), 'docx')
}

export async function exportBmiPdf(db, lang, options = {}) {
  const report = buildBmiExport(db, lang, options)
  return downloadExport(bmiExportDefinition(report), 'pdf')
}


export {
  buildXlsx,
  buildDocx,
  buildPdf,
  downloadBytes,
  downloadCsv,
  XLSX_MIME,
  DOCX_MIME,
  PDF_MIME,
  TEST_KEYS,
  performanceFromResults
}
