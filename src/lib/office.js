// Real Office Open XML exporters.
// .xlsx and .docx are genuine ZIP packages with the required OOXML parts,
// not renamed text or Base64 blobs. JSZip writes the container.

import JSZip from 'jszip'
import {
  PDFDocument,
  PDFName,
  PDFString,
  rgb
} from 'pdf-lib'
import {
  drawTextBox,
  embedTextFont,
  findMissingCharacters,
  layoutText
} from 'pdf-lib-arabic'

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PDF_MIME = 'application/pdf'

const PDF_PAGE_WIDTH = 595.28
const PDF_PAGE_HEIGHT = 841.89

function escapeXml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // Strip control characters that are illegal in XML 1.0.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
}

function colLetter(index) {
  let n = index + 1
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

function sanitizeSheetName(name, fallback) {
  const cleaned = String(name || fallback).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31)
  return cleaned || fallback
}

function isArabic(text) {
  return /[\u0600-\u06FF]/.test(String(text || ''))
}

// ---------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------

/**
 * @param {Array<{name:string, rows:Array<Array<any>>, headerRows?:number, titleRows?:number, widths?:number[], rtl?:boolean}>} sheets
 * @returns {Promise<Uint8Array>}
 */
export async function buildXlsx(sheets) {
  const list = Array.isArray(sheets) && sheets.length ? sheets : [{ name: 'Sheet1', rows: [] }]
  const zip = new JSZip()

  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
  ]
  list.forEach((_, i) => {
    contentTypes.push(`<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
  })
  contentTypes.push('</Types>')
  zip.file('[Content_Types].xml', contentTypes.join(''))

  zip.file('_rels/.rels', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>',
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>',
    '</Relationships>'
  ].join(''))

  const workbookSheets = list.map((sheet, i) =>
    `<sheet name="${escapeXml(sanitizeSheetName(sheet.name, `Sheet${i + 1}`))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
  ).join('')

  zip.file('xl/workbook.xml', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    '<sheets>',
    workbookSheets,
    '</sheets>',
    '</workbook>'
  ].join(''))

  const rels = list.map((_, i) =>
    `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
  ).join('')
  zip.file('xl/_rels/workbook.xml.rels', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    rels,
    `<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    '</Relationships>'
  ].join(''))

  zip.file('xl/styles.xml', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<fonts count="3">',
    '<font><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><sz val="14"/><name val="Calibri"/></font>',
    '</fonts>',
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EFEA"/><bgColor indexed="64"/></patternFill></fill></fills>',
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border></borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="5">',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"><alignment vertical="center" wrapText="1"/></xf>',
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"><alignment vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>',
    '</cellXfs>',
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
    '</styleSheet>'
  ].join(''))

  zip.file('docProps/core.xml', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
    '<dc:title>Performance Sportive</dc:title>',
    '<dc:creator>Performance Sportive</dc:creator>',
    `<dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created>`,
    '</cp:coreProperties>'
  ].join(''))

  zip.file('docProps/app.xml', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">',
    '<Application>Performance Sportive</Application>',
    '</Properties>'
  ].join(''))

  list.forEach((sheet, index) => {
    const rows = sheet.rows || []
    const headerRows = sheet.headerRows || 0
    const titleRows = sheet.titleRows || 0
    const maxCols = rows.reduce((max, row) => Math.max(max, row.length), 1)
    // Derive readable widths from the actual content when the caller did not
    // provide them. Student names must never be clipped by a fixed width.
    const widths = (sheet.widths && sheet.widths.length)
      ? sheet.widths
      : Array.from({ length: maxCols }, (_, columnIndex) => {
        let max = 10
        for (const row of rows) {
          const cell = row?.[columnIndex]
          if (cell === null || cell === undefined) continue
          max = Math.max(max, String(cell).length)
        }
        return Math.min(Math.max(max + 2, 10), 48)
      })

    const colsXml = widths.length
      ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Number(w) || 14}" customWidth="1"/>`).join('')}</cols>`
      : ''

    const sheetData = rows.map((row, r) => {
      const cells = row.map((cell, c) => {
        if (cell === null || cell === undefined || cell === '') {
          return `<c r="${colLetter(c)}${r + 1}"/>`
        }
        const style = r < titleRows ? 2 : r < titleRows + headerRows ? 4 : (typeof cell === 'string' && cell.length > 60 ? 3 : 0)
        if (typeof cell === 'number' && Number.isFinite(cell)) {
          return `<c r="${colLetter(c)}${r + 1}"${style ? ` s="${style}"` : ''}><v>${cell}</v></c>`
        }
        return `<c r="${colLetter(c)}${r + 1}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`
      }).join('')
      return `<row r="${r + 1}">${cells}</row>`
    }).join('')

    const lastRow = Math.max(rows.length, 1)
    const dimension = `A1:${colLetter(Math.max(maxCols - 1, 0))}${lastRow}`
    const freezeRows = Math.max(0, Math.min(Number(sheet.freezeRows) || 0, rows.length))
    const pane = freezeRows > 0
      ? `<pane ySplit="${freezeRows}" topLeftCell="A${freezeRows + 1}" activePane="bottomLeft" state="frozen"/>`
      : ''
    const view = `<sheetViews><sheetView workbookViewId="0"${sheet.rtl ? ' rightToLeft="1"' : ''}>${pane}</sheetView></sheetViews>`
    const autoFilter = sheet.autoFilter && rows.length > 1
      ? `<autoFilter ref="A${Math.min(titleRows + 1, rows.length)}:${colLetter(Math.max(maxCols - 1, 0))}${rows.length}"/>`
      : ''
    const sheetPr = sheet.landscape ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : ''
    const pageSetup = sheet.landscape
      ? '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
      : ''

    zip.file(`xl/worksheets/sheet${index + 1}.xml`, [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      sheetPr,
      `<dimension ref="${dimension}"/>`,
      view,
      '<sheetFormatPr defaultRowHeight="15"/>',
      colsXml,
      `<sheetData>${sheetData}</sheetData>`,
      autoFilter,
      pageSetup,
      '</worksheet>'
    ].join(''))
  })

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: XLSX_MIME })
}

