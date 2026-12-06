// Validates a downloaded Office file: confirms ZIP magic bytes and required
// OOXML parts. Usage: node tests/validate-download.mjs <file> [xlsx|docx]
import {
  readFile
} from 'node:fs/promises'
import JSZip from 'jszip'

const file = process.argv[2]
const kind = process.argv[3] || (file && file.endsWith('.docx') ? 'docx' : 'xlsx')
if (!file) {
  console.error('usage: node tests/validate-download.mjs <file> [xlsx|docx]')
  process.exit(2)
}

const bytes = await readFile(file)
const magic = bytes[0] === 0x50 && bytes[1] === 0x4b
const zip = await JSZip.loadAsync(bytes)
const names = Object.keys(zip.files)
const required = kind === 'docx'
  ? ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml']
  : ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']
const missing = required.filter(part => !zip.file(part))
const sheet = kind === 'docx'
  ? await zip.file('word/document.xml').async('string')
  : await zip.file('xl/worksheets/sheet1.xml').async('string')

const result = {
  file,
  kind,
  size: bytes.length,
  zipMagic: magic,
  parts: names.length,
  missing,
  containsStudentName: /Ben Ali|يوسف|Youssef/.test(sheet),
  containsScoreColumn: /العدد المسند|Assigned|attribu|Score|النقطة/.test(sheet)
}
console.log(JSON.stringify(result, null, 2))
if (!magic || missing.length > 0) process.exit(1)
