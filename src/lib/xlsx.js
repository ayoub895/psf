// Minimal, dependency-free XLSX reader built on the JSZip dependency already
// used by the exporters. It reads real Office Open XML workbooks (shared
// strings, inline strings, numbers, booleans and date-formatted cells) and
// returns plain rows for preview/validation. It never writes to the database
// and never guesses a column mapping; that is the import layer's job.

import JSZip from 'jszip'

const XML_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'

function decodeXml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function attrsOf(tag) {
  const attrs = {}
  const source = String(tag || '')
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g
  let match
  while ((match = re.exec(source))) {
    attrs[match[1]] = decodeXml(match[3] !== undefined ? match[3] : match[4])
  }
  return attrs
}

function collectText(xml) {
  const parts = []
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g
  let match
  while ((match = re.exec(String(xml || '')))) parts.push(decodeXml(match[1]))
  return parts.join('')
}

function columnIndexFromRef(ref) {
  const letters = String(ref || '').match(/^[A-Za-z]+/)
  if (!letters) return 0
  let index = 0
  for (const char of letters[0].toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64)
  }
  return index - 1
}

function rowIndexFromRef(ref) {
  const digits = String(ref || '').match(/(\d+)$/)
  return digits ? Number(digits[1]) - 1 : -1
}

function isDateFormatCode(code) {
  if (!code) return false
  const cleaned = String(code)
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\./g, '')
  return /[ymdhs]/i.test(cleaned)
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47])

function serialToIso(value) {
  const serial = Number(value)
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null
  const ms = Math.round((serial - 25569) * 86400 * 1000)
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString().slice(0, 10)
}

async function readStyles(zip) {
  const file = zip.file('xl/styles.xml')
  if (!file) return { dateStyles: new Set(), cellXfs: [] }
  const xml = await file.async('string')
  const customDateFormats = new Set()
  const numFmts = xml.match(/<numFmts\b[\s\S]*?<\/numFmts>/)
  if (numFmts) {
    const re = /<numFmt\b([^>]*)\/?>/g
    let match
    while ((match = re.exec(numFmts[0]))) {
      const attrs = attrsOf(match[1])
      const id = Number(attrs.numFmtId)
      if (Number.isFinite(id) && isDateFormatCode(attrs.formatCode)) customDateFormats.add(id)
    }
  }
  const cellXfsBlock = xml.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)
  const cellXfs = []
  if (cellXfsBlock) {
    const re = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g
    let match
    while ((match = re.exec(cellXfsBlock[0]))) {
      const attrs = attrsOf(match[1])
      cellXfs.push(Number(attrs.numFmtId) || 0)
    }
  }
  const dateStyles = new Set()
  cellXfs.forEach((numFmtId, index) => {
    if (BUILTIN_DATE_FORMATS.has(numFmtId) || customDateFormats.has(numFmtId)) dateStyles.add(index)
  })
  return { dateStyles, cellXfs }
}

async function readSharedStrings(zip) {
  const file = zip.file('xl/sharedStrings.xml')
  if (!file) return []
  const xml = await file.async('string')
  const strings = []
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>/g
  let match
  while ((match = re.exec(xml))) strings.push(collectText(match[1]))
  return strings
}

function normalizeTarget(target) {
  const value = String(target || '').replace(/^\/+/, '')
  if (value.startsWith('xl/')) return value
  if (value.startsWith('worksheets/')) return `xl/${value}`
  return `xl/${value}`
}

async function readWorkbookSheets(zip) {
  const workbookFile = zip.file('xl/workbook.xml')
  const relsFile = zip.file('xl/_rels/workbook.xml.rels')
  if (!workbookFile) return []
  const workbook = await workbookFile.async('string')
  const rels = relsFile ? await relsFile.async('string') : ''
  const targets = new Map()
  const relRe = /<Relationship\b([^>]*)\/?>/g
  let relMatch
  while ((relMatch = relRe.exec(rels))) {
    const attrs = attrsOf(relMatch[1])
    if (attrs.Id && attrs.Target) targets.set(attrs.Id, normalizeTarget(attrs.Target))
  }
  const sheets = []
  const sheetRe = /<sheet\b([^>]*)\/?>/g
  let sheetMatch
  while ((sheetMatch = sheetRe.exec(workbook))) {
    const attrs = attrsOf(sheetMatch[1])
    const relId = attrs['r:id'] || attrs.id
    const path = targets.get(relId) || `xl/worksheets/sheet${sheets.length + 1}.xml`
    if (zip.file(path)) sheets.push({ name: attrs.name || `Sheet${sheets.length + 1}`, path })
  }
  if (sheets.length === 0) {
    for (let index = 1; index <= 20; index += 1) {
      const path = `xl/worksheets/sheet${index}.xml`
      if (zip.file(path)) sheets.push({ name: `Sheet${index}`, path })
    }
  }
  return sheets
}

