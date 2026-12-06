// Distribution integrity check: every local asset referenced by dist/index.html
// must exist, required PWA/SEO files must be present, and no stale alternate
// build outputs may hide inside dist. Read-only; exits non-zero on failure.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(root, 'dist')
const failures = []

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error(JSON.stringify({ ok: false, failures: ['dist/index.html missing — run npm run build first'] }, null, 2))
  process.exit(1)
}

const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8')
const refs = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(match => match[1])
for (const ref of refs) {
  const clean = ref.split('?')[0]
  if (!fs.existsSync(path.join(distDir, clean))) failures.push(`index.html references missing file: ${ref}`)
}

for (const required of ['robots.txt', 'sw.js', 'manifest.webmanifest', '_headers', 'favicon.ico', 'icon-192.png', 'icon-512.png']) {
  if (!fs.existsSync(path.join(distDir, required))) failures.push(`required dist file missing: ${required}`)
}

const walk = (dir, base = '') => {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), rel))
    else out.push(rel)
  }
  return out
}
const files = walk(distDir)
const stale = files.filter(file => /\.(tmp|log|bak)$/i.test(file) || file.includes('dist-cache') || file.includes('dist-audit'))
for (const file of stale) failures.push(`stale/temporary artifact inside dist: ${file}`)

const result = {
  ok: failures.length === 0,
  files: files.length,
  indexReferences: refs.length,
  failures
}
console.log(JSON.stringify(result, null, 2))
if (failures.length) process.exitCode = 1
