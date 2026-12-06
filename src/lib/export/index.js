// Public entry point of the central export system.
//
// Pages import from here only:
//   import { downloadExport } from '../lib/export/index.js'
//   await downloadExport(definition, 'pdf')

export {
  EXPORT_APP_NAME,
  EXPORT_BRAND,
  EXPORT_FORMATS,
  EXPORT_SECTION,
  dateStamp,
  dateTimeStamp,
  resolveFormat
} from './constants.js'
export {
  buildExportFilename,
  sanitizeFilenamePart
} from './filename.js'
export {
  buildMetadata,
  metadataMatrix,
  metadataBlocks,
  metadataSubtitle
} from './metadata.js'
export {
  buildTable,
  columnWidths,
  detectRtl,
  formatCell,
  formatDate,
  formatNumber,
  normalizeColumns,
  validateTable
} from './table.js'
export {
  buildCsvBytes
} from './csvHandler.js'
export {
  buildXlsxBytes
} from './xlsxHandler.js'
export {
  buildPdfBytes
} from './pdfHandler.js'
export {
  buildDocxBytes
} from './docxHandler.js'
export {
  buildExport,
  downloadExport,
  exportFilename,
  prepareExport
} from './service.js'
export {
  analysisExportDefinition,
  attendanceExportDefinition,
  comparisonExportDefinition,
  hooperExportDefinition,
  individualAnalysisExportDefinition,
  measurementsExportDefinition,
  resultsExportDefinition,
  studentsExportDefinition
} from './datasets.js'
