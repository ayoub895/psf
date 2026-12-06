// DOCX format handler.
//
// DOCX mirrors the PDF block structure: metadata header, one heading per table
// and one editable Word table per dataset. Paragraph/table direction follows
// the document language (RTL for Arabic, LTR for French/English).

import {
  buildDocx
} from '../office.js'

export async function buildDocxBytes(definition, tables, metadata) {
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

  return buildDocx({
    title: definition.title,
    subtitle: definition.subtitle || '',
    blocks,
    rtl: definition.rtl,
    landscape: Boolean(definition.landscape || tables.some(table => table.columns.length > 7))
  })
}
