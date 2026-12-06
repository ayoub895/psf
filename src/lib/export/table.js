// Shared table formatter.
//
// A table is the single source of truth for every export format. Columns are
// declared once (label, key, unit, type, width) and the same matrix feeds
// XLSX, CSV, PDF and DOCX, which guarantees that every format contains the
// same rows in the same order.

const EMPTY = ''

export function formatNumber(value) {
  if (value === null || value === undefined || value === '') return EMPTY
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return EMPTY
    // Never round here: results must keep their stored precision.
    return String(value)
  }
  return String(value)
}

export function formatDate(value) {
  if (value === null || value === undefined || value === '') return EMPTY
  const text = String(value)
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/)
  return match ? match[1] : text
}

export function formatCell(value, column = {}) {
  if (value === null || value === undefined) return EMPTY
  if (column.type === 'number') {
    const numeric = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(numeric) ? numeric : formatNumber(value)
  }
  if (column.type === 'date') return formatDate(value)
  if (column.type === 'boolean') {
    if (value === true) return column.trueLabel || '1'
    if (value === false) return column.falseLabel || '0'
    return String(value)
  }
  // Auto mode: numbers stay numbers so XLSX keeps numeric cells instead of
  // silently converting measurements/results to text.
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return String(value)
}

export function normalizeColumns(columns = []) {
  const seen = new Set()
  return columns.map((column, index) => {
    const key = String(column.key || `col_${index + 1}`)
    if (seen.has(key)) throw new Error(`duplicate_export_column:${key}`)
    seen.add(key)
    return {
      key,
      label: String(column.label || key),
      unit: column.unit ? String(column.unit) : '',
      type: column.type || 'text',
      width: Number.isFinite(Number(column.width)) ? Number(column.width) : null,
      trueLabel: column.trueLabel,
      falseLabel: column.falseLabel
    }
  })
}

function valueFor(row, column, index) {
  if (Array.isArray(row)) return row[index]
  if (row && Object.prototype.hasOwnProperty.call(row, column.key)) return row[column.key]
  return EMPTY
}

/**
 * @param {{columns:Array<object>, rows:Array<object|Array>, rtl?:boolean, lang?:string}} input
 * @returns {{columns:Array<object>, rows:Array<Array<any>>, header:Array<string>, matrix:Array<Array<any>>, rtl:boolean, widths:number[]}}
 */
export function buildTable({ columns = [], rows = [], rtl = false, lang = 'fr' } = {}) {
  const normalized = normalizeColumns(columns)
  if (!normalized.length) throw new Error('export_table_requires_columns')
  const list = Array.isArray(rows) ? rows : []
  const body = list.map(row => normalized.map((column, index) => formatCell(valueFor(row, column, index), column)))
  const header = normalized.map(column => (column.unit ? `${column.label} (${column.unit})` : column.label))
  const matrix = [header, ...body]
  return {
    columns: normalized,
    rows: body,
    header,
    matrix,
    rtl: Boolean(rtl || String(lang).toLowerCase() === 'ar'),
    widths: columnWidths(matrix, normalized)
  }
}

/** Compute readable widths from the actual content, without truncating names. */
export function columnWidths(matrix, columns = []) {
  const columnCount = Math.max(0, ...matrix.map(row => (Array.isArray(row) ? row.length : 0)))
  return Array.from({ length: columnCount }, (_, index) => {
    const declared = columns[index]?.width
    if (declared) return declared
    let max = 10
    for (const row of matrix) {
      const text = row?.[index]
      if (text === null || text === undefined) continue
      max = Math.max(max, String(text).length)
    }
    return Math.min(Math.max(max + 2, 10), 48)
  })
}

export function validateTable(table) {
  const errors = []
  if (!table || !Array.isArray(table.columns) || table.columns.length === 0) {
    errors.push('missing_columns')
  }
  if (!table || !Array.isArray(table.matrix) || table.matrix.length === 0) {
    errors.push('missing_rows')
  }
  if (table && Array.isArray(table.matrix)) {
    const width = table.columns?.length || 0
    for (const row of table.matrix) {
      if (!Array.isArray(row) || row.length !== width) {
        errors.push('ragged_row')
        break
      }
    }
  }
  return { ok: errors.length === 0, errors }
}

export function detectRtl({ lang, texts = [] } = {}) {
  if (String(lang || '').toLowerCase() === 'ar') return true
  return texts.some(text => /[\u0600-\u06FF]/.test(String(text || '')))
}
