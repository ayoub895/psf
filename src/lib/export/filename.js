// Central filename generator.
//
// Shape: PERFORMANCE-SPORTIVE_<SECTION>_<DATA>_<DATE>.<ext>
// Extra context (institution, year, group, test) is inserted before the date
// only when it is actually available. The result is Windows-safe: forbidden
// characters are removed, trailing dots/spaces are trimmed, reserved device
// names are escaped and the total length is bounded.

import {
  EXPORT_APP_NAME,
  dateStamp,
  resolveFormat
} from './constants.js'

const FORBIDDEN_CHARS = /[<>:"/\\|?*\u0000-\u001F]/g
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const MAX_PART = 80
const MAX_FILENAME = 140

export function sanitizeFilenamePart(value, fallback = '') {
  let text = String(value === null || value === undefined ? '' : value)
    .normalize('NFC')
    .replace(FORBIDDEN_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  if (!text) text = String(fallback || '').trim()
  if (!text) return ''
  if (RESERVED_NAMES.test(text)) text = `_${text}`
  return text.slice(0, MAX_PART).trim()
}

function upperPart(value, fallback = '') {
  return sanitizeFilenamePart(value, fallback).toUpperCase()
}

/**
 * @param {{section?:string, data?:string, institution?:string, year?:string,
 *          group?:string, test?:string, date?:string, format?:string}} input
 * @returns {string} Windows-safe filename with the requested extension.
 */
export function buildExportFilename(input = {}) {
  const format = resolveFormat(input.format || 'xlsx')
  const section = upperPart(input.section, 'DATA')
  const data = upperPart(input.data)
  const context = [
    sanitizeFilenamePart(input.institution),
    sanitizeFilenamePart(input.year),
    sanitizeFilenamePart(input.group),
    sanitizeFilenamePart(input.test)
  ].filter(Boolean)

  const parts = [EXPORT_APP_NAME, section, data, ...context, sanitizeFilenamePart(input.date || dateStamp())]
    .filter(Boolean)

  let name = parts.join('_')
  if (name.length > MAX_FILENAME) {
    name = name.slice(0, MAX_FILENAME).replace(/[._-]+$/g, '')
  }
  return `${name}.${format.extension}`
}
