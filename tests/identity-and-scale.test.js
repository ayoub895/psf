import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8')
const exists = relative => fs.existsSync(path.join(root, relative))

// Build the retired identifiers from parts so this guard file never stores the
// full legacy literals that it is meant to detect.
const OLD_UUID = ['beb2a281', '9927', '4de3', 'a791', '5d734efe84c4'].join('-')
const NEW_UUID = 'daf76198-448d-43c9-924a-6445178d429a'
const OLD_REF = ['dnauapl', 'myccpl', 'qxfjzur'].join('')
const NEW_REF = 'sfgoqejvbyrbboxluult'
const OWNER_EMAIL = 'ayoubmalleh772@gmail.com'

const activeIdentityFiles = [
  'src/lib/permissions.js',
  'src/lib/db.js',
  'src/lib/supabase/dbAdapter.js',
  'env.example',
  'supabase/.env.example',
  'supabase/functions/account-management/index.ts',
  'supabase/README.md',
  'supabase/MASTER_SETUP.sql',
  'scripts/build-supabase-package.mjs',
  'scripts/verify-static.mjs',
  'scripts/verify-release-assets.mjs',
  'supabase/tests/run-static-checks.mjs',
  ...fs.readdirSync(path.join(root, 'supabase/migrations'))
    .filter(name => name.endsWith('.sql'))
    .map(name => `supabase/migrations/${name}`)
]

test('the fixed Platform Owner identity is the new Auth UUID', () => {
  const permissions = read('src/lib/permissions.js')
  assert.match(permissions, new RegExp(`PLATFORM_OWNER_EMAIL = '${OWNER_EMAIL}'`))
  assert.match(permissions, new RegExp(`PLATFORM_OWNER_USER_ID = '${NEW_UUID}'`))
  assert.doesNotMatch(permissions, new RegExp(OLD_UUID))

  const seed = read('src/lib/db.js')
  assert.ok(seed.includes(`id: '${NEW_UUID}'`), 'seed uses the new owner UUID')
  assert.ok(seed.includes(OWNER_EMAIL), 'seed keeps the owner email')
  assert.ok(!seed.includes(OLD_UUID), 'seed has no legacy owner UUID')
})

test('active source, SQL, scripts and environment files use the new project only', () => {
  for (const file of activeIdentityFiles) {
    assert.ok(exists(file), `required active file exists: ${file}`)
    const text = read(file)
    assert.ok(!text.includes(OLD_UUID), `${file} must not contain the legacy owner UUID`)
    assert.ok(!text.includes(OLD_REF), `${file} must not contain the legacy project reference`)
  }
  assert.ok(read('env.example').includes(`VITE_SUPABASE_URL=https://${NEW_REF}.supabase.co`))
  assert.ok(read('supabase/.env.example').includes(`VITE_SUPABASE_URL=https://${NEW_REF}.supabase.co`))
  assert.ok(read('supabase/MASTER_SETUP.sql').includes(NEW_UUID))
  assert.ok(read('supabase/MASTER_SETUP.sql').includes(NEW_REF))
})

test('the Edge account-management function is bound to the new owner UUID', () => {
  const source = read('supabase/functions/account-management/index.ts')
  assert.match(source, new RegExp(`const OWNER_ID = '${NEW_UUID}'`))
  assert.ok(!source.includes(OLD_UUID))
})

test('BARÈME SUR20 persists the integer/quarter scale discriminator', () => {
  const table = read('supabase/migrations/0003_institution_configuration.sql')
  assert.match(table, /scale\s+text not null default 'integer'/)
  assert.match(table, /sur20_barmes_scale_check check \(scale in \('integer', 'quarter'\)\)/)

  const upgrade = read('supabase/migrations/20261204200000_0035_sur20_barme_scale.sql')
  assert.match(upgrade, /add column if not exists scale text not null default 'integer'/)
  assert.match(upgrade, /sur20_barmes_scale_check/)
  assert.match(upgrade, /scale in \('integer', 'quarter'\)/)

  const adapter = read('src/lib/supabase/dbAdapter.js')
  assert.match(adapter, /domain: 'sur20Barmes'[\s\S]{0,200}'scale'/, 'adapter writes the scale column')
  assert.match(adapter, /domain: 'sur20Barmes'[\s\S]{0,260}levels/, 'adapter keeps the levels payload')
})

test('the production bundle is rebuilt with the new identity and no legacy UUID', () => {
  const distIndex = path.join(root, 'dist', 'index.html')
  if (!fs.existsSync(distIndex)) return
  const assets = fs.readdirSync(path.join(root, 'dist', 'assets'))
    .filter(name => /^index-.*\.js$/.test(name))
  assert.ok(assets.length > 0, 'production index bundle exists')
  const bundle = assets.map(name => read(`dist/assets/${name}`)).join('\n')
  assert.ok(bundle.includes(NEW_UUID), 'bundle contains the new owner UUID')
  assert.ok(!bundle.includes(OLD_UUID), 'bundle contains no legacy owner UUID')
  assert.ok(!bundle.includes(OLD_REF), 'bundle contains no legacy project reference')
})
