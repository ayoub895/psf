// CSV format handler.
//
// CSV is a single-table format. Metadata is written as leading "label,value"
// rows so no information is lost compared with XLSX/PDF/DOCX, then the table
// follows. Multiple tables are concatenated with their titles as separators.

import {
  buildCsv
} from '../office.js'
import {
  metadataMatrix
} from './metadata.js'

export function buildCsvBytes(definition, tables, metadata) {
  const rows = []
  const meta = metadataMatrix(metadata)
  if (meta.length) {
    rows.push(...meta)
    rows.push([])
  }
  tables.forEach((table, index) => {
    if (tables.length > 1) {
      if (index > 0) rows.push([])
      rows.push([table.name || definition.title])
    }
    rows.push(...table.matrix)
  })
  // buildCsv already prefixes the UTF-8 BOM and guards formula injection.
  return new TextEncoder().encode(buildCsv(rows))
}