// ---------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------

function runXml(text, { bold = false, size = 22, color = null } = {}) {
  const arabic = isArabic(text)
  const rPr = [
    bold ? '<w:b/>' : '',
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`,
    arabic ? '<w:rtl/>' : '',
    color ? `<w:color w:val="${color}"/>` : ''
  ].join('')
  return `<w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`
}

function paragraphXml(text, { style = null, bold = false, size = 22, align = null, bidi = false } = {}) {
  const arabic = isArabic(text) || bidi
  const pPr = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    arabic ? '<w:bidi/>' : '',
    align ? `<w:jc w:val="${align}"/>` : (arabic ? '<w:jc w:val="right"/>' : ''),
    '<w:spacing w:after="100" w:line="276" w:lineRule="auto"/>'
  ].join('')
  return `<w:p><w:pPr>${pPr}</w:pPr>${text === '' ? '' : runXml(text, { bold, size })}</w:p>`
}

function tableXml(block, rtl = true) {
  const headers = block.headers || []
  const rows = block.rows || []
  const cols = Math.max(headers.length, ...rows.map(r => r.length), 1)
  const width = Math.floor(9000 / cols)
  const grid = Array.from({ length: cols }, () => `<w:gridCol w:w="${width}"/>`).join('')
  const headerRow = headers.length
    ? `<w:tr>${headers.map(h => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:shd w:val="clear" w:fill="E8EFEA"/></w:tcPr>${paragraphXml(String(h), { bold: true, bidi: rtl })}</w:tc>`).join('')}</w:tr>`
    : ''
  const bodyRows = rows.map(row => {
    const cells = []
    for (let i = 0; i < cols; i++) {
      const value = row[i]
      cells.push(`<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${paragraphXml(value === null || value === undefined ? '' : String(value), { bidi: rtl })}</w:tc>`)
    }
    return `<w:tr>${cells.join('')}</w:tr>`
  }).join('')
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/>${rtl ? '<w:bidiVisual/>' : ''}<w:tblLook w:val="04A0"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${headerRow}${bodyRows}</w:tbl>`
}

/**
 * @param {{title:string, subtitle?:string, blocks:Array<object>, rtl?:boolean, landscape?:boolean}} doc
 * @returns {Promise<Uint8Array>}
 */
export async function buildDocx(doc) {
  const zip = new JSZip()
  const blocks = doc.blocks || []
  // Arabic-first is the historical default; pass rtl:false for French/LTR
  // documents so paragraphs and tables are not forced right-to-left.
  const rtl = doc.rtl === undefined || doc.rtl === null ? true : Boolean(doc.rtl)

  const body = blocks.map(block => {
    if (!block) return ''
    if (block.type === 'heading') {
      return paragraphXml(block.text, { style: block.level === 2 ? 'Heading2' : 'Heading1', bold: true, size: block.level === 2 ? 26 : 30, bidi: rtl })
    }
    if (block.type === 'paragraph') {
      return paragraphXml(block.text, { size: 22, bidi: rtl })
    }
    if (block.type === 'small') {
      return paragraphXml(block.text, { size: 18, color: '666666', bidi: rtl })
    }
    if (block.type === 'table') {
      return tableXml(block, rtl)
    }
    if (block.type === 'spacer') {
      return paragraphXml('', {})
    }
    return ''
  }).join('')

  const documentXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    '<w:body>',
    paragraphXml(doc.title || 'Performance Sportive', { style: 'Title', bold: true, size: 36, bidi: rtl }),
    doc.subtitle ? paragraphXml(doc.subtitle, { size: 20, color: '555555', bidi: rtl }) : '',
    body,
    `<w:sectPr><w:pgSz w:w="${doc.landscape ? 16838 : 11906}" w:h="${doc.landscape ? 11906 : 16838}"${doc.landscape ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/>${rtl ? '<w:bidi/><w:rtlGutter/>' : ''}</w:sectPr>`,
    '</w:body></w:document>'
  ].join('')

  zip.file('[Content_Types].xml', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
    '</Types>'
  ].join(''))

  zip.file('_rels/.rels', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>',
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>',
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>',
    '</Relationships>'
  ].join(''))

  zip.file('word/_rels/document.xml.rels', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '</Relationships>'
  ].join(''))

  zip.file('word/styles.xml', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>',
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>',
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>',
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>',
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>',
    '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/></w:tblBorders></w:tblPr></w:style>',
    '</w:styles>'
  ].join(''))

  zip.file('docProps/core.xml', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
    '<dc:title>Performance Sportive</dc:title>',
    '<dc:creator>Performance Sportive</dc:creator>',
    `<dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created>`,
    '</cp:coreProperties>'
  ].join(''))

  zip.file('docProps/app.xml', [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Performance Sportive</Application></Properties>'
  ].join(''))

  zip.file('word/document.xml', documentXml)

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: DOCX_MIME })
}

// ---------------------------------------------------------------------------
// PDF — selectable, searchable vector text.
//
// pdf-lib writes the glyphs as text (with ToUnicode maps) instead of flattening
// pages to images. pdf-lib-arabic performs Unicode bidi resolution and Arabic
// shaping, and the bundled Cairo fonts cover both Arabic and Latin script.
// ---------------------------------------------------------------------------

const PDF_MARGIN = 44
const PDF_CONTENT_BOTTOM = 58
const PDF_FOOTER_Y = 30
const FONT_FILES = { regular: 'Cairo_400Regular.ttf', bold: 'Cairo_700Bold.ttf' }

const PDF_COLORS = {
  ink: rgb(0.11, 0.16, 0.14),
  green: rgb(0.07, 0.29, 0.23),
  muted: rgb(0.42, 0.45, 0.43),
  header: rgb(0.91, 0.95, 0.92),
  line: rgb(0.74, 0.79, 0.76)
}

let fontBytesCache = null

async function loadFontFile(name) {
  const file = FONT_FILES[name]
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    const base = (typeof document !== 'undefined' && document.baseURI) || window.location.href
    const response = await fetch(new URL(`fonts/${file}`, base).href)
    if (!response.ok) throw new Error(`font_load_failed:${name}`)
    return new Uint8Array(await response.arrayBuffer())
  }
  // Node (the test suite) has no window. Read the same public asset from disk
  // using runtime builtins so browser bundlers never see a node: import.
  const nodeFs = process.getBuiltinModule('fs/promises')
  const nodePath = process.getBuiltinModule('path')
  const nodeUrl = process.getBuiltinModule('url')
  const root = nodePath.join(
    nodePath.dirname(nodeUrl.fileURLToPath(import.meta.url)), '..', '..', 'public', 'fonts'
  )
  return new Uint8Array(await nodeFs.readFile(nodePath.join(root, file)))
}

async function getFontBytes() {
  if (!fontBytesCache) {
    const [regular, bold] = await Promise.all([loadFontFile('regular'), loadFontFile('bold')])
    fontBytesCache = { regular, bold }
  }
  return fontBytesCache
}

function pdfDataUrlBytes(dataUrl) {
  const comma = String(dataUrl).indexOf(',')
  if (comma < 0) throw new Error('data_url_invalid')
  const body = String(dataUrl).slice(comma + 1)
  if (typeof atob === 'function') {
    const binary = atob(body)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  }
  return new Uint8Array(Buffer.from(body, 'base64'))
}

function cleanPdfText(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
}

/** Replace characters the Cairo font cannot encode so drawing never throws. */
function supportedText(layoutFont, value) {
  const text = cleanPdfText(value)
  if (!text) return ''
  const missing = findMissingCharacters(layoutFont, text)
  if (!missing.length) return text
  const unsupported = new Set(missing)
  return Array.from(text).map(char => (unsupported.has(char) ? ' ' : char)).join('')
}

function measureText(layoutFont, value, width, size, direction, lineHeight = 1.35) {
  const text = supportedText(layoutFont, value)
  if (!text) return { text: '', height: size * lineHeight, lineHeight }
  const layout = layoutText(layoutFont, text, {
    size,
    maxWidth: Math.max(20, width),
    direction,
    lineHeight
  })
  return { text, height: layout.height, lineHeight: layout.lineHeight }
}

async function embedLogoImage(doc, source) {
  if (!source) return null
  try {
    if (/^data:image\//i.test(source)) {
      const bytes = pdfDataUrlBytes(source)
      return /jpe?g/i.test(source.slice(0, 40))
        ? await doc.embedJpg(bytes)
        : await doc.embedPng(bytes)
    }
    if (/^https?:\/\//i.test(source) && typeof fetch === 'function') {
      const response = await fetch(source)
      if (!response.ok) return null
      const bytes = new Uint8Array(await response.arrayBuffer())
      const type = response.headers.get('content-type') || ''
      return /jpe?g/i.test(type) ? await doc.embedJpg(bytes) : await doc.embedPng(bytes)
    }
  } catch {
    return null
  }
  return null
}

/**
 * Build a real, text-based PDF from report blocks.
 *
 * @param {{title?:string, subtitle?:string, blocks?:Array<object>, lang?:string,
 *          rtl?:boolean, logoDataUrl?:string, generatedAt?:string}|Array<object>} input
 * @returns {Promise<Uint8Array>}
 */
export async function buildTextPdf(input = {}, options = {}) {
  const isDocument = input && !Array.isArray(input) && Array.isArray(input.blocks)
  const doc = isDocument ? input : {
    title: options.title || '',
    subtitle: options.subtitle || '',
    blocks: Array.isArray(input) ? input : [],
    lang: options.lang,
    rtl: options.rtl,
    logoDataUrl: options.logoDataUrl,
    generatedAt: options.generatedAt
  }
  const blocks = doc.blocks || []
  const lang = String(doc.lang || options.lang || 'fr').toLowerCase()
  const rtl = doc.rtl !== undefined && doc.rtl !== null
    ? Boolean(doc.rtl)
    : (options.rtl !== undefined && options.rtl !== null ? Boolean(options.rtl) : lang === 'ar')
  const direction = rtl ? 'rtl' : 'ltr'
  // Landscape documents simply swap the page dimensions. This is used for
  // wide result/attendance tables so columns are never clipped.
  const landscape = doc.landscape !== undefined && doc.landscape !== null
    ? Boolean(doc.landscape)
    : Boolean(options.landscape)
  const pageWidth = landscape ? PDF_PAGE_HEIGHT : PDF_PAGE_WIDTH
  const pageHeight = landscape ? PDF_PAGE_WIDTH : PDF_PAGE_HEIGHT
  const contentWidth = pageWidth - PDF_MARGIN * 2

  const fontBytes = await getFontBytes()
  const pdfDoc = await PDFDocument.create()
  pdfDoc.setTitle(cleanPdfText(doc.title || options.title || 'Performance Sportive'))
  pdfDoc.setAuthor('Performance Sportive')
  pdfDoc.setProducer('Performance Sportive')
  pdfDoc.setSubject(cleanPdfText(doc.subtitle || options.subtitle || ''))
  pdfDoc.catalog.set(PDFName.of('Lang'), PDFString.of(lang))

  const fonts = {
    regular: await embedTextFont(pdfDoc, fontBytes.regular),
    bold: await embedTextFont(pdfDoc, fontBytes.bold)
  }
  const layoutFonts = { regular: fonts.regular.font, bold: fonts.bold.font }
  const logo = await embedLogoImage(pdfDoc, doc.logoDataUrl || options.logoDataUrl)

  const pages = []
  let page = null
  let cursorY = 0

  const drawHeader = target => {
    const baseY = pageHeight - PDF_MARGIN
    let textWidth = contentWidth
    if (logo) {
      const size = 34
      target.drawImage(logo, {
        x: pageWidth - PDF_MARGIN - size,
        y: baseY - size,
        width: size,
        height: size
      })
      textWidth -= 44
    }
    if (doc.title) {
      drawTextBox(target, fonts.bold, supportedText(layoutFonts.bold, doc.title), {
        x: PDF_MARGIN, y: baseY - 12, width: textWidth, size: 15, direction,
        lineHeight: 1.2, color: PDF_COLORS.green
      })
    }
    if (doc.subtitle) {
      drawTextBox(target, fonts.regular, supportedText(layoutFonts.regular, doc.subtitle), {
        x: PDF_MARGIN, y: baseY - 32, width: textWidth, size: 9, direction,
        lineHeight: 1.2, color: PDF_COLORS.muted
      })
    }
    target.drawLine({
      start: { x: PDF_MARGIN, y: baseY - 46 },
      end: { x: pageWidth - PDF_MARGIN, y: baseY - 46 },
      thickness: 0.7,
      color: PDF_COLORS.line
    })
  }

  const beginPage = () => {
    page = pdfDoc.addPage([pageWidth, pageHeight])
    pages.push(page)
    drawHeader(page)
    cursorY = pageHeight - PDF_MARGIN - 60
  }

  const ensureSpace = needed => {
    if (cursorY - needed < PDF_CONTENT_BOTTOM) {
      beginPage()
      return true
    }
    return false
  }

  const drawTable = block => {
    const headers = (block.headers || []).map(value => (value === null || value === undefined ? '' : value))
    const rows = (block.rows || []).map(row => (Array.isArray(row) ? row : [row]))
    const columns = Math.max(headers.length, ...rows.map(row => row.length), 1)
    const columnWidth = contentWidth / columns
    const cellPad = 6
    const size = columns > 5 ? 7.5 : 8.5
    const pitch = 1.25

    const rowHeight = cells => {
      let height = size * pitch
      for (let column = 0; column < columns; column += 1) {
        const measured = measureText(
          layoutFonts.regular, cells[column], columnWidth - cellPad * 2, size, direction, pitch
        )
        height = Math.max(height, measured.height)
      }
      return height + cellPad
    }

    const drawRow = (cells, isHeader) => {
      const height = rowHeight(cells)
      ensureSpace(height)
      const top = cursorY
      const bottom = top - height
      if (isHeader) {
        page.drawRectangle({
          x: PDF_MARGIN, y: bottom, width: contentWidth, height, color: PDF_COLORS.header
        })
      }
      for (let column = 0; column < columns; column += 1) {
        const fontKey = isHeader ? 'bold' : 'regular'
        drawTextBox(page, fonts[fontKey], supportedText(layoutFonts[fontKey], cells[column]), {
          x: PDF_MARGIN + column * columnWidth + cellPad,
          y: top - cellPad - size,
          width: columnWidth - cellPad * 2,
          size,
          direction,
          lineHeight: pitch,
          color: PDF_COLORS.ink
        })
      }
      page.drawLine({
        start: { x: PDF_MARGIN, y: bottom },
        end: { x: pageWidth - PDF_MARGIN, y: bottom },
        thickness: 0.5,
        color: PDF_COLORS.line
      })
      for (let column = 0; column <= columns; column += 1) {
        const x = PDF_MARGIN + column * columnWidth
        page.drawLine({
          start: { x, y: top },
          end: { x, y: bottom },
          thickness: 0.4,
          color: PDF_COLORS.line
        })
      }
      cursorY = bottom - 4
    }

    if (headers.length) drawRow(headers, true)
    for (const row of rows) {
      if (headers.length && cursorY - rowHeight(row) < PDF_CONTENT_BOTTOM) {
        beginPage()
        drawRow(headers, true)
      }
      drawRow(row, false)
    }
    cursorY -= 8
  }

  beginPage()

  for (const block of blocks) {
    if (!block) continue
    if (block.type === 'spacer') {
      cursorY -= 10
      continue
    }
    if (block.type === 'table') {
      drawTable(block)
      continue
    }

    let size = 10
    let fontKey = 'regular'
    let color = PDF_COLORS.ink
    let gap = 10
    let pitch = 1.5
    if (block.type === 'heading') {
      size = block.level === 2 ? 12 : 15
      fontKey = 'bold'
      color = PDF_COLORS.green
      gap = block.level === 2 ? 8 : 12
      pitch = 1.25
    } else if (block.type === 'small') {
      size = 8
      color = PDF_COLORS.muted
      gap = 6
      pitch = 1.3
    }

    const measured = measureText(layoutFonts[fontKey], block.text, contentWidth, size, direction, pitch)
    ensureSpace(measured.height + gap)
    const layout = drawTextBox(page, fonts[fontKey], measured.text, {
      x: PDF_MARGIN,
      y: cursorY - size,
      width: contentWidth,
      size,
      direction,
      lineHeight: pitch,
      color
    })
    cursorY -= layout.height + gap
  }

  const total = pages.length
  const half = contentWidth / 2
  const generated = doc.generatedAt ? cleanPdfText(doc.generatedAt).slice(0, 40) : ''
  pages.forEach((target, index) => {
    const pageLabel = `${index + 1} / ${total}`
    const first = rtl ? pageLabel : generated
    const second = rtl ? generated : pageLabel
    target.drawLine({
      start: { x: PDF_MARGIN, y: PDF_FOOTER_Y + 14 },
      end: { x: pageWidth - PDF_MARGIN, y: PDF_FOOTER_Y + 14 },
      thickness: 0.5,
      color: PDF_COLORS.line
    })
    drawTextBox(target, fonts.regular, first, {
      x: PDF_MARGIN, y: PDF_FOOTER_Y, width: half, size: 8, direction,
      align: rtl ? 'end' : 'start', color: PDF_COLORS.muted
    })
    drawTextBox(target, fonts.regular, second, {
      x: PDF_MARGIN + half, y: PDF_FOOTER_Y, width: half, size: 8, direction,
      align: rtl ? 'start' : 'end', color: PDF_COLORS.muted
    })
  })

  // Object streams off keeps font and ToUnicode objects greppable in tests.
  return pdfDoc.save({ useObjectStreams: false })
}

/** Backward-compatible name used by reports and tests. */
export const buildPdf = buildTextPdf

export async function downloadPdf(blocks, filename, options = {}) {
  const bytes = await buildTextPdf(blocks, options)
  return downloadBytes(bytes, filename, PDF_MIME)
}

// ---------------------------------------------------------------------------
// CSV & download
// ---------------------------------------------------------------------------

export function buildCsv(rows) {
  const esc = value => {
    let s = value === null || value === undefined ? '' : String(value)
    // CSV formula injection guard: text that Excel could execute is prefixed
    // with an apostrophe. Numeric-looking strings (e.g. "-2.5") stay intact.
    if (typeof value === 'string'
      && /^[=+\-@\t\r]/.test(s)
      && !/^[+-]?\d+(?:[.,]\d+)?$/.test(s)) {
      s = `'${s}`
    }
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return '\uFEFF' + (rows || []).map(row => row.map(esc).join(',')).join('\r\n')
}

export function downloadBytes(bytes, filename, mimeType) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false
  const blob = new Blob([bytes], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  setTimeout(() => URL.revokeObjectURL(url), 1500)
  return true
}

export async function downloadXlsx(sheets, filename) {
  const bytes = await buildXlsx(sheets)
  return downloadBytes(bytes, filename, XLSX_MIME)
}

export async function downloadDocx(doc, filename) {
  const bytes = await buildDocx(doc)
  return downloadBytes(bytes, filename, DOCX_MIME)
}

export function downloadCsv(rows, filename) {
  const csv = buildCsv(rows)
  return downloadBytes(new TextEncoder().encode(csv), filename, 'text/csv;charset=utf-8')
}

export { XLSX_MIME, DOCX_MIME, PDF_MIME }
