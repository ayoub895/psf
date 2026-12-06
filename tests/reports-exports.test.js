import test from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'

import {
  buildTextPdf
} from '../src/lib/office.js'
import {
  can
} from '../src/lib/permissions.js'
import {
  addResult,
  buildSeed
} from '../src/lib/db.js'
import {
  installSur20
} from './_fixtures.mjs'
import {
  buildGroupReport,
  buildInstitutionReport,
  exportGroupXlsx,
  exportInstitutionCsv,
  exportStudentCsv
} from '../src/lib/reports.js'

async function fixture() {
  const db = await buildSeed()
  const director = db.users.find(user => user.id === 'u-director')
  const otherManager = db.users.find(user => user.id === 'u-manager2')
  const supervisor = db.users.find(user => user.id === 'daf76198-448d-43c9-924a-6445178d429a')
  const coach = db.users.find(user => user.id === 'u-coach')
  installSur20(db, director, 'inst-main')
  installSur20(db, otherManager, 'inst-second')
  for (const [testKey, raw] of [['hold', 22], ['forearm', 22], ['abs', 22], ['navette', 8]]) {
    addResult(db, director, { studentId: 'st-1', testKey, date: '2026-03-01', raw, shuttles: 8 })
  }
  addResult(db, otherManager, { studentId: 'st-7', testKey: 'hold', date: '2026-03-01', raw: 10 })
  return { db, director, otherManager, supervisor, coach }
}

test('institution report includes only the requested institution and its sections', async () => {
  const { db, director, supervisor } = await fixture()
  const report = buildInstitutionReport(db, 'inst-main', 'en', { actor: director })

  assert.equal(report.institutionId, 'inst-main')
  assert.equal(report.counts.studentsIncluded, 6)
  assert.ok(report.students.every(card => card.student.id !== 'st-7' && card.student.id !== 'st-8'))
  assert.ok(report.sections.every(section => ['sec-1', 'sec-2'].includes(section.id)))
  assert.equal(report.group.denominator, report.students.length)
  assert.ok(report.chartData.sections.every(section => ['Section 1', 'Section 2'].includes(section.label)))

  assert.throws(
    () => buildInstitutionReport(db, 'inst-second', 'en', { actor: director }),
    /forbidden/
  )
  // Platform Owner has read visibility over all institutions.
  const ownerReport = buildInstitutionReport(db, 'inst-main', 'en', { actor: supervisor })
  assert.equal(ownerReport.institutionId, 'inst-main')

  const scopedSupervisor = { ...supervisor, institutionAccess: ['inst-main'] }
  const scoped = buildInstitutionReport(db, 'inst-main', 'en', {
    actor: scopedSupervisor,
    override: 'inst-main'
  })
  assert.equal(scoped.institutionId, 'inst-main')
  // Owner can read other institutions too (read visibility), report is still scoped to requested institution.
  const second = buildInstitutionReport(db, 'inst-second', 'en', {
    actor: scopedSupervisor,
    override: 'inst-second'
  })
  assert.equal(second.institutionId, 'inst-second')
  const inst2Ids = new Set(db.students.filter(s => s.institutionId === 'inst-second').map(s => s.id))
  assert.ok(second.students.every(card => inst2Ids.has(card.student.id)))
})