function parseSheetXml(xml, sharedStrings, dateStyles, maxRows) {
  const rows = []
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g
  let rowMatch
  let truncated = false
  while ((rowMatch = rowRe.exec(xml))) {
    const attrs = attrsOf(rowMatch[1])
    const explicitRow = Number(attrs.r)
    const rowIndex = Number.isFinite(explicitRow) && explicitRow > 0 ? explicitRow - 1 : rows.length
    if (rowIndex >= maxRows) {
      truncated = true
      continue
    }
    const cells = []
    const body = rowMatch[2] || ''
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
    let cellMatch
    while ((cellMatch = cellRe.exec(body))) {
      const cellAttrs = attrsOf(cellMatch[1])
      const cellBody = cellMatch[2] || ''
      const column = columnIndexFromRef(cellAttrs.r)
      const type = cellAttrs.t
      const valueMatch = cellBody.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)
      const rawValue = valueMatch ? decodeXml(valueMatch[1]) : null
      let value = null
      if (type === 's') {
        const index = Number(rawValue)
        value = Number.isInteger(index) && sharedStrings[index] !== undefined ? sharedStrings[index] : ''
      } else if (type === 'inlineStr') {
        value = collectText(cellBody)
      } else if (type === 'str') {
        value = rawValue === null ? '' : rawValue
      } else if (type === 'b') {
        value = rawValue === '1'
      } else if (rawValue !== null && rawValue !== '') {
        const numeric = Number(rawValue)
        if (Number.isFinite(numeric)) {
          const styleIndex = Number(cellAttrs.s)
          value = dateStyles.has(styleIndex) ? (serialToIso(numeric) || numeric) : numeric
        } else {
          value = rawValue
        }
      }
      while (cells.length < column) cells.push(null)
      cells[column] = value
    }
    while (rows.length < rowIndex) rows.push([])
    rows[rowIndex] = cells
  }
  // Trim fully empty trailing rows while preserving internal empty rows.
  while (rows.length && rows[rows.length - 1].every(cell => cell === null || cell === undefined || cell === '')) {
    rows.pop()
  }
  return { rows, truncated }
}

/**
 * Read an XLSX workbook from bytes.
 *
 * @param {Uint8Array|ArrayBuffer} input
 * @param {{maxRows?:number, maxSheets?:number}} options
 * @returns {Promise<{sheets:Array<{name:string, rows:Array<Array<any>>}>, sheetNames:string[], truncated:boolean}>}
 */
export async function readXlsx(input, options = {}) {
  if (!input) throw new Error('xlsx_empty')
  const maxRows = Math.max(1, Number(options.maxRows) || 20000)
  const maxSheets = Math.max(1, Number(options.maxSheets) || 5)
  const zip = await JSZip.loadAsync(input)
  const sharedStrings = await readSharedStrings(zip)
  const { dateStyles } = await readStyles(zip)
  const descriptors = (await readWorkbookSheets(zip)).slice(0, maxSheets)
  const sheets = []
  let truncated = false
  for (const descriptor of descriptors) {
    const xml = await zip.file(descriptor.path).async('string')
    const parsed = parseSheetXml(xml, sharedStrings, dateStyles, maxRows)
    if (parsed.truncated) truncated = true
    sheets.push({ name: descriptor.name, rows: parsed.rows })
  }
  if (sheets.length === 0) throw new Error('xlsx_no_sheet')
  return { sheets, sheetNames: sheets.map(sheet => sheet.name), truncated }
}

export { XML_NS, decodeXml, serialToIso, columnIndexFromRef }
