import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'

import {
  buildCsv,
  buildDocx,
  buildXlsx,
  DOCX_MIME,
  XLSX_MIME
} from '../src/lib/office.js'
import {
  buildGroupReport,
  buildStudentReport,
  groupDocx,
  groupXlsxSheets,
  studentDocx,
  studentXlsxSheets
} from '../src/lib/reports.js'
import {
  addResult,
  buildSeed
} from '../src/lib/db.js'
import {
  installSur20
} from './_fixtures.mjs'

function isZip(bytes) {
  return bytes[0] === 0x50 && bytes[1] === 0x4b
}

async function seededDbWithResults() {
  const db = await buildSeed()
  const director = db.users.find(u => u.id === 'u-director')
  installSur20(db, director)
  addResult(db, director, { studentId: 'st-1', testKey: 'hold', date: '2026-03-01', raw: 22 })
  addResult(db, director, { studentId: 'st-1', testKey: 'forearm', date: '2026-03-01', raw: 22 })
  addResult(db, director, { studentId: 'st-1', testKey: 'abs', date: '2026-03-01', raw: 22 })
  addResult(db, director, { studentId: 'st-1', testKey: 'navette', date: '2026-03-01', raw: 8, shuttles: 8 })
  return db
}

test('buildXlsx produces a real ZIP with the required OOXML parts', async () => {
  const bytes = await buildXlsx([
    {
      name: 'Report',
      rows: [
        ['Title'],
        ['Name', 'Score'],
        ['Youssef', 8],
        ['Salma', null]
      ],
      headerRows: 1,
      titleRows: 1,
      widths: [24, 12],
      rtl: true
    }
  ])
  assert.ok(bytes instanceof Uint8Array)
  assert.ok(isZip(bytes), 'xlsx must start with the ZIP magic bytes PK')

  const zip = await JSZip.loadAsync(bytes)
  const required = [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/worksheets/sheet1.xml',
    'docProps/core.xml',
    'docProps/app.xml'
  ]
  for (const part of required) {
    assert.ok(zip.file(part), `missing part ${part}`)
  }

  const sheet = await zip.file('xl/worksheets/sheet1.xml').async('string')
  assert.match(sheet, /<worksheet/)
  assert.match(sheet, /Youssef/)
  assert.match(sheet, /rightToLeft="1"/)
  // Blank cell must be emitted as an empty cell, not a zero.
  assert.doesNotMatch(sheet, /<v>0<\/v>/)

  const contentTypes = await zip.file('[Content_Types].xml').async('string')
  assert.match(contentTypes, /spreadsheetml\.sheet\.main\+xml/)
})

test('buildXlsx supports multiple sheets', async () => {
  const bytes = await buildXlsx([
    { name: 'One', rows: [['a']] },
    { name: 'Two', rows: [['b']] }
  ])
  const zip = await JSZip.loadAsync(bytes)
  assert.ok(zip.file('xl/worksheets/sheet1.xml'))
  assert.ok(zip.file('xl/worksheets/sheet2.xml'))
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string')
  assert.match(rels, /sheet2\.xml/)
})

test('buildDocx produces a real ZIP with the required OOXML parts', async () => {
  const bytes = await buildDocx({
    title: 'Rapport individuel',
    subtitle: 'Youssef Ben Ali',
    blocks: [
      { type: 'heading', level: 1, text: 'الأداء' },
      { type: 'paragraph', text: 'نص عربي' },
      { type: 'table', headers: ['A', 'B'], rows: [[1, 2], ['x', null]] },
      { type: 'small', text: 'footer note' }
    ]
  })
  assert.ok(bytes instanceof Uint8Array)
  assert.ok(isZip(bytes), 'docx must start with the ZIP magic bytes PK')

  const zip = await JSZip.loadAsync(bytes)
  const required = [
    '[Content_Types].xml',
    '_rels/.rels',
    'word/document.xml',
    'word/_rels/document.xml.rels',
    'word/styles.xml',
    'docProps/core.xml',
    'docProps/app.xml'
  ]
  for (const part of required) {
    assert.ok(zip.file(part), `missing part ${part}`)
  }

  const doc = await zip.file('word/document.xml').async('string')
  assert.match(doc, /<w:document/)
  assert.match(doc, /Youssef Ben Ali/)
  assert.match(doc, /<w:tbl>/)
  assert.match(doc, /<w:bidi\/>/)

  const contentTypes = await zip.file('[Content_Types].xml').async('string')
  assert.match(contentTypes, /wordprocessingml\.document\.main\+xml/)
})

