import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'

import {
  QUARTER_MARKS,
  SUR20_MARKS,
  blankSur20Levels,
  formatScore,
  marksForScale
} from '../src/lib/calc.js'
import {
  addResult,
  activateSur20Barme,
  buildSeed,
  importStudents,
  saveSur20Barme
} from '../src/lib/db.js'
import {
  readXlsx
} from '../src/lib/xlsx.js'
import {
  buildStudentImport,
  detectStudentColumns,
  importableStudentRows,
  parseStudentBirthDate
} from '../src/lib/student-import.js'
import {
  buildAnnualComparison,
  buildTestAnalysis,
  isEligibleResult,
  resultMetrics
} from '../src/lib/analysis.js'
import {
  buildComparisonExport,
  buildResultsExport,
  sur20TemplateCsv
} from '../src/lib/reports.js'
import {
  installSur20
} from './_fixtures.mjs'

const directorOf = db => db.users.find(user => user.id === 'u-director')
const coachOf = db => db.users.find(user => user.id === 'u-coach')

/** Minimal but real OOXML workbook used to exercise the XLSX reader. */
async function makeStudentWorkbook() {
  const strings = ['X900', 'جان', 'دوبون', 'male', 'Section 1', 'X900', 'female']
  const shared = strings
    .map(value => `<si><t>${value}</t></si>`)
    .join('')
  const cell = (ref, attrs, body) => `<c r="${ref}" ${attrs}>${body}</c>`
  const inline = (ref, value) => cell(ref, 't="inlineStr"', `<is><t>${value}</t></is>`)
  const sharedCell = (ref, index) => cell(ref, 't="s"', `<v>${index}</v>`)
  const serial = (Date.UTC(2010, 2, 14) - Date.UTC(1899, 11, 30)) / 86400000
  const header = [
    inline('A1', 'code'), inline('B1', 'الاسم'), inline('C1', 'اللقب'),
    inline('D1', 'Prénom'), inline('E1', 'Nom'), inline('F1', 'Sexe'),
    inline('G1', 'Section'), inline('H1', 'Date de naissance')
  ].join('')
  const valid = [
    sharedCell('A2', 0), sharedCell('B2', 1), sharedCell('C2', 2),
    inline('D2', 'Jean'), inline('E2', 'Dupont'), sharedCell('F2', 3),
    sharedCell('G2', 4), cell('H2', 's="1"', `<v>${serial}</v>`)
  ].join('')
  const duplicate = [
    sharedCell('A3', 5), inline('B3', 'آخر'), inline('C3', 'اسم'),
    inline('D3', 'Autre'), inline('E3', 'Nom'), sharedCell('F3', 6),
    sharedCell('G3', 4), inline('H3', '2010-05-05')
  ].join('')
  const rejected = [
    inline('A4', 'X901'), inline('B4', 'ناقص'), inline('C4', ''),
    inline('D4', 'Incomplet'), inline('E4', ''), inline('F4', 'inconnu'),
    inline('G4', 'Section inexistante'), inline('H4', 'pas une date')
  ].join('')
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData><row r="1">${header}</row><row r="2">${valid}</row>
      <row r="3">${duplicate}</row><row r="4">${rejected}</row></sheetData>
    </worksheet>`
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>')
  zip.file('xl/workbook.xml', '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Élèves" sheetId="1" r:id="rId1"/></sheets></workbook>')
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
  zip.file('xl/sharedStrings.xml', `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${shared}</sst>`)
  zip.file('xl/styles.xml', '<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>')
  zip.file('xl/worksheets/sheet1.xml', sheet)
  return zip.generateAsync({ type: 'uint8array' })
}

/** Synthetic quarter-grid BARÈME; thresholds are test fixtures, not official values. */
function quarterLevels(gender) {
  const levels = blankSur20Levels('quarter')
  for (const key of Object.keys(levels)) {
    for (const mark of QUARTER_MARKS) {
      levels[key][mark] = key === 'hold' && gender === 'female'
        ? 400 - mark * 4
        : mark * 4 + 1
    }
  }
  return levels
}

async function quarterFixture() {
  const db = await buildSeed()
  const director = directorOf(db)
  const created = saveSur20Barme(db, director, {
    institutionId: 'inst-main',
    gender: 'male',
    scale: 'quarter',
    label: 'SUR20 quarter fixture',
    levels: quarterLevels('male')
  })
  assert.equal(created.ok, true)
  assert.deepEqual(created.warnings, [])
  assert.equal(activateSur20Barme(db, director, created.barme.id).ok, true)
  return { db, director, barme: created.barme }
}

test('XLSX reader parses shared strings, inline strings, numbers and date serials', async () => {
  const bytes = await makeStudentWorkbook()
  const book = await readXlsx(bytes)
  assert.equal(book.sheetNames.length, 1)
  assert.equal(book.sheetNames[0], 'Élèves')
  assert.equal(book.truncated, false)
  const rows = book.sheets[0].rows
  assert.deepEqual(rows[0].slice(0, 3), ['code', 'الاسم', 'اللقب'])
  assert.deepEqual(rows[1], ['X900', 'جان', 'دوبون', 'Jean', 'Dupont', 'male', 'Section 1', '2010-03-14'])
  assert.equal(rows[2][0], 'X900')
  assert.equal(rows[3][0], 'X901')
  await assert.rejects(() => readXlsx(new Uint8Array()))
})

test('student import previews errors and duplicates, then inserts only valid rows', async () => {
  const db = await buildSeed()
  const director = directorOf(db)
  const book = await readXlsx(await makeStudentWorkbook())
  const preview = buildStudentImport(book.sheets[0].rows, {
    sections: db.sections.filter(section => section.institutionId === 'inst-main'),
    existingStudents: db.students,
    defaultSectionId: 'sec-1'
  })

  assert.equal(preview.ok, true)
  assert.equal(preview.headerRow, 1)
  assert.equal(preview.total, 3)
  assert.equal(preview.validCount, 1)
  assert.equal(preview.duplicateCount, 1)
  assert.equal(preview.rejectedCount, 1)
  assert.ok(preview.rows.some(row => row.errors.includes('duplicate_in_file')))
  assert.ok(preview.rows.some(row => row.errors.includes('invalid_gender')))
  assert.ok(preview.rows.some(row => row.errors.includes('invalid_birth_date')))
  assert.equal(importableStudentRows(preview).length, 1)
  assert.equal(importableStudentRows(preview)[0].birthDate, '2010-03-14')

  const before = db.students.length
  const result = importStudents(db, director, {
    institutionId: 'inst-main',
    rows: preview.rows.map(row => row.data)
  })
  assert.equal(result.ok, true)
  assert.equal(result.imported, 1)
  assert.equal(result.duplicates, 1)
  assert.equal(result.rejected, 1)
  assert.equal(db.students.length, before + 1)
  assert.ok(db.students.every(student => student.id !== undefined))
  assert.ok(db.audit.some(entry => entry.action === 'import_students'))
  assert.deepEqual(detectStudentColumns([]), null)
  assert.deepEqual(parseStudentBirthDate(''), { iso: null, valid: true })
})

test('quarter-point scale is opt-in and keeps legacy BARÈME grids unchanged', async () => {
  assert.equal(SUR20_MARKS.length, 21)
  assert.equal(QUARTER_MARKS.length, 81)
  assert.equal(QUARTER_MARKS[1], 0.25)
  assert.equal(QUARTER_MARKS[80], 20)
  assert.equal(marksForScale(undefined).length, 21)
  const { db, director, barme } = await quarterFixture()
  const legacy = db.sur20Barmes.find(item => item.id !== barme.id && item.gender === 'male')

  assert.equal(barme.scale, 'quarter')
  assert.equal(Object.keys(barme.levels.navette).length, 81)
  if (legacy) {
    assert.notEqual(legacy.scale, 'quarter')
    assert.equal(Object.keys(legacy.levels.navette).length, 21)
  }
  assert.equal(sur20TemplateCsv('quarter').split('\n').length, 82)
  assert.equal(sur20TemplateCsv().split('\n').length, 22)

  const result = addResult(db, director, {
    studentId: 'st-1', testKey: 'navette', raw: 42, date: '2026-03-01'
  })
  assert.equal(result.ok, true)
  assert.equal(result.result.score, 10.25)
  assert.equal(formatScore(result.result.score), '10.25')
})

test('analysis preserves raw values and documents missing protocol/unit conversions', async () => {
  const db = await buildSeed()
  const director = directorOf(db)
  installSur20(db, director)
  addResult(db, director, { studentId: 'st-1', testKey: 'navette', raw: 8, shuttles: 8, date: '2026-03-01' })
  addResult(db, director, { studentId: 'st-2', testKey: 'navette', raw: 8, shuttles: 8, date: '2026-03-01' })
  addResult(db, director, { studentId: 'st-3', testKey: 'navette', raw: 8, shuttles: 8, date: '2026-03-01', status: 'pending' })
  const analysis = buildTestAnalysis(db, 'inst-main', { testKey: 'navette' })
  const navette = db.results.find(result => result.studentId === 'st-1')
  const metrics = resultMetrics(navette, analysis.definition)

  assert.equal(metrics.raw, 8)
  assert.ok(metrics.conversion.speedKmh > 0)
  assert.ok(Math.abs(metrics.conversion.speedMs - metrics.conversion.speedKmh / 3.6) < 0.01)
  assert.equal(metrics.conversion.protocolDocumented, false)
  assert.equal(analysis.protocolDocumented, false)
  assert.equal(analysis.summary.participants, 6)
  assert.equal(analysis.summary.withResult, 2)
  assert.equal(analysis.summary.missing, 4)
  assert.ok(analysis.summary.averageSpeedMs > 0)
  assert.equal(analysis.rows.find(row => row.student.id === 'st-3').missingReason, 'pending')
  assert.equal(isEligibleResult(db.results.find(result => result.studentId === 'st-3')), false)

  addResult(db, director, { studentId: 'st-4', testKey: 'hold', raw: 60, date: '2026-03-01' })
  addResult(db, director, { studentId: 'st-1', testKey: 'hold', raw: 30, date: '2026-03-01' })
  const hold = buildTestAnalysis(db, 'inst-main', { testKey: 'hold' })
  const female = hold.rows.find(row => row.student.id === 'st-4')
  const male = hold.rows.find(row => row.student.id === 'st-1')
  assert.equal(female.metrics.unit, 'seconds')
  assert.equal(female.metrics.conversion.kind, 'time')
  assert.equal(female.metrics.conversion.repetitionsPerSecond, undefined)
  assert.equal(male.metrics.unit, 'reps60')
  assert.equal(male.metrics.conversion.repetitionsPerSecond, 0.5)
})

test('annual comparison exposes counts, paired changes and unit mismatch handling', async () => {
  const db = await buildSeed()
  const director = directorOf(db)
  installSur20(db, director)
  const periodA = { from: '2026-09-01', to: '2027-01-01' }
  const periodB = { from: '2027-01-02', to: '2027-08-31' }
  const base = {
    institutionId: 'inst-main',
    trainingYearId: 'year-main-demo',
    periodA,
    periodB,
    testKeys: ['hold']
  }
  addResult(db, director, { studentId: 'st-1', testKey: 'hold', raw: 22, date: '2026-10-01' })
  addResult(db, director, { studentId: 'st-1', testKey: 'hold', raw: 24, date: '2027-03-01' })
  addResult(db, director, { studentId: 'st-2', testKey: 'hold', raw: 20, date: '2026-10-01' })
  addResult(db, director, { studentId: 'st-3', testKey: 'hold', raw: 26, date: '2026-11-01' })

  const institution = buildAnnualComparison(db, 'inst-main', base)
  assert.equal(institution.ok, true)
  assert.equal(institution.level, 'institution')
  assert.equal(institution.entities.length, 1)
  const hold = institution.entities[0].tests[0]
  assert.equal(hold.countA, 3)
  assert.equal(hold.countB, 1)
  assert.equal(hold.missingA, 3)
  assert.equal(hold.missingB, 5)
  assert.equal(hold.pairedCount, 1)
  assert.equal(hold.pairedDelta, 1)
  assert.equal(hold.rawComparable, true)
  assert.equal(institution.pairedStudents, 1)

  const sections = buildAnnualComparison(db, 'inst-main', { ...base, level: 'sections' })
  assert.equal(sections.ok, true)
  assert.deepEqual(sections.entities.map(entity => entity.entity.id).sort(), ['sec-1', 'sec-2'])

  // A mixed-gender group compares scores but never averages incompatible units.
  addResult(db, director, { studentId: 'st-4', testKey: 'hold', raw: 60, date: '2027-03-01' })
  const group = buildAnnualComparison(db, 'inst-main', {
    ...base,
    level: 'group',
    studentIds: ['st-1', 'st-4']
  })
  const grouped = group.entities[0].tests[0]
  assert.equal(grouped.meanScoreA !== null, true)
  assert.equal(grouped.meanScoreB !== null, true)
  assert.equal(grouped.mixedUnits, true)
  assert.equal(grouped.rawComparable, false)
  assert.equal(grouped.meanRawA, null)

  assert.equal(buildAnnualComparison(db, 'inst-main', {
    ...base,
    periodA: { from: '2027-05-01', to: '2027-01-01' }
  }).error, 'invalid_period')
  assert.equal(buildAnnualComparison(db, 'inst-main', {
    ...base, level: 'group', studentIds: []
  }).ok, true)
})

test('exports require authorization and preserve quarter-point precision', async () => {
  const { db, director } = await quarterFixture()
  const coach = coachOf(db)
  addResult(db, director, {
    studentId: 'st-1', testKey: 'navette', raw: 42, shuttles: 10, date: '2026-03-01'
  })
  const options = { institutionId: 'inst-main', actor: director, lang: 'en' }

  assert.throws(() => buildResultsExport(db, { ...options, actor: null }), /forbidden/)
  assert.throws(() => buildResultsExport(db, { ...options, actor: coach }), /forbidden/)
  assert.throws(() => buildResultsExport(db, { ...options, institutionId: 'inst-second' }), /forbidden/)
  const built = buildResultsExport(db, options)
  assert.equal(built.count, 1)
  assert.equal(built.headers.includes('Unit'), true)
  assert.ok(built.rows[0].includes(42))
  assert.ok(built.rows[0].includes('10.25'))

  const comparison = buildComparisonExport(db, {
    ...options,
    periodA: { from: '2026-01-01', to: '2026-06-30' },
    periodB: { from: '2026-07-01', to: '2026-12-31' }
  })
  assert.ok(comparison.headers.includes('Unit A'))
  assert.ok(comparison.headers.includes('Raw mean A'))
  assert.throws(
    () => buildComparisonExport(db, { ...options, actor: coach, periodA: { from: '2026-01-01', to: '2026-06-30' }, periodB: { from: '2026-07-01', to: '2026-12-31' } }),
    /forbidden/
  )
})

test('result replacement shows old/new values, blocks silent writes and audits the change', async () => {
  const db = await buildSeed()
  const director = directorOf(db)
  installSur20(db, director)
  const created = addResult(db, director, {
    studentId: 'st-1', testKey: 'hold', raw: 22, date: '2026-03-01'
  })
  assert.equal(created.ok, true)

  const blocked = addResult(db, director, {
    studentId: 'st-1', testKey: 'hold', raw: 24, date: '2026-03-01'
  })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.error, 'exists')
  assert.equal(blocked.existing.raw, 22)
  assert.equal(blocked.incoming.raw, 24)
  assert.equal(db.results.length, 1)
  assert.equal(db.results[0].raw, 22)

  const confirmed = addResult(db, director, {
    studentId: 'st-1', testKey: 'hold', raw: 24, date: '2026-03-01', overwrite: true
  })
  assert.equal(confirmed.ok, true)
  assert.equal(confirmed.result.raw, 24)
  assert.equal(db.results.length, 1)
  const audit = [...db.audit].reverse().find(entry => entry.entity === 'test_result' && entry.action === 'update')
  assert.equal(audit.oldValue.raw, 22)
  assert.equal(audit.newValue.raw, 24)
})
