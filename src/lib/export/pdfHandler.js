// PDF format handler.
//
// PDF blocks are derived from the same tables as every other format. Metadata
// is rendered as a header block, wide tables automatically switch the document
// to landscape, and the Arabic font/ RTL handling lives in office.js.

import {
  buildTextPdf
} from '../office.js'

export async function buildPdfBytes(definition, tables, metadata) {
  const blocks = []
  if (metadata.length) {
    for (const entry of metadata) blocks.push({ type: 'small', text: `${entry.label}: ${entry.value}` })
    blocks.push({ type: 'spacer' })
  }
  tables.forEach((table, index) => {
    if (tables.length > 1) blocks.push({ type: 'heading', level: 2, text: table.name || definition.title })
    blocks.push({ type: 'table', headers: table.header, rows: table.rows })
    if (index < tables.length - 1) blocks.push({ type: 'spacer' })
  })

  return buildTextPdf({
    title: definition.title,
    subtitle: definition.subtitle || '',
    blocks,
    lang: definition.lang,
    rtl: definition.rtl,
    logoDataUrl: definition.logoDataUrl,
    generatedAt: definition.generatedAt,
    landscape: Boolean(definition.landscape || tables.some(table => table.columns.length > 7))
  })
}
