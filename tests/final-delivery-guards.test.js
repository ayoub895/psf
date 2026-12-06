import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = relative => fs.readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8')

test('active invitation tests require immediate activation, not Platform Owner approval', () => {
  const roles = read('tests/roles-and-invitations.test.js')
  assert.doesNotMatch(roles, /requires supervisor approval/)
  assert.match(roles, /immediately activates the invited member/)
  assert.doesNotMatch(roles, /supervisor boundaries remain exact/)
  assert.match(roles, /director, admin and Platform Owner boundaries remain exact/)
})

test('Pump / Pompes is the displayed name for the forearm test key', () => {
  const db = read('src/lib/db.js')
  const reports = read('src/lib/reports.js')
  const barme = read('src/pages/BarmePage.jsx')
  assert.match(db, /key: TEST_KEYS\.FOREARM/)
  assert.match(db, /fr: 'Pump \/ Pompes'/)
  assert.match(reports, /lang === 'fr' \? 'Pump \/ Pompes'/)
  assert.match(barme, /'Pump \/ Pompes'/)
  assert.match(db, /'pump', 'pompes'/)
})

test('Hooper level 7 wording is complete and no pending placeholder remains', () => {
  const i18n = read('src/lib/i18n.js')
  const detail = read('src/pages/StudentDetailPage.jsx')
  assert.match(i18n, /\['hooper\.pain\.7', '[^']*', '[^']*', 'Very very very high'\]/)
  assert.match(i18n, /\['hooper\.fatigue\.7', '[^']*', '[^']*', 'Very very very high'\]/)
  assert.doesNotMatch(i18n, /hooper\.levelPending/)
  assert.doesNotMatch(detail, /level7Pending/)
})

test('route-level code splitting is enabled without weakening navigation guards', () => {
  const app = read('src/App.jsx')
  assert.match(app, /lazy\(\(\) => import\('\.\/pages\/DashboardPage\.jsx'\)\)/)
  assert.match(app, /<Suspense fallback=/)
  assert.match(app, /allowedPages\.has\(route\.page\)/)
})

test('Settings uses the shared auth service statically, removing the ineffective dynamic import', () => {
  const settings = read('src/pages/SettingsPage.jsx')
  assert.match(settings, /import \{\s*changePassword\s*\} from '\.\.\/lib\/supabase\/authService\.js'/)
  assert.doesNotMatch(settings, /await import\('\.\.\/lib\/supabase\/authService\.js'\)/)
})

test('ZIP scripts accept a unique name and refuse to overwrite a preserved archive', () => {
  const builder = read('scripts/build-final-zip.mjs')
  const verifier = read('scripts/verify-final-zip.mjs')
  assert.match(builder, /argValue\('--name'/)
  assert.match(builder, /Refusing to overwrite the existing archive/)
  assert.match(builder, /checkCRC32: true/)
  assert.match(builder, /no duplicate archive paths/)
  assert.match(builder, /env\.production/)
  assert.match(verifier, /argValue\('--name'/)
  assert.match(verifier, /centralDirectoryNames/)
  assert.match(verifier, /checkCRC32: true/)
  assert.match(verifier, /no absolute, traversal or backslash paths/)
})