test('buildCsv escapes separators and keeps a UTF-8 BOM', () => {
  const csv = buildCsv([
    ['Name', 'Note'],
    ['A, B', 'say "hi"'],
    [null, 0]
  ])
  assert.equal(csv.charCodeAt(0), 0xfeff)
  assert.match(csv, /"A, B"/)
  assert.match(csv, /"say ""hi"""/)
})

test('individual report is assembled from stored results', async () => {
  const db = await seededDbWithResults()
  const student = db.students.find(s => s.id === 'st-1')
  const report = buildStudentReport(db, student, 'ar')
  assert.equal(report.performance.strengthAverage, 10)
  assert.equal(report.performance.navetteAverage, 3)
  assert.equal(report.performance.generalAverage, 6.5)
  assert.equal(report.results.length, 4)
  assert.ok(report.results.every(r => r.barmeLabel.startsWith('SUR20 v')))
  assert.ok(report.scoreSeries.hold.length >= 1)
})

test('reports exclude cancelled tests from series and use the active strength denominator', async () => {
  const db = await seededDbWithResults()
  const student = db.students.find(s => s.id === 'st-1')
  db.testCancellations.push({
    id: 'cancel-hold',
    institutionId: 'inst-main',
    trainingYearId: null,
    testKey: 'hold',
    reason: 'annulé',
    cancelledBy: 'u-director',
    at: '2026-11-21T10:00:00.000Z'
  })

  const report = buildStudentReport(db, student, 'en')
  assert.equal(report.performance.strengthCount, 2)
  assert.equal(report.performance.activeStrengthCount, 2)
  assert.equal(report.scoreSeries.hold.length, 0)
  assert.equal(report.scoreSeries.forearm.length, 1)
})

test('individual XLSX and DOCX built from a report are valid OOXML', async () => {
  const db = await seededDbWithResults()
  const student = db.students.find(s => s.id === 'st-1')
  const report = buildStudentReport(db, student, 'fr')

  const xlsx = await buildXlsx(studentXlsxSheets(report))
  const xlsxZip = await JSZip.loadAsync(xlsx)
  assert.ok(xlsxZip.file('xl/worksheets/sheet1.xml'))
  const sheet = await xlsxZip.file('xl/worksheets/sheet1.xml').async('string')
  assert.match(sheet, /Ben Ali/)

  const docx = await buildDocx(studentDocx(report))
  const docxZip = await JSZip.loadAsync(docx)
  const doc = await docxZip.file('word/document.xml').async('string')
  assert.match(doc, /Ben Ali/)
  assert.match(doc, /<w:tbl>/)
})

test('group report aggregates per-student cards and real group averages', async () => {
  const db = await seededDbWithResults()
  const students = db.students.filter(s => s.institutionId === 'inst-main')
  const report = buildGroupReport(db, students, 'en')
  assert.equal(report.students.length, students.length)
  assert.ok(report.group.strengthAverage !== null)
  const card = report.students.find(s => s.student.id === 'st-1')
  assert.equal(card.performance.generalAverage, 6.5)
})

test('group XLSX and DOCX are valid multi-part OOXML packages', async () => {
  const db = await seededDbWithResults()
  const students = db.students.filter(s => s.institutionId === 'inst-main')
  const report = buildGroupReport(db, students, 'ar')

  const xlsx = await buildXlsx(groupXlsxSheets(report))
  const zip = await JSZip.loadAsync(xlsx)
  assert.ok(zip.file('xl/worksheets/sheet2.xml'))

  const docx = await buildDocx(groupDocx(report))
  const docxZip = await JSZip.loadAsync(docx)
  assert.ok(docxZip.file('word/document.xml'))
})

test('mime constants are the official Office types', () => {
  assert.equal(XLSX_MIME, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  assert.equal(DOCX_MIME, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
})
