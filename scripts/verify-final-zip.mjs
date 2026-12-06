// Independent verification of a PERFORMANCE SPORTIVE delivery archive.
// It does not trust the builder's report: it rebuilds the expected manifest
// from the working tree, compares every extracted byte to its source file,
// rescans for secrets and obsolete RPC forms, checks CRC32, duplicate names,
// unsafe paths and the SHA-256 sidecar.
//
// Usage:
//   node scripts/verify-final-zip.mjs --name PERFORMANCE-SPORTIVE-FINAL-VERIFIED-2026-12-02.zip
//   node scripts/verify-final-zip.mjs --name <archive.zip> --out <directory>
//
// Local file work only.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function argValue(flag, fallback = null) {
  const index = process.argv.indexOf(flag)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}

const zipName = argValue('--name', 'PERFORMANCE-SPORTIVE-FINAL-VERIFIED.zip')
if (path.basename(zipName) !== zipName || !/\.zip$/i.test(zipName)) {
  console.error('Refusing an unsafe archive name. Use --name <file.zip> without directories.')
  process.exit(1)
}

const outDir = path.resolve(argValue('--out', appDir))
const zipPath = path.join(outDir, zipName)
const baseName = zipName.replace(/\.zip$/i, '')
const sidecarPath = `${zipPath}.sha256`
const builderReportPath = path.join(outDir, `${baseName}.verification.json`)
const outputPath = path.join(outDir, `${baseName}.independent-verification.json`)

const skipDir = /^(node_modules|\.git|\.vite|\.cache|dist-cache|dist-audit|CLEANUP-QUARANTINE|_PRE_.*|.*-temp.*|backups?)$/i
const skipFile = /(^|\/)(?:\.env(?:\..+)?|env\.production|env\.local|\.DS_Store|Thumbs\.db|.*\.verification\.json|.*\.independent-verification\.json|NEW_ZIP_VERIFICATION\.json|INDEPENDENT_ZIP_VERIFICATION\.json|ZIP_VERIFICATION\.json)$|\.zip$|\.sha256$|\.log$|\.tmp$/i
const binary = /\.(png|jpe?g|gif|ico|ttf|woff2?|pdf|webp|xlsx|docx)$/i

function expectedFiles(dir, base = '') {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (skipDir.test(entry.name) || skipFile.test(rel)) continue
      out.push(...expectedFiles(path.join(dir, entry.name), rel))
    } else if (entry.isFile() && !skipFile.test(rel)) {
      out.push(rel)
    }
  }
  return out.sort()
}

/** Read the real central directory so duplicate names cannot hide behind JSZip. */
function centralDirectoryNames(buffer) {
  const eocdSignature = 0x06054b50
  let eocd = -1
  for (let index = buffer.length - 22; index >= 0; index -= 1) {
    if (buffer.readUInt32LE(index) === eocdSignature) { eocd = index; break }
  }
  if (eocd < 0) throw new Error('end_of_central_directory_not_found')
  const count = buffer.readUInt16LE(eocd + 10)
  const offset = buffer.readUInt32LE(eocd + 16)
  const names = []
  let cursor = offset
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error(`bad_central_header:${index}`)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    names.push(buffer.slice(cursor + 46, cursor + 46 + nameLength).toString('utf8'))
    cursor += 46 + nameLength + extraLength + commentLength
  }
  return names
}

const checks = []
const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail })

if (!fs.existsSync(zipPath)) {
  const result = { ok: false, fatal: `missing ${zipName}`, checks }
  fs.writeFileSync(outputPath, JSON.stringify(result, null, 2) + '\n')
  console.error(result.fatal)
  process.exit(1)
}

const bytes = fs.readFileSync(zipPath)
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase()
const sidecar = fs.existsSync(sidecarPath) ? fs.readFileSync(sidecarPath, 'utf8') : ''
const builderReport = fs.existsSync(builderReportPath)
  ? JSON.parse(fs.readFileSync(builderReportPath, 'utf8'))
  : null

check('sha256 sidecar matches archive bytes', sidecar.includes(sha256), { computed: sha256 })
check('builder report hash agrees with independent hash', builderReport?.sha256 === sha256)

const zip = await JSZip.loadAsync(bytes, { checkCRC32: true })
const entries = Object.values(zip.files).filter(entry => !entry.dir).map(entry => entry.name).sort()
const expected = expectedFiles(appDir)

let rawNames = []
try {
  rawNames = centralDirectoryNames(bytes)
} catch (error) {
  check('central directory can be parsed', false, String(error?.message || error))
}
check('no duplicate archive paths in central directory', rawNames.length === new Set(rawNames).size, {
  entries: rawNames.length,
  unique: new Set(rawNames).size
})
check('archive entry count matches expected project manifest',
  entries.length === expected.length,
  { archive: entries.length, expected: expected.length })
check('archive entry names exactly match expected manifest',
  JSON.stringify(entries) === JSON.stringify(expected),
  {
    missing: expected.filter(name => !entries.includes(name)),
    unexpected: entries.filter(name => !expected.includes(name))
  })

const unsafePaths = entries.filter(name =>
  name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.includes('\\') || name.split('/').includes('..')
)
check('no absolute, traversal or backslash paths', unsafePaths.length === 0, unsafePaths)

