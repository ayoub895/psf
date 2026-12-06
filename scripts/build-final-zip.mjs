// Builds a uniquely named PERFORMANCE SPORTIVE distributable and verifies it.
// Local file work only: no network, no SQL, no Supabase/dashboard operation.
//
// Usage:
//   node scripts/build-final-zip.mjs --name PERFORMANCE-SPORTIVE-FINAL-VERIFIED-2026-12-02.zip
//   node scripts/build-final-zip.mjs --name <archive.zip> --out <directory>
//
// Safety: an existing archive is never overwritten. The default name contains a
// timestamp so repeated runs cannot silently replace a preserved delivery.

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function argValue(flag, fallback = null) {
  const index = process.argv.indexOf(flag)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}

function stamp() {
  return new Date().toISOString().replace(/\.\d+Z$/, '').replace(/[-:]/g, '').replace('T', '-')
}

const zipName = argValue('--name', `PERFORMANCE-SPORTIVE-FINAL-VERIFIED-${stamp()}.zip`)
if (path.basename(zipName) !== zipName || !/\.zip$/i.test(zipName)) {
  console.error('Refusing an unsafe archive name. Use --name <file.zip> without directories.')
  process.exit(1)
}

const outDir = path.resolve(argValue('--out', appDir))
fs.mkdirSync(outDir, { recursive: true })
const zipPath = path.join(outDir, zipName)
const baseName = zipName.replace(/\.zip$/i, '')
const resultPath = path.join(outDir, `${baseName}.verification.json`)
const sidecarPath = `${zipPath}.sha256`

if (fs.existsSync(zipPath)) {
  console.error(`Refusing to overwrite the existing archive: ${zipPath}`)
  console.error('Choose a new --name; preserved archives must never be replaced.')
  process.exit(1)
}

const EXCLUDED_DIR_RE = /^(node_modules|\.git|\.vite|\.cache|dist-cache|dist-audit|CLEANUP-QUARANTINE|_PRE_.*|.*-temp.*|backups?)$/i
const EXCLUDED_FILE_RE = /(^|\/)(?:\.env(?:\..+)?|env\.production|env\.local|\.DS_Store|Thumbs\.db|.*\.verification\.json|.*\.independent-verification\.json|NEW_ZIP_VERIFICATION\.json|INDEPENDENT_ZIP_VERIFICATION\.json|ZIP_VERIFICATION\.json)$|\.zip$|\.sha256$|\.log$|\.tmp$/i
const BINARY_RE = /\.(png|jpe?g|gif|ico|ttf|woff2?|pdf|webp|xlsx|docx)$/i

const REQUIRED = [
  'package.json',
  'package-lock.json',
  'index.html',
  'vite.config.js',
  'wrangler.jsonc',
  '.gitignore',
  'env.example',
  'src/App.jsx',
  'src/context/AppContext.jsx',
  'src/pages/StudentsPage.jsx',
  'src/pages/PlatformOwnerDashboard.jsx',
  'src/lib/db.js',
  'src/lib/permissions.js',
  'src/lib/office.js',
  'src/lib/supabase/invitationService.js',
  'src/lib/supabase/accountService.js',
  'src/lib/supabase/authCallback.js',
  'src/lib/supabase/authService.js',
  'src/lib/supabase/repositories.js',
  'src/lib/supabaseClient.js',
  'supabase/migrations/0013_add_platform_owner_role.sql',
  'supabase/migrations/0014_platform_owner_identity.sql',
  'supabase/migrations/0015_platform_owner_runtime_compatibility.sql',
  'supabase/migrations/0016_platform_owner_account_lifecycle.sql',
  'supabase/migrations/20261206000000_0038_invitation_acceptance_immediate_activation.sql',
  'supabase/migrations/20261206010000_0039_year_scoped_program_cleanup.sql',
  'supabase/migrations/20261206020000_0040_invitation_acceptance_idempotent.sql',
  'supabase/MASTER_SETUP.sql',
  'supabase/config.toml',
  'supabase/functions/_shared/server.ts',
  'supabase/functions/invitation-email/index.ts',
  'supabase/functions/account-management/index.ts',
  'supabase/functions/invitation-expiry/index.ts',
  'supabase/functions/membership-decision/index.ts',
  'supabase/docs/EDGE_FUNCTIONS.md',
  'public/fonts/Cairo_400Regular.ttf',
  'public/fonts/Cairo_700Bold.ttf',
  'public/sw.js',
  'public/_headers',
  'dist/index.html',
  'dist/robots.txt',
  'tests/db.test.js',
  'tests/roles-and-invitations.test.js',
  'tests/invitation-session.test.js',
  'supabase/docs/AUTH_INVITATION_WORKFLOW.md',
  'BUILD_REQUIRED_BEFORE_DEPLOYMENT.md',
  'reports/FINAL_DELIVERY_REPORT_2026-12-06.md'
]

const SECRET_PATTERNS = [
  { name: 'jwt_like_key', re: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: 'supabase_secret_key', re: /sb_secret_[A-Za-z0-9_-]{12,}/ },
  // Built from parts so this scanner does not trip its own literal check.
  { name: 'obsolete_project_reference', re: new RegExp('xbjthe' + 'tphqxhdhwufkmly', 'i') }
]
const ASSIGNMENT_PATTERNS = [
  { name: 'service_role_value', re: /^\s*(?:(?:VITE_|SUPABASE_)?SERVICE[_-]?ROLE(?:_KEY)?|SB_SECRET_KEY)\s*=/i },
  { name: 'smtp_password_value', re: /^\s*(?:SMTP|SMTP_HOST|SMTP_PORT|SMTP_LOGIN)?_*(?:PASSWORD|PASS)\s*=/i }
]

