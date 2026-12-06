// Regenerates the single-file Supabase SQL package from the numbered migrations.
// Historical migrations remain the source record; MASTER_SETUP.sql is a generated
// clean-install convenience artifact for a NEW, EMPTY Supabase project.
// Local file work only: no network, no SQL execution, no Supabase connection.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packageDir = path.join(appDir, 'supabase')
const migrationsDir = path.join(packageDir, 'migrations')
const masterSqlPath = path.join(packageDir, 'MASTER_SETUP.sql')

const projectRef = 'sfgoqejvbyrbboxluult'
const projectUrl = `https://${projectRef}.supabase.co`
// Migration filenames use original four-digit prefixes, timestamped numbered
// prefixes, and two timestamp-only markers for hosted historical versions whose
// original SQL bodies are unavailable. All are embedded in hosted version order.
function migrationNumber(name) {
  const versioned = name.match(/^(\d{14})_(\d{4})_/)
  if (versioned) return Number(versioned[2])
  const ledgerOnly = name.match(/^(\d{14})_/) 
  if (ledgerOnly) {
    const order = {
      '20261201092748': 29.1,
      '20261201093805': 29.2
    }
    return order[ledgerOnly[1]] ?? Number(ledgerOnly[1])
  }
  const plain = name.match(/^(\d{4})_/)
  return plain ? Number(plain[1]) : 0
}

const migrations = fs.readdirSync(migrationsDir)
  .filter(name => /^(?:\d{4}|\d{14})_.*\.sql$/.test(name))
  .sort((a, b) => migrationNumber(a) - migrationNumber(b) || a.localeCompare(b))

if (migrations.length === 0) throw new Error('No numbered migrations found')

const header = `-- =============================================================================
-- PERFORMANCE SPORTIVE — MASTER_SETUP.sql
-- Generated clean-install SQL for a NEW, EMPTY Supabase project only
-- =============================================================================
-- STATUS: GENERATED LOCALLY. NOT EXECUTED. NOT APPLIED TO ANY HOSTED PROJECT.
-- Reference project: ${projectRef} (${projectUrl}) — DO NOT RUN THIS FILE THERE.
--
-- HOW TO USE:
--   1. Create a brand-new, empty Supabase project.
--   2. Ensure the fixed Platform Owner Auth identity exists before migrations that
--      enforce it (0014+). See supabase/docs/MIGRATION_ORDER.md / INSTALLATION.
--   3. Run this file once in the SQL editor, or apply numbered migrations in order.
--   4. Stop on the first SQL error. This file is not repeatable on a non-empty DB.
--
-- DATA SAFETY:
--   Defines schema, RLS, functions, triggers and RPCs. Some RPCs support
--   archive-backed deletion only after explicit role checks and exact confirmation.
--   Defining an RPC does not execute it.
--
-- NOT PERFORMED BY THIS FILE: Edge Function deployment, Auth email settings,
-- DNS, hosting, secrets, live verification, or any remote operation.
--
-- SOURCE OF TRUTH: numbered migrations in supabase/migrations are the historical
-- source record. This file is regenerated from them by
-- scripts/build-supabase-package.mjs. Do not edit generated file independently.
-- =============================================================================

`

const parts = migrations.map(name => {
  const content = fs.readFileSync(path.join(migrationsDir, name), 'utf8').replace(/\s*$/, '')
  return `-- BEGIN MIGRATION ${name}\n-- Source: supabase/migrations/${name}\n${content}\n-- END MIGRATION ${name}\n`
})

const footer = `-- =============================================================================
-- END OF MASTER_SETUP.sql
-- Generated locally for ${projectUrl}
-- No remote Supabase operation has been performed.
-- =============================================================================
`
fs.writeFileSync(masterSqlPath, header + parts.join('\n') + footer, 'utf8')

console.log(JSON.stringify({
  masterSetup: 'supabase/MASTER_SETUP.sql',
  masterSetupBytes: fs.statSync(masterSqlPath).size,
  migrations,
  note: 'SQL-only regeneration; no remote operation performed.'
}, null, 2))
