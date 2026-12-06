// Pure student-import parser. It maps spreadsheet headers to application
// fields, validates every row and reports duplicates without writing anything.
// The UI shows this preview first; only explicitly valid rows are ever passed
// to the domain layer, which re-validates them before insertion.

import {
  serialToIso
} from './xlsx.js'

const HEADER_ALIASES = {
  code: [
    'code', 'student code', 'matricule', 'identifiant', 'id',
    'رقم', 'رقم التلميذ', 'رقم التلميذة', 'المعرف', 'الرمز', 'رقم التسجيل', 'معرف التلميذ'
  ],
  firstNameAr: [
    'firstnamear', 'first name ar', 'prenom ar', 'prénom ar', 'الاسم', 'الاسم الأول',
    'الاسم بالعربية', 'الاسم العربي', 'اسم التلميذ'
  ],
  lastNameAr: [
    'lastnamear', 'last name ar', 'nom ar', 'اللقب', 'اللقب بالعربية', 'اللقب العربي', 'لقب التلميذ'
  ],
  firstNameFr: [
    'firstnamefr', 'first name fr', 'prenom', 'prénom', 'prenom fr', 'prénom fr',
    'الاسم بالفرنسية', 'الاسم الفرنسي'
  ],
  lastNameFr: [
    'lastnamefr', 'last name fr', 'nom', 'nom fr', 'اللقب بالفرنسية', 'اللقب الفرنسي'
  ],
  gender: ['gender', 'sexe', 'genre', 'الجنس', 'النوع'],
  section: ['section', 'classe', 'classe/section', 'القسم', 'الفصل', 'القسم الدراسي', 'الصف'],
  birthDate: [
    'birthdate', 'birth date', 'date de naissance', 'datenaissance',
    'تاريخ الميلاد', 'تاريخ الولادة', 'تاريخ الميلاد (سنة-شهر-يوم)'
  ]
}

const FIELD_ORDER = ['code', 'firstNameAr', 'lastNameAr', 'firstNameFr', 'lastNameFr', 'gender', 'section', 'birthDate']

const REQUIRED_FIELDS = ['code', 'firstNameAr', 'lastNameAr', 'firstNameFr', 'lastNameFr']

const GENDER_ALIASES = {
  male: ['male', 'm', 'boy', 'garcon', 'garçon', 'homme', 'ذكر', 'ولد', 'بنين', 'طالب'],
  female: ['female', 'f', 'girl', 'fille', 'femme', 'انثى', 'أنثى', 'بنت', 'فتيات', 'طالبة']
}

function normalizeText(value) {
  return String(value === null || value === undefined ? '' : value)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const ALIAS_LOOKUP = new Map()
for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
  for (const alias of aliases) {
    const key = normalizeText(alias)
    if (key && !ALIAS_LOOKUP.has(key)) ALIAS_LOOKUP.set(key, field)
  }
}

export function detectStudentColumns(rows = []) {
  let best = null
  const limit = Math.min(rows.length, 10)
  for (let index = 0; index < limit; index += 1) {
    const cells = rows[index] || []
    const mapping = {}
    const duplicates = []
    cells.forEach((cell, column) => {
      const field = ALIAS_LOOKUP.get(normalizeText(cell))
      if (!field) return
      if (mapping[field] !== undefined) {
        duplicates.push(field)
        return
      }
      mapping[field] = column
    })
    const hasCode = mapping.code !== undefined
    const nameFields = ['firstNameAr', 'lastNameAr', 'firstNameFr', 'lastNameFr'].filter(field => mapping[field] !== undefined)
    const score = Object.keys(mapping).length
    if (hasCode && nameFields.length > 0 && (!best || score > best.score)) {
      best = { headerRow: index, mapping, duplicates, score }
    }
  }
  return best
}

export function normalizeGender(value) {
  const key = normalizeText(value)
  if (!key) return null
  for (const [gender, aliases] of Object.entries(GENDER_ALIASES)) {
    if (aliases.some(alias => normalizeText(alias) === key)) return gender
  }
  return null
}

function validDateParts(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function isoFromParts(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * Parse an ISO date, a DD/MM/YYYY date (Tunisian/French convention) or an
 * Excel serial date. A blank value is allowed and returns null. Ambiguous
 * numeric strings are only treated as serials when they fall in a plausible
 * Excel range, never guessed as day/month.
 */
export function parseStudentBirthDate(value) {
  if (value === null || value === undefined || value === '') return { iso: null, valid: true }
  if (typeof value === 'number') {
    const iso = serialToIso(value)
    return iso ? { iso, valid: true } : { iso: null, valid: false }
  }
  const text = String(value).trim()
  if (!text) return { iso: null, valid: true }
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const iso = serialToIso(Number(text))
    return iso ? { iso, valid: true } : { iso: null, valid: false }
  }
  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    return validDateParts(year, month, day)
      ? { iso: isoFromParts(year, month, day), valid: true }
      : { iso: null, valid: false }
  }
  match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (match) {
    const day = Number(match[1])
    const month = Number(match[2])
    const year = Number(match[3])
    return validDateParts(year, month, day)
      ? { iso: isoFromParts(year, month, day), valid: true }
      : { iso: null, valid: false }
  }
  return { iso: null, valid: false }
}

export function findSection(value, sections = []) {
  if (value === null || value === undefined || String(value).trim() === '') return null
  const raw = String(value).trim()
  const key = normalizeText(raw)
  return sections.find(section =>
    section.id === raw ||
    normalizeText(section.code) === key ||
    normalizeText(section.nameAr) === key ||
    normalizeText(section.nameFr) === key ||
    normalizeText(section.nameEn) === key
  ) || null
}