function collectFiles(dir, base = '') {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (EXCLUDED_DIR_RE.test(entry.name) || EXCLUDED_FILE_RE.test(relative)) continue
      out.push(...collectFiles(path.join(dir, entry.name), relative))
    } else if (entry.isFile() && !EXCLUDED_FILE_RE.test(relative)) {
      out.push(relative)
    }
  }
  return out.sort()
}

const files = collectFiles(appDir)
const uniqueFiles = new Set(files)
if (uniqueFiles.size !== files.length) {
  console.error('Duplicate source paths detected; refusing to build.')
  process.exit(1)
}

const zip = new JSZip()
for (const relative of files) {
  zip.file(relative, fs.readFileSync(path.join(appDir, relative)))
}
const bytes = await zip.generateAsync({
  type: 'nodebuffer',
  compression: 'DEFLATE',
  compressionOptions: { level: 9 }
})
fs.writeFileSync(zipPath, bytes)

// --- Extraction test --------------------------------------------------------
const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-new-zip-verify-'))
const extracted = await JSZip.loadAsync(bytes, { checkCRC32: true })
const archivedFiles = Object.values(extracted.files).filter(entry => !entry.dir).map(entry => entry.name).sort()
for (const entry of Object.values(extracted.files)) {
  if (entry.dir) continue
  const target = path.join(extractDir, entry.name)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, await entry.async('nodebuffer'))
}

const contentCheck = REQUIRED.map(file => ({
  file,
  present: fs.existsSync(path.join(extractDir, file))
}))
const missing = contentCheck.filter(item => !item.present).map(item => item.file)
const envPresent = fs.existsSync(path.join(extractDir, '.env'))
const productionEnvPresent = fs.existsSync(path.join(extractDir, 'env.production'))
const backupPresent = fs.readdirSync(extractDir).some(name => /^_PRE_|CLEANUP-QUARANTINE/i.test(name))
const excludedPresent = archivedFiles.filter(name =>
  /(^|\/)node_modules(\/|$)/.test(name) ||
  /(^|\/)(?:\.env(?:\..+)?|env\.production|env\.local)$/.test(name) ||
  /\.zip$/i.test(name) || /\.sha256$/i.test(name) || /\.log$/i.test(name)
)
const unsafePaths = archivedFiles.filter(name =>
  name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.includes('\\') || name.split('/').includes('..')
)
const duplicateArchiveNames = archivedFiles.length !== new Set(archivedFiles).size
const manifestMatches = JSON.stringify(archivedFiles) === JSON.stringify(files)

// --- No-secret scan ---------------------------------------------------------
const findings = []
function scanFile(relative) {
  if (BINARY_RE.test(relative)) return
  const text = fs.readFileSync(path.join(extractDir, relative), 'utf8')
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.re.test(text)) findings.push({ file: relative, pattern: pattern.name })
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.startsWith('#') || trimmed.startsWith('--') || trimmed.startsWith('//') || trimmed.startsWith('*')) continue
    for (const pattern of ASSIGNMENT_PATTERNS) {
      if (pattern.re.test(line)) findings.push({ file: relative, pattern: pattern.name })
    }
  }
}
for (const relative of files) scanFile(relative)

// --- RPC invariant scan (executable code only) -------------------------------
const codeFiles = files.filter(f =>
  /^src\/.*\.(js|jsx)$/.test(f) ||
  /^supabase\/functions\/.*\.ts$/.test(f) ||
  /^dist\/assets\/.*\.js$/.test(f)
)
let oldRpcForm = 0
let schemaRpcForm = 0
for (const relative of codeFiles) {
  const text = fs.readFileSync(path.join(extractDir, relative), 'utf8')
  oldRpcForm += [...text.matchAll(/\.rpc\(\s*['"`]app\./g)].length
  schemaRpcForm += [...text.matchAll(/\.schema\(['"`]app['"`]\)\.rpc\(/g)].length
}

const sha256 = crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase()
const checks = [
  { name: 'archive manifest matches source manifest', ok: manifestMatches, detail: { archive: archivedFiles.length, source: files.length } },
  { name: 'no duplicate archive paths', ok: !duplicateArchiveNames },
  { name: 'no absolute, traversal or backslash paths', ok: unsafePaths.length === 0, detail: unsafePaths },
  { name: 'no excluded content (node_modules, env files, nested ZIPs, logs)', ok: excludedPresent.length === 0, detail: excludedPresent },
  { name: 'all required files present', ok: missing.length === 0, detail: missing },
  { name: 'no .env or env.production at archive root', ok: !envPresent && !productionEnvPresent },
  { name: 'no quarantine directory at archive root', ok: !backupPresent },
  { name: 'no secret-like values in archive', ok: findings.length === 0, detail: findings },
  { name: 'no obsolete .rpc(app.name) calls', ok: oldRpcForm === 0, detail: { count: oldRpcForm } },
  { name: 'schema-scoped app RPC calls are present', ok: schemaRpcForm >= 19, detail: { count: schemaRpcForm } }
]
const result = {
  zip: zipName,
  path: zipPath,
  verifiedAt: new Date().toISOString(),
  bytes: bytes.length,
  sha256,
  entries: archivedFiles.length,
  files: files.length,
  checks,
  passed: checks.filter(item => item.ok).length,
  failed: checks.filter(item => !item.ok).length,
  sidecar: path.basename(sidecarPath),
  ok: checks.every(item => item.ok)
}

fs.writeFileSync(resultPath, JSON.stringify(result, null, 2) + '\n')
fs.writeFileSync(sidecarPath, `${sha256}  ${zipName}\n`)
fs.rmSync(extractDir, { recursive: true, force: true })
console.log(JSON.stringify(result, null, 2))
if (!result.ok) process.exitCode = 1