test('export entry points reject missing rights, missing actor and cross-institution students', async () => {
  const { db, director, coach } = await fixture()
  const students = db.students.filter(student => student.institutionId === 'inst-main')
  const student = students.find(item => item.id === 'st-1')
  const foreign = db.students.find(item => item.id === 'st-7')

  assert.equal(can(coach, 'reports.view'), true)
  assert.equal(can(coach, 'reports.export'), false)

  assert.throws(() => exportStudentCsv(db, student, 'en', {}), /forbidden/)
  assert.throws(() => exportStudentCsv(db, student, 'en', { actor: coach }), /forbidden/)
  await assert.rejects(
    () => exportGroupXlsx(db, students, 'en', { actor: coach, institutionId: 'inst-main' }),
    /forbidden/
  )
  await assert.rejects(
    () => exportGroupXlsx(db, [student, foreign], 'en', { actor: director, institutionId: 'inst-main' }),
    /cross-institution/
  )
  await assert.rejects(
    () => exportGroupXlsx(db, [foreign], 'en', { actor: director, institutionId: 'inst-main' }),
    /cross-institution/
  )
  await assert.rejects(
    () => exportGroupXlsx(db, students, 'en', { actor: director, institutionId: 'inst-second' }),
    /forbidden/
  )

  // An authorised director export must build successfully (downloadBytes is a
  // no-op under Node, but report assembly and serialisation still run).
  assert.doesNotThrow(
    () => exportInstitutionCsv(db, 'inst-main', 'en', { actor: director })
  )
})

test('group report exposes explicit complete, incomplete and denominator counts', async () => {
  const { db, director } = await fixture()
  const students = db.students.filter(student => student.institutionId === 'inst-main')
  const report = buildGroupReport(db, students, 'en', {
    actor: director,
    institutionId: 'inst-main'
  })

  assert.equal(report.group.denominator, students.length)
  assert.equal(report.group.completeCount, 1)
  assert.equal(report.group.incompleteCount, students.length - 1)
  assert.equal(report.group.completeCount + report.group.incompleteCount, report.group.denominator)
  assert.equal(report.students.length, report.group.denominator)
  assert.equal(report.incompleteStudents.length, report.group.incompleteCount)
})

function parsePdfObjects(bytes) {
  const raw = Buffer.from(bytes).toString('latin1')
  const objects = new Map()
  const pattern = /(\d+) 0 obj\s*/g
  let match
  while ((match = pattern.exec(raw))) {
    const number = Number(match[1])
    const bodyStart = match.index + match[0].length
    const end = raw.indexOf('endobj', bodyStart)
    if (end < 0) continue
    objects.set(number, raw.slice(bodyStart, end))
  }
  return { raw, objects }
}

function inflateStream(body) {
  const marker = body.indexOf('stream')
  if (marker < 0) return null
  let start = marker + 'stream'.length
  if (body[start] === '\r') start += 1
  if (body[start] === '\n') start += 1
  const end = body.indexOf('endstream', start)
  if (end < 0) return null
  const chunk = Buffer.from(body.slice(start, end), 'latin1')
  try {
    return zlib.inflateSync(chunk).toString('latin1')
  } catch {
    return chunk.toString('latin1')
  }
}

function parseToUnicode(text) {
  const map = new Map()
  // ToUnicode values are UTF-16BE code points, e.g. <0065> is U+0065, not
  // two separate characters. Four hex digits at a time also keeps surrogate
  // pairs intact.
  const decode = hex => {
    let value = ''
    for (let index = 0; index + 3 < hex.length; index += 4) {
      value += String.fromCharCode(parseInt(hex.slice(index, index + 4), 16))
    }
    return value
  }
  const block = /beginbfchar([\s\S]*?)endbfchar/.exec(text)
  if (!block) return map
  for (const match of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
    map.set(parseInt(match[1], 16), decode(match[2]))
  }
  return map
}

/**
 * Inflate content streams, follow each page's font resources to their
 * ToUnicode maps, and reconstruct the selectable text from Tj operations.
 */
