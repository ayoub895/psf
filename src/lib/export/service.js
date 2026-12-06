// Central export service.
//
// One definition (title, metadata, columns, rows) feeds every format. Pages
// must not build XLSX/CSV/PDF/DOCX payloads themselves: they call
// buildExport() or downloadExport() from this module.
//
// A definition looks like:
// {
//   section: 'STUDENTS',            // filename section
//   data: 'LIST',                   // filename data label
//   title: '...', subtitle: '...',
//   lang: 'ar'|'fr'|'en',
//   rtl: boolean,                   // optional; derived from lang when omitted
//   landscape: boolean,             // optional PDF/XLSX orientation hint
//   logoDataUrl: string,            // optional, PDF only
//   generatedAt: string,            // optional, defaults to now
//   sectionLabel: '...',            // human label used in metadata
//   filename: { institution, year, group, test, date },
//   metadata: { institution, year, group, test, filters, units, recordCount },
//   tables: [{ name, title, columns: [{key,label,unit,type,width}], rows }]
// }

import {
  downloadBytes
} from '../office.js'
import {
  dateTimeStamp,
  resolveFormat
} from './constants.js'
import {
  buildExportFilename
} from './filename.js'
import {
  buildMetadata
} from './metadata.js'
import {
  buildTable,
  validateTable
} from './table.js'
import {
  buildCsvBytes
} from './csvHandler.js'
import {
  buildXlsxBytes
} from './xlsxHandler.js'
import {
  buildPdfBytes
} from './pdfHandler.js'
import {
  buildDocxBytes
} from './docxHandler.js'

const HANDLERS = {
  csv: buildCsvBytes,
  xlsx: buildXlsxBytes,
  pdf: buildPdfBytes,
  docx: buildDocxBytes
}

export function prepareExport(definition) {
  if (!definition || typeof definition !== 'object') throw new Error('export_definition_required')
  const rawTables = Array.isArray(definition.tables) ? definition.tables : []
  if (!rawTables.length) throw new Error('export_requires_table')

  const lang = definition.lang || 'fr'
  const generatedAt = definition.generatedAt || dateTimeStamp()
  const tables = rawTables.map((table, index) => {
    if (!table || !Array.isArray(table.columns) || table.columns.length === 0) {
      throw new Error(`export_table_requires_columns:${index}`)
    }
    const built = buildTable({
      columns: table.columns,
      rows: Array.isArray(table.rows) ? table.rows : [],
      rtl: definition.rtl,
      lang
    })
    const validation = validateTable(built)
    if (!validation.ok) throw new Error(`export_table_invalid:${validation.errors.join(',')}`)
    return {
      ...built,
      name: table.name || definition.title || `Table ${index + 1}`,
      title: table.title || definition.title || ''
    }
  })

  const rtl = definition.rtl === undefined || definition.rtl === null
    ? tables[0].rtl
    : Boolean(definition.rtl)
  const recordCount = Number.isFinite(Number(definition.recordCount))
    ? Number(definition.recordCount)
    : tables.reduce((sum, table) => sum + table.rows.length, 0)

  const metadataInput = { ...(definition.metadata || {}), lang, recordCount }
  if (definition.sectionLabel) metadataInput.section = definition.sectionLabel
  const metadata = buildMetadata(metadataInput)

  return {
    definition: { ...definition, lang, rtl, generatedAt },
    tables,
    metadata,
    recordCount
  }
}

/**
 * Build the export bytes without touching the DOM. Used by pages, tests and
 * the download wrapper.
 * @returns {Promise<{filename:string, bytes:Uint8Array, mime:string, format:string,
 *                    tables:Array, metadata:Array}>}
 */
export async function buildExport(definition, format) {
  const resolved = resolveFormat(format)
  const prepared = prepareExport(definition)
  const doc = prepared.definition
  const handler = HANDLERS[resolved.id]
  if (!handler) throw new Error(`unsupported_export_format:${resolved.id}`)

  const filename = buildExportFilename({
    ...(definition.filename || {}),
    section: definition.section,
    data: definition.data,
    format: resolved.id
  })
  const bytes = await handler(doc, prepared.tables, prepared.metadata)
  return {
    filename,
    bytes,
    mime: resolved.mime,
    format: resolved.id,
    tables: prepared.tables,
    metadata: prepared.metadata,
    recordCount: prepared.recordCount
  }
}

/** Build then trigger a browser download. Returns downloaded:false in Node. */
export async function downloadExport(definition, format) {
  const built = await buildExport(definition, format)
  const downloaded = downloadBytes(built.bytes, built.filename, built.mime)
  return { ...built, downloaded }
}

/** Filename preview for menus/tests, without building the file. */
export function exportFilename(definition, format) {
  const resolved = resolveFormat(format)
  return buildExportFilename({
    ...(definition.filename || {}),
    section: definition.section,
    data: definition.data,
    format: resolved.id
  })
}