let byteMismatches = []
let secrets = []
let oldRpc = 0
let schemaRpc = 0
let staleArchiveNames = []
for (const name of entries) {
  const content = await zip.files[name].async('nodebuffer')
  const source = path.join(appDir, name)
  if (!fs.existsSync(source) || !content.equals(fs.readFileSync(source))) byteMismatches.push(name)
  if (/PERFORMANCE-SPORTIVE-REAL-PRODUCTION|ZIP_VERIFICATION\.json/.test(name)) staleArchiveNames.push(name)
  if (binary.test(name)) continue

  const text = content.toString('utf8')
  const jwt = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/
  const secretKey = /sb_secret_[A-Za-z0-9_-]{12,}/
  if (jwt.test(text)) secrets.push({ file: name, pattern: 'jwt_like_key' })
  if (secretKey.test(text)) secrets.push({ file: name, pattern: 'supabase_secret_key' })
  if (text.includes(['xbjthetphq', 'xdhwufkmly'].join(''))) {
    secrets.push({ file: name, pattern: 'obsolete_project_reference' })
  }
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim()
    if (/^(#|--|\/\/|\*)/.test(t)) continue
    if (/^\s*(?:(?:VITE_|SUPABASE_)?SERVICE[_-]?ROLE(?:_KEY)?|SB_SECRET_KEY)\s*=/i.test(line)) {
      secrets.push({ file: name, pattern: 'service_role_value' })
    }
    if (/^\s*(?:SMTP|SMTP_HOST|SMTP_PORT|SMTP_LOGIN)?_*(?:PASSWORD|PASS)\s*=/i.test(line)) {
      secrets.push({ file: name, pattern: 'smtp_password_value' })
    }
  }
  if (/^src\/.*\.(js|jsx)$/.test(name) || /^supabase\/functions\/.*\.ts$/.test(name) || /^dist\/assets\/.*\.js$/.test(name)) {
    oldRpc += [...text.matchAll(/\.rpc\(\s*['"`]app\./g)].length
    schemaRpc += [...text.matchAll(/\.schema\(['"`]app['"`]\)\.rpc\(/g)].length
  }
}

check('every archived byte equals its source file', byteMismatches.length === 0, byteMismatches)
check('no secret-like values in archive', secrets.length === 0, secrets)
check('no stale archive names inside archive', staleArchiveNames.length === 0, staleArchiveNames)
check('no obsolete .rpc(\'app.name\') calls', oldRpc === 0, { count: oldRpc })
check('schema-scoped app RPC calls are present', schemaRpc >= 19, { count: schemaRpc })

const required = [
  'package.json', 'package-lock.json', 'index.html', 'vite.config.js',
  'env.example',
  'src/App.jsx', 'src/pages/StudentsPage.jsx', 'src/pages/PlatformOwnerDashboard.jsx',
  'src/lib/db.js', 'src/lib/permissions.js', 'src/lib/office.js',
  'src/lib/supabase/invitationService.js', 'src/lib/supabase/accountService.js',
  'src/lib/supabase/authCallback.js',
  'src/lib/supabase/authService.js', 'src/lib/supabase/repositories.js',
  'src/lib/supabaseClient.js',
  'supabase/migrations/0013_add_platform_owner_role.sql',
  'supabase/migrations/0014_platform_owner_identity.sql',
  'supabase/migrations/0015_platform_owner_runtime_compatibility.sql',
  'supabase/migrations/0016_platform_owner_account_lifecycle.sql',
  'supabase/migrations/20261206000000_0038_invitation_acceptance_immediate_activation.sql',
  'supabase/migrations/20261206010000_0039_year_scoped_program_cleanup.sql',
  'supabase/migrations/20261206020000_0040_invitation_acceptance_idempotent.sql',
  'dist/index.html', 'wrangler.jsonc', 'supabase/MASTER_SETUP.sql',
  'supabase/config.toml', 'supabase/functions/_shared/server.ts',
  'supabase/functions/invitation-email/index.ts',
  'supabase/functions/account-management/index.ts',
  'supabase/functions/invitation-expiry/index.ts',
  'supabase/functions/membership-decision/index.ts',
  'public/fonts/Cairo_400Regular.ttf', 'public/fonts/Cairo_700Bold.ttf',
  'public/sw.js', 'public/_headers', 'dist/robots.txt', 'dist/manifest.webmanifest',
  'tests/db.test.js', 'tests/roles-and-invitations.test.js',
  'tests/invitation-session.test.js',
  'scripts/build-final-zip.mjs', 'scripts/verify-final-zip.mjs',
  'supabase/docs/AUTH_INVITATION_WORKFLOW.md',
  'BUILD_REQUIRED_BEFORE_DEPLOYMENT.md',
  'reports/FINAL_DELIVERY_REPORT_2026-12-06.md'
]
const missingRequired = required.filter(name => !entries.includes(name))
check('all required deployment, test and documentation files present',
  missingRequired.length === 0, missingRequired)

const result = {
  zip: zipName,
  verifiedAt: new Date().toISOString(),
  bytes: bytes.length,
  sha256,
  entries: entries.length,
  checks,
  passed: checks.filter(item => item.ok).length,
  failed: checks.filter(item => !item.ok).length,
  ok: checks.every(item => item.ok)
}
fs.writeFileSync(outputPath, JSON.stringify(result, null, 2) + '\n')
console.log(JSON.stringify(result, null, 2))
if (!result.ok) process.exitCode = 1