function isBlankRow(row) {
  return !(row || []).some(cell => String(cell === null || cell === undefined ? '' : cell).trim() !== '')
}

function rowMatchesHeader(row, headerRow) {
  if (!row || !headerRow) return false
  const left = row.map(normalizeText).filter(Boolean)
  const right = headerRow.map(normalizeText).filter(Boolean)
  return left.length > 0 && left.length === right.length && left.every((cell, index) => cell === right[index])
}

/**
 * Build a full preview for a sheet.
 *
 * @param {Array<Array<any>>} rows
 * @param {{sections?:Array<object>, existingStudents?:Array<object>, defaultSectionId?:string}} options
 * @returns {object}
 */
export function buildStudentImport(rows = [], options = {}) {
  const sections = options.sections || []
  const existingStudents = (options.existingStudents || []).filter(student => student.status !== 'archived')
  const defaultSectionId = options.defaultSectionId || ''
  const detected = detectStudentColumns(rows)
  if (!detected) {
    return {
      ok: false,
      error: 'missing_header',
      headerRow: null,
      columns: {},
      rows: [],
      total: 0,
      validCount: 0,
      rejectedCount: 0,
      duplicateCount: 0
    }
  }

  const { headerRow, mapping, duplicates } = detected
  const headerCells = rows[headerRow] || []
  const existingCodes = new Map(existingStudents.map(student => [String(student.code || '').toLowerCase(), student]))
  const firstCodeRows = new Map()
  const resultRows = []

  for (let index = headerRow + 1; index < rows.length; index += 1) {
    const row = rows[index] || []
    if (isBlankRow(row)) continue
    if (rowMatchesHeader(row, headerCells)) continue

    const valueOf = field => {
      const column = mapping[field]
      if (column === undefined) return ''
      const value = row[column]
      return value === null || value === undefined ? '' : value
    }

    const code = String(valueOf('code')).trim()
    const firstNameAr = String(valueOf('firstNameAr')).trim()
    const lastNameAr = String(valueOf('lastNameAr')).trim()
    const firstNameFr = String(valueOf('firstNameFr')).trim()
    const lastNameFr = String(valueOf('lastNameFr')).trim()
    const gender = normalizeGender(valueOf('gender'))
    const sectionValue = valueOf('section')
    const section = findSection(sectionValue, sections) ||
      (String(sectionValue).trim() === '' && defaultSectionId
        ? sections.find(item => item.id === defaultSectionId) || null
        : null)
    const birth = parseStudentBirthDate(valueOf('birthDate'))

    const errors = []
    if (!code) errors.push('required_code')
    if (!firstNameAr) errors.push('required_first_name_ar')
    if (!lastNameAr) errors.push('required_last_name_ar')
    if (!firstNameFr) errors.push('required_first_name_fr')
    if (!lastNameFr) errors.push('required_last_name_fr')
    if (!gender) errors.push('invalid_gender')
    if (!section) errors.push('unknown_section')
    if (!birth.valid) errors.push('invalid_birth_date')

    let duplicateOf = null
    const codeKey = code.toLowerCase()
    if (code && existingCodes.has(codeKey)) {
      errors.push('duplicate_existing')
      duplicateOf = existingCodes.get(codeKey)
    } else if (code && firstCodeRows.has(codeKey)) {
      errors.push('duplicate_in_file')
      duplicateOf = { rowNumber: firstCodeRows.get(codeKey) }
    } else if (code) {
      firstCodeRows.set(codeKey, index + 1)
    }

    const hasDuplicate = errors.includes('duplicate_existing') || errors.includes('duplicate_in_file')
    const hasOtherError = errors.some(error => !['duplicate_existing', 'duplicate_in_file'].includes(error))
    const status = hasOtherError ? 'rejected' : hasDuplicate ? 'duplicate' : 'valid'

    resultRows.push({
      rowNumber: index + 1,
      status,
      errors,
      duplicateOf: duplicateOf ? { rowNumber: duplicateOf.rowNumber || null, id: duplicateOf.id || null, code: duplicateOf.code || null } : null,
      data: {
        code,
        firstNameAr,
        lastNameAr,
        firstNameFr,
        lastNameFr,
        gender,
        sectionId: section ? section.id : '',
        birthDate: birth.iso
      }
    })
  }

  const validCount = resultRows.filter(row => row.status === 'valid').length
  const duplicateCount = resultRows.filter(row => row.status === 'duplicate').length
  const rejectedCount = resultRows.filter(row => row.status === 'rejected').length

  return {
    ok: true,
    error: null,
    headerRow: headerRow + 1,
    columns: mapping,
    duplicateHeaders: duplicates,
    rows: resultRows,
    total: resultRows.length,
    validCount,
    rejectedCount,
    duplicateCount
  }
}

export function importableStudentRows(result) {
  if (!result || !result.ok) return []
  return result.rows.filter(row => row.status === 'valid').map(row => row.data)
}

export const STUDENT_IMPORT_HEADERS = FIELD_ORDER.map(field => ({
  field,
  label: {
    code: 'code',
    firstNameAr: 'firstNameAr',
    lastNameAr: 'lastNameAr',
    firstNameFr: 'firstNameFr',
    lastNameFr: 'lastNameFr',
    gender: 'gender',
    section: 'section',
    birthDate: 'birthDate'
  }[field]
}))

export { HEADER_ALIASES, REQUIRED_FIELDS, normalizeText }
