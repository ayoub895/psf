// Central export system — shared constants.
//
// Every export-capable page goes through this module so filenames, formats,
// metadata and MIME types stay identical across the application.

export const EXPORT_APP_NAME = 'PERFORMANCE-SPORTIVE'
export const EXPORT_BRAND = 'Performance Sportive'

export const EXPORT_FORMATS = {
  csv: {
    id: 'csv',
    extension: 'csv',
    mime: 'text/csv;charset=utf-8',
    label: 'CSV'
  },
  xlsx: {
    id: 'xlsx',
    extension: 'xlsx',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    label: 'XLSX'
  },
  pdf: {
    id: 'pdf',
    extension: 'pdf',
    mime: 'application/pdf',
    label: 'PDF'
  },
  docx: {
    id: 'docx',
    extension: 'docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    label: 'DOCX'
  }
}

export const EXPORT_SECTION = {
  students: 'STUDENTS',
  student: 'STUDENT',
  results: 'RESULTS',
  comparison: 'COMPARISON',
  analysis: 'ANALYSIS',
  bmi: 'BMI',
  measurements: 'MEASUREMENTS',
  attendance: 'ATTENDANCE',
  hooper: 'HOOPER',
  studentReport: 'REPORT-STUDENT',
  groupReport: 'REPORT-GROUP',
  institutionReport: 'REPORT-INSTITUTION'
}

/** Local calendar date (not UTC) to avoid an off-by-one day near midnight. */
export function dateStamp(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(date.getTime())) return dateStamp(new Date())
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** Local date + time for metadata (YYYY-MM-DD HH:mm). */
export function dateTimeStamp(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(date.getTime())) return dateTimeStamp(new Date())
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${dateStamp(date)} ${hours}:${minutes}`
}

export function resolveFormat(format) {
  const key = String(format || '').toLowerCase()
  const resolved = EXPORT_FORMATS[key]
  if (!resolved) throw new Error(`unsupported_export_format:${format}`)
  return resolved
}
