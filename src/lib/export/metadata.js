// Shared metadata generator.
//
// Metadata is generated from values that actually exist. Empty fields are
// omitted rather than invented. Labels are exported independently of the UI
// dictionary so files stay readable even when the app language changes.

import {
  dateTimeStamp,
  EXPORT_BRAND
} from './constants.js'

const LABELS = {
  ar: {
    app: 'التطبيق',
    institution: 'المؤسسة',
    section: 'القسم',
    exportedAt: 'تاريخ التصدير',
    year: 'السنة الدراسية',
    group: 'المجموعة',
    test: 'الاختبار',
    filters: 'الفلاتر المطبقة',
    records: 'عدد السجلات',
    units: 'الوحدات'
  },
  fr: {
    app: 'Application',
    institution: 'Institution',
    section: 'Section',
    exportedAt: 'Date d’export',
    year: 'Année de formation',
    group: 'Groupe',
    test: 'Test',
    filters: 'Filtres appliqués',
    records: 'Nombre d’enregistrements',
    units: 'Unités'
  },
  en: {
    app: 'Application',
    institution: 'Institution',
    section: 'Section',
    exportedAt: 'Exported at',
    year: 'Training year',
    group: 'Group',
    test: 'Test',
    filters: 'Applied filters',
    records: 'Record count',
    units: 'Units'
  }
}

function labelsFor(lang) {
  return LABELS[String(lang || 'fr').toLowerCase()] || LABELS.fr
}

/**
 * @returns {Array<{key:string,label:string,value:string}>}
 */
export function buildMetadata(input = {}) {
  const lang = String(input.lang || 'fr').toLowerCase()
  const labels = labelsFor(lang)
  const filters = Array.isArray(input.filters)
    ? input.filters.map(item => String(item || '').trim()).filter(Boolean)
    : []
  const entries = [
    ['app', labels.app, input.appName || EXPORT_BRAND],
    ['institution', labels.institution, input.institution],
    ['section', labels.section, input.section],
    ['exportedAt', labels.exportedAt, input.exportedAt || dateTimeStamp()],
    ['year', labels.year, input.year],
    ['group', labels.group, input.group],
    ['test', labels.test, input.test],
    ['filters', labels.filters, filters.join(' · ')],
    ['records', labels.records, Number.isFinite(Number(input.recordCount)) ? String(input.recordCount) : ''],
    ['units', labels.units, input.units]
  ]
  return entries
    .map(([key, label, value]) => ({ key, label, value: value === null || value === undefined ? '' : String(value).trim() }))
    .filter(entry => entry.value !== '')
}

export function metadataMatrix(metadata = []) {
  return metadata.map(entry => [entry.label, entry.value])
}

export function metadataBlocks(metadata = []) {
  return metadata.map(entry => ({ type: 'small', text: `${entry.label}: ${entry.value}` }))
}

export function metadataSubtitle(metadata = [], fallback = '') {
  const parts = metadata
    .filter(entry => ['institution', 'year', 'section', 'test'].includes(entry.key))
    .map(entry => entry.value)
  return parts.length ? parts.join(' — ') : fallback
}