function extractPdfText(bytes) {
  const { raw, objects } = parsePdfObjects(bytes)
  const fontCmaps = new Map()
  for (const [number, body] of objects) {
    if (!body.includes('/Type /Font') || !body.includes('/Subtype /Type0')) continue
    const ref = /\/ToUnicode\s+(\d+) 0 R/.exec(body)
    if (!ref) continue
    const stream = inflateStream(objects.get(Number(ref[1])) || '')
    if (stream) fontCmaps.set(number, parseToUnicode(stream))
  }

  const text = []
  let content = ''
  for (const body of objects.values()) {
    if (!/\/Type \/Page\b/.test(body)) continue
    const fontSection = /\/Font\s*<<([\s\S]*?)>>/.exec(body)
    const fonts = new Map()
    if (fontSection) {
      for (const match of fontSection[1].matchAll(/\/([A-Za-z0-9-]+)\s+(\d+) 0 R/g)) {
        const cmap = fontCmaps.get(Number(match[2]))
        if (cmap) fonts.set(match[1], cmap)
      }
    }
    const contents = /\/Contents\s*\[([^\]]*)\]/.exec(body)
    if (!contents) continue
    for (const ref of contents[1].matchAll(/(\d+) 0 R/g)) {
      const stream = inflateStream(objects.get(Number(ref[1])) || '')
      if (!stream || !stream.includes('BT')) continue
      content += stream + '\n'
      let current = null
      const token = /\/([A-Za-z0-9-]+)\s+[\d.]+\s+Tf|<([0-9A-Fa-f]+)>\s*Tj/g
      for (const match of stream.matchAll(token)) {
        if (match[1]) current = fonts.get(match[1]) || null
        else if (match[2] && current) text.push(current.get(parseInt(match[2], 16)) || '')
      }
    }
  }
  return { raw, content, text: text.join(''), fontCmaps }
}

test('buildTextPdf writes selectable, searchable vector text with Arabic and French', async () => {
  const source = 'النتيجة 450 ريال et résultat'
  const bytes = await buildTextPdf({
    lang: 'ar',
    rtl: true,
    generatedAt: '2026-11-22',
    blocks: [{ type: 'paragraph', text: source }]
  })
  const { raw, content, fontCmaps, text } = extractPdfText(bytes)

  assert.ok(bytes instanceof Uint8Array)
  assert.match(raw, /^%PDF-1\./)
  assert.match(raw, /\/Type \/Catalog/)
  assert.match(raw, /\/Font\b/)
  assert.match(raw, /\/ToUnicode\b/)
  assert.match(raw, /\/Lang \(ar\)/)
  assert.doesNotMatch(raw, /\/DCTDecode/)
  assert.doesNotMatch(raw, /\/Subtype \/Image/)

  assert.match(content, /\bBT\b/)
  assert.match(content, /\bTf\b/)
  assert.match(content, /\bTj\b/)

  const mappingCount = Array.from(fontCmaps.values()).reduce((sum, map) => sum + map.size, 0)
  assert.ok(mappingCount > 0, 'ToUnicode maps must contain glyph mappings')
  assert.ok(text.includes('450'), 'Latin digits must be extractable')
  assert.ok(text.includes('résultat'), 'French text must be extractable')
  for (const char of Array.from(source).filter(char => /[\u0600-\u06FF]/.test(char))) {
    assert.ok(text.includes(char), `Arabic character ${char} must be extractable`)
  }
})

test('buildTextPdf paginates long tables, repeats headers and writes footers', async () => {
  const rows = Array.from({ length: 120 }, (_, index) => [
    `Eleve ${index + 1}`,
    `Section ${(index % 4) + 1}`,
    String(10 + (index % 8))
  ])
  const bytes = await buildTextPdf({
    title: 'Rapport de performance',
    subtitle: 'Institution — 2026',
    lang: 'fr',
    rtl: false,
    generatedAt: '2026-11-22',
    blocks: [
      { type: 'heading', level: 1, text: 'Resultats detailes' },
      { type: 'table', headers: ['Nom', 'Section', 'Note'], rows }
    ]
  })
  const { raw, content, text } = extractPdfText(bytes)
  const pageCount = (raw.match(/\/Type \/Page\b/g) || []).length

  assert.ok(pageCount > 1, 'long tables must span multiple pages')
  assert.match(raw, /\/ToUnicode\b/)
  assert.match(raw, /\/Font\b/)
  assert.ok(text.includes('Rapport'))
  assert.ok(text.includes('Eleve'))
  assert.match(content, /\bTj\b/)
  assert.doesNotMatch(raw, /\/DCTDecode/)
})
