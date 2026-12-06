// XLSX format handler.
//
// Metadata is a dedicated worksheet; every data table gets its own worksheet
// with a title row, a styled header row, frozen header, AutoFilter and
// readable column widths. All sheets derive from the same built tables as the
// other formats, so values and order cannot drift.

import {
  buildXlsx
} from '../office.js'
import {
  metadataMatrix
} from './metadata.js'

const META_SHEET = { ar: 'بيانات التصدير', fr: 'Métadonnées', en: 'Metadata' }
const FIELD_LABEL = { ar: 'الحقل', fr: 'Champ', en: 'Field' }
const VALUE_LABEL = { ar: 'القيمة', fr: 'Valeur', en: 'Value' }

function langKey(lang) {
  const key = String(lang || 'fr').toLowerCase()
  return META_SHEET[key] ? key : 'fr'
}

export async function buildXlsxBytes(definition, tables, metadata) {
  const lang = langKey(definition.lang)
  const sheets = []

  if (metadata.length) {
    sheets.push({
      name: META_SHEET[lang],
      rows: [[FIELD_LABEL[lang], VALUE_LABEL[lang]], ...metadataMatrix(metadata)],
      headerRows: 1,
      freezeRows: 1,
      rtl: definition.rtl,
      widths: [28, 60]
    })
  }

  for (const table of tables) {
    const leading = [[table.title || definition.title]]
    if (definition.subtitle) leading.push([definition.subtitle])
    leading.push([])
    sheets.push({
      name: table.name || definition.title,
      rows: [...leading, ...table.matrix],
      titleRows: leading.length,
      headerRows: 1,
      widths: table.widths,
      rtl: table.rtl,
      freezeRows: leading.length + 1,
      autoFilter: true,
      landscape: Boolean(definition.landscape || table.columns.length > 6)
    })
  }

  return buildXlsx(sheets)
}
