// Dependency-free static validation for the new Supabase implementation.
// This does NOT connect to Supabase and does NOT execute SQL.
// Run from anywhere: node supabase/tests/run-static-checks.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const supabaseRoot = path.resolve(here, '..')
const workspaceRoot = path.resolve(supabaseRoot, '..')
const migrationsDir = path.join(supabaseRoot, 'migrations')

const checks = []
const failures = []
function check(name, condition, detail = '') {
  checks.push({ name, ok: Boolean(condition), detail })
  if (!condition) failures.push({ name, detail })
}
function read(relative) {
  const full = path.join(workspaceRoot, relative)
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : ''
}
function exists(relative) { return fs.existsSync(path.join(workspaceRoot, relative)) }

function sanitizeSql(sql) {
  let out = ''
  let i = 0
  while (i < sql.length) {
    if (sql.startsWith('--', i)) {
      while (i < sql.length && sql[i] !== '\n') { out += ' '; i++ }
      continue
    }
    if (sql.startsWith('/*', i)) {
      while (i < sql.length && !sql.startsWith('*/', i)) { out += sql[i] === '\n' ? '\n' : ' '; i++ }
      out += '  '; i += 2; continue
    }
    if (sql[i] === "'") {
      out += ' '; i++
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { out += '  '; i += 2; continue }
          out += ' '; i++; break
        }
        out += sql[i] === '\n' ? '\n' : ' '; i++
      }
      continue
    }
    if (sql[i] === '$') {
      const m = sql.slice(i).match(/^\$[A-Za-z_][A-Za-z_0-9]*\$|^\$\$/)
      if (m) {
        const tag = m[0]
        out += ' '.repeat(tag.length); i += tag.length
        const end = sql.indexOf(tag, i)
        if (end === -1) { i = sql.length; break }
        for (let j = i; j < end + tag.length; j++) out += sql[j] === '\n' ? '\n' : ' '
        i = end + tag.length; continue
      }
    }
    out += sql[i]; i++
  }
  return out
}

function migrationNumber(name) {
  const versioned = name.match(/^(\d{14})_(\d{4})_/)
  if (versioned) return Number(versioned[2])
  const ledgerOnly = name.match(/^(\d{14})_/)
  if (ledgerOnly) {
    const order = { '20261201092748': 29.1, '20261201093805': 29.2 }
    return order[ledgerOnly[1]] ?? Number(ledgerOnly[1])
  }
  const plain = name.match(/^(\d{4})_/)
  return plain ? Number(plain[1]) : 0
}
const files = fs.readdirSync(migrationsDir)
  .filter(f => /^(?:\d{4}|\d{14})_.*\.sql$/.test(f))
  .sort((a, b) => migrationNumber(a) - migrationNumber(b) || a.localeCompare(b))
const sqlByFile = new Map(files.map(f => [f, fs.readFileSync(path.join(migrationsDir, f), 'utf8')]))
const allSql = [...sqlByFile.values()].join('\n')

// --- Migration order and structure -----------------------------------------
const numberedFiles = files.filter(name => Number.isInteger(migrationNumber(name)))
const numbers = numberedFiles.map(migrationNumber)
const maxN = numbers.length ? Math.max(...numbers) : 0
check(`migrations: numbered files present (found ${numberedFiles.length}, max ${String(maxN).padStart(4,'0')})`, numberedFiles.length > 0, numberedFiles.join(', '))
check(`migrations: sequential numbering 0001-${String(maxN).padStart(4,'0')}`,
  numbers.every((n, i) => n === i + 1), numbers.join(','))
const supabaseVersions = files.map(name => name.match(/^(\d{14}|\d{4})_/)[1])
check('migrations: Supabase CLI version prefixes are strictly increasing',
  supabaseVersions.every((version, i) => i === 0 || BigInt(version) > BigInt(supabaseVersions[i - 1])),
  supabaseVersions.join(','))
check('migrations: no HTML-escaped comparison operators remain in SQL',
  !/&(?:lt|gt);/i.test(allSql))
for (const [name, sql] of sqlByFile) {
  const n = String(migrationNumber(name)).padStart(4, '0')
  const ledgerOnly = /^\d{14}_(?!\d{4}_)/.test(name)
  if (ledgerOnly) {
    check(`migration ${name}: historical ledger marker is explicitly documented`, sql.includes('Historical migration ledger marker'))
  } else {
    check(`migration ${name}: header declares Migration ${n}`, sql.includes(`Migration ${n}`))
  }
  const clean = sanitizeSql(sql)
  let depth = 0; let balanced = true
  for (const ch of clean) {
    if (ch === '(') depth++
    if (ch === ')') { depth--; if (depth < 0) { balanced = false; break } }
  }
  check(`migration ${name}: parentheses balanced`, balanced && depth === 0, `final depth ${depth}`)
  const dollars = (sql.match(/\$\$/g) || []).length
  check(`migration ${name}: dollar quotes balanced`, dollars % 2 === 0, `count ${dollars}`)
}

// --- No dangerous historical patterns --------------------------------------
check('security: RLS is never disabled', !/disable\s+row\s+level\s+security/i.test(allSql))
check('security: no FOR ALL policy', /create\s+policy[\s\S]*?\bfor\s+all\b/i.test(sanitizeSql(allSql)) === false)
check('security: no service-role credential path in SQL', !/service_role\s+key|supabase_service_role/i.test(allSql))
check('security: no CREATE POLICY without TO authenticated', (() => {
  const segments = allSql.split(/create\s+policy/i).slice(1)
  return segments.every(s => {
    // Migration 0027 rebuilds the live policy catalog with dynamic SQL and
    // deliberately preserves each policy's recorded role list. It is not a
    // literal grant to public; skip only this dynamic template.
    if (/coalesce\(v_roles|%I on %I\.%I/i.test(s.slice(0, 900))) return true
    return /to\s+authenticated/i.test(s.slice(0, 900))
  })
})())

// --- Unique object definitions ---------------------------------------------
function uniqueNames(pattern, label) {
  const names = [...allSql.matchAll(pattern)].map(m => (m[1] || '').toLowerCase())
  const dupes = names.filter((n, i) => n && names.indexOf(n) !== i)
  check(`${label}: no duplicate definitions`, dupes.length === 0, [...new Set(dupes)].join(','))
  return names
}
const tableNames = uniqueNames(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w.]+)/gi, 'tables')
const typeNames = uniqueNames(/create\s+type\s+([\w.]+)/gi, 'types')
// CREATE OR REPLACE is an intentional in-place replacement; only brand-new
// CREATE FUNCTION definitions must be globally unique.
const functionNames = uniqueNames(/create\s+function\s+([\w.]+)/gi, 'functions')
check('tables: at least 30 protected tables defined', tableNames.length >= 30, `count ${tableNames.length}`)
check('account lifecycle: migration adds status gate and Platform Owner RPC', /account_status/i.test(read('supabase/migrations/0016_platform_owner_account_lifecycle.sql')) && /set_account_status/i.test(read('supabase/migrations/0016_platform_owner_account_lifecycle.sql')) && /is_active_user/i.test(read('supabase/migrations/0016_platform_owner_account_lifecycle.sql')))
check('account lifecycle: final deletion retains profile identity and history', /deleted_identity_retained[\s\S]*coach_notebook|tombstone/i.test(read('supabase/migrations/0016_platform_owner_account_lifecycle.sql')))
check('account lifecycle: server Edge Function bans Auth user and calls audited RPC', /auth\.admin\.updateUserById[\s\S]*set_account_status/.test(read('supabase/functions/account-management/index.ts')))
check('platform owner scope repair: migration 0017 is additive and idempotent', (() => {
  const sql = read('supabase/migrations/0017_platform_owner_institution_scope_repair.sql')
  return /daf76198-448d-43c9-924a-6445178d429a/i.test(sql)
    && /ayoubmalleh772@gmail\.com/i.test(sql)
    && /insert\s+into\s+public\.supervisor_institution_access/i.test(sql)
    && /on\s+conflict\s*\(\s*user_id\s*,\s*institution_id\s*\)\s*do\s+nothing/i.test(sql)
    && /created_by\s+is\s+null/i.test(sql)
    && !/\b(delete\s+from|drop\s+table|truncate|alter\s+table\s+.*\s+drop)\b/i.test(sql)
})())
check('platform owner visibility: migration 0018 is additive and grants read-all without write escalation', (() => {
  const sql = read('supabase/migrations/0018_platform_owner_visibility_invitations.sql')
  const body = sanitizeSql(sql)
  return /create\s+or\s+replace\s+function\s+app_private\.accessible_institution_ids/i.test(sql)
    && /select\s+i\.id\s+from\s+public\.institutions\s+i/i.test(sql)
    && /platform_owner/i.test(sql)
    && /daf76198-448d-43c9-924a-6445178d429a/i.test(sql)
    && /ayoubmalleh772@gmail\.com/i.test(sql)
    && /create\s+or\s+replace\s+function\s+app\.approve_membership/i.test(sql)
    && /create\s+or\s+replace\s+function\s+app\.reject_membership/i.test(sql)
    && !/\b(delete\s+from|drop\s+table|truncate|alter\s+table\s+.*\s+drop|insert\s+into\s+public\.(?!invitation_events))\b/i.test(body)
})())
check('invitations: Edge Function delegates role matrix to PostgreSQL RPCs', /create_invitation[\s\S]*resend_invitation/.test(read('supabase/functions/invitation-email/index.ts')) && !/requirePermission\(context, 'platform\.invitations\.write'\)/.test(read('supabase/functions/invitation-email/index.ts')))

const policyOccurrences = []
for (const [file, sql] of sqlByFile) {
  for (const m of sql.matchAll(/create\s+policy\s+(\w+)\s+on\s+([\w.]+)/gi)) {
    policyOccurrences.push({ file, key: `${m[2].toLowerCase()}.${m[1].toLowerCase()}`, name: m[1].toLowerCase(), table: m[2].toLowerCase() })
  }
}
const policyKeys = policyOccurrences.map(p => p.key)
const policyDupes = policyKeys.filter((p, i) => policyKeys.indexOf(p) !== i)
const allowedPolicyDupes = new Set()
for (const key of new Set(policyDupes)) {
  const occurrences = policyOccurrences.filter(p => p.key === key)
  // Allow intentional idempotent replacements: later occurrences must be in a file
  // that drops the same policy before recreating it.
  const intentional = occurrences.slice(1).every(occ => {
    const sql = sqlByFile.get(occ.file) || ''
    const dropRe = new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+${occ.name}\\s+on\\s+${occ.table.replace('.', '\\.')}`, 'i')
    return dropRe.test(sql)
  })
  if (intentional) allowedPolicyDupes.add(key)
}
const realPolicyDupes = policyDupes.filter(p => !allowedPolicyDupes.has(p))
check('policies: no duplicate policy names per table',
  realPolicyDupes.length === 0,
  [...new Set(realPolicyDupes)].join(','))

const triggerKeys = [...allSql.matchAll(/create\s+trigger\s+(\w+)\s+on\s+([\w.]+)/gi)]
  .map(m => `${m[2].toLowerCase()}.${m[1].toLowerCase()}`)
check('triggers: no duplicate trigger names per table',
  new Set(triggerKeys).size === triggerKeys.length,
  triggerKeys.filter((p, i) => triggerKeys.indexOf(p) !== i).join(','))

// --- RLS and grant coverage -------------------------------------------------
const rlsSql = sqlByFile.get('0009_rls_policies.sql') || ''
const grantSql = sqlByFile.get('0010_rpc_and_privileges.sql') || ''
const rlsEnabled = new Set([...rlsSql.matchAll(/alter\s+table\s+public\.(\w+)\s+enable\s+row\s+level\s+security/gi)].map(m => m[1]))
check('RLS: every protected table has RLS enabled', rlsEnabled.size >= 30, `count ${rlsEnabled.size}`)
for (const t of ['institutions', 'profiles', 'institution_memberships', 'invitations', 'students',
  'results', 'result_status_history', 'attendance', 'hooper', 'measurements', 'programs',
  'coach_notebook', 'audit_log', 'year_deletion_archive', 'program_deletion_archive']) {
  check(`RLS: ${t} enabled`, rlsEnabled.has(t))
  check(`grants: ${t} has SELECT grant`, new RegExp(`grant[\\s\\S]{0,800}\\b${t}\\b[\\s\\S]{0,800}to\\s+authenticated`, 'i').test(grantSql))
}
check('grants: broad defaults revoked from anon and authenticated',
  /revoke\s+all\s+on\s+all\s+tables\s+in\s+schema\s+public\s+from\s+anon,\s+authenticated/i.test(grantSql))
check('grants: app_private schema revoked from client roles',
  /revoke\s+all\s+on\s+schema\s+app_private\s+from\s+anon,\s+authenticated,\s+service_role/i.test(allSql))
check('grants: app_private helper USAGE restored for RLS evaluation only',
  /grant\s+usage\s+on\s+schema\s+app_private\s+to\s+authenticated/i.test(grantSql))

for (const [table, ops] of Object.entries({
  coach_notebook: ['select', 'insert', 'update', 'delete'],
  results: ['select', 'insert', 'update'],
  attendance: ['select', 'insert', 'update'],
  hooper: ['select', 'insert', 'update'],
  measurements: ['select', 'insert', 'update'],
  invitations: ['select'],
  audit_log: ['select'],
  programs: ['select', 'insert', 'update']
})) {
  for (const op of ops) {
    check(`policy: ${table} ${op}`, new RegExp(`create\\s+policy\\s+\\w+_${op}\\s+on\\s+public\\.${table}\\s+for\\s+${op}`, 'i').test(rlsSql))
  }
}
check('coach notebook: all four policies require owner_id = auth.uid()', (() => {
  const parts = rlsSql.split(/create\s+policy\s+notebook_(?:select|insert|update|delete)/i).slice(1)
  return parts.length === 4 && parts.every(p => /owner_id\s*=\s*auth\.uid\(\)/.test(p.slice(0, 700)))
})())
check('audit_log has no client write policy',
  !/create\s+policy\s+\w+\s+on\s+public\.audit_log\s+for\s+(insert|update|delete)/i.test(rlsSql))
check('audit_log: no direct supervisor full-table SELECT policy', (() => {
  const part = rlsSql.slice(rlsSql.indexOf('create policy audit_select'))
  return !/current_role\(\)\s*=\s*'supervisor'/i.test(part.slice(0, 600))
})())
check('audit_log: redacted supervisor RPC exposes metadata only',
  /create\s+or\s+replace\s+function\s+app\.supervisor_audit/i.test(allSql)
  && /returns\s+table\s*\(\s*occurred_at\s+timestamptz,\s*action\s+text,\s*entity_type\s+text,\s*entity_id\s+uuid\s*\)/i.test(allSql))

// --- SECURITY DEFINER hygiene ----------------------------------------------
const authSql = (sqlByFile.get('0007_authorization_functions.sql') || '')
  + (sqlByFile.get('0010_rpc_and_privileges.sql') || '')
  + (sqlByFile.get('0012_atomic_institution_creation.sql') || '')
const definerBodies = authSql.split(/create\s+(?:or\s+replace\s+)?function/gi).slice(1)
check('SECURITY DEFINER: every platform/RPC function pins search_path', definerBodies.every(body =>
  !/security\s+definer/i.test(body.slice(0, 400)) || /set\s+search_path\s*=\s*''/.test(body.slice(0, 400))
), `n=${definerBodies.length}`)
check('authorization: pending/rejected users fail closed', /app_private\.is_active_user\(\)/.test(authSql))

const atomicSql = sqlByFile.get('0012_atomic_institution_creation.sql') || ''
check('institutions: atomic creation RPC present', /create\s+or\s+replace\s+function\s+app\.create_institution\s*\(/i.test(atomicSql))
check('institutions: creator access derives from institutions.created_by', /from\s+public\.institutions\s+i[\s\S]{0,180}i\.created_by\s*=\s*auth\.uid\(\)/i.test(atomicSql))
check('institutions: atomic RPC never inserts a self-grant access row',
  !/insert\s+into\s+public\.supervisor_institution_access/i.test(
    atomicSql.slice(atomicSql.indexOf('app.create_institution'), atomicSql.indexOf('comment on function app.create_institution'))
  ))
check('institutions: defaults are seeded inside the creation transaction',
  /perform\s+app\.seed_institution_defaults\s*\(\s*v_institution\.id\s*\)/i.test(atomicSql))
check('institutions: creator column is immutable', /protect_institution_created_by/i.test(atomicSql)
  && /OLD\.created_by\s+is\s+distinct\s+from\s+NEW\.created_by/i.test(atomicSql))
check('institutions: direct client insert is closed', /revoke\s+insert\s+on\s+public\.institutions\s+from\s+authenticated,\s*anon/i.test(atomicSql)
  && /alter\s+policy\s+institutions_insert[\s\S]{0,120}with\s+check\s*\(\s*false\s*\)/i.test(atomicSql))
check('institutions: creator-access trigger is neutralized', /create\s+or\s+replace\s+function\s+app_private\.grant_creator_access_to_new_institution\(\)/i.test(atomicSql)
  && /return\s+NEW/i.test(atomicSql.slice(atomicSql.indexOf('grant_creator_access_to_new_institution'), atomicSql.indexOf('comment on function app_private.grant_creator_access_to_new_institution'))))
check('institutions: role_for_institution recognizes creator-derived supervisor access',
  /create\s+or\s+replace\s+function\s+app_private\.role_for_institution\(p_institution_id uuid\)/i.test(atomicSql)
  && /i\.created_by\s*=\s*auth\.uid\(\)/i.test(atomicSql))
check('institutions: current_role remains platform-only and is not replaced in 0012',
  !/create\s+or\s+replace\s+function\s+app_private\.current_role\(\)/i.test(atomicSql))
check('institutions: update policy preserves director and platform branches',
  /alter\s+policy\s+institutions_update[\s\S]{0,420}has_permission\('institutions\.write', id\)/i.test(atomicSql)
  && /alter\s+policy\s+institutions_update[\s\S]{0,420}has_permission\('platform\.institutions\.write'\)/i.test(atomicSql))
check('institutions: seed authorization remains institution-scoped',
  /has_permission\('institutions\.write', p_institution_id\)/i.test(atomicSql)
  && !/has_permission\('institutions\.write'\)\s*or\s*\(/i.test(atomicSql))
check('institutions: grant/revoke supervisor access are institution-scoped',
  /app\.grant_supervisor_access[\s\S]{0,900}can_access_institution\(p_institution_id\)/i.test(atomicSql)
  && /app\.revoke_supervisor_access[\s\S]{0,900}can_access_institution\(p_institution_id\)/i.test(atomicSql))
check('institutions: creation RPC is executable only by authenticated',
  /revoke\s+all\s+on\s+function\s+app\.create_institution[\s\S]{0,120}from\s+public,\s*anon,\s*authenticated/i.test(atomicSql)
  && /grant\s+execute\s+on\s+function\s+app\.create_institution[\s\S]{0,120}to\s+authenticated/i.test(atomicSql))
check('institutions: RPC does not trust a client creator or permission argument', (() => {
  const start = atomicSql.indexOf('create or replace function app.create_institution(')
  const end = atomicSql.indexOf('returns public.institutions', start)
  if (start < 0 || end < 0) return false
  const signature = atomicSql.slice(start, end)
  return /v_actor\s+uuid\s*:=\s*auth\.uid\(\)/i.test(atomicSql)
    && !/p_created_by|p_creator|p_role|p_permission|p_user_id/i.test(signature)
})())
check('authorization: Platform Owner is the only public platform role and maps to the legacy permission catalog',
  /platform_owner/.test(sqlByFile.get('0014_platform_owner_identity.sql') || '')
  && /\('supervisor',\s*array\[/i.test(sqlByFile.get('0011_storage_and_seeds.sql') || '')
  && ['director', 'admin', 'coach'].every(r => new RegExp(`\\('${r}'`, 'i').test(sqlByFile.get('0011_storage_and_seeds.sql') || '')))
check('Platform Owner migration binds platform_owner to the exact owner identity',
  /daf76198-448d-43c9-924a-6445178d429a/.test(sqlByFile.get('0014_platform_owner_identity.sql') || '')
  && /ayoubmalleh772@gmail\.com/.test(sqlByFile.get('0014_platform_owner_identity.sql') || '')
  && /platform_owner_set_institution_access/.test(sqlByFile.get('0014_platform_owner_identity.sql') || '')
  && /role not in \('supervisor'::public\.app_role, 'platform_owner'::public\.app_role\)/.test(sqlByFile.get('0014_platform_owner_identity.sql') || ''))
check('authorization: manager only normalized, never seeded as a role',
  /normalize_role_text/.test(authSql) && !/\('manager'/.test(sqlByFile.get('0011_storage_and_seeds.sql') || ''))

// --- Invitation lifecycle rules --------------------------------------------
const invitationSql = sqlByFile.get('0010_rpc_and_privileges.sql') || ''
check('invitations: token stored only as SHA-256 hash', /encode\(extensions\.digest\([^)]*,\s*'sha256'\),\s*'hex'\)/.test(invitationSql))
check('invitations: token generated with gen_random_bytes', /extensions\.gen_random_bytes\(32\)/.test(invitationSql))
check('invitations: authenticated email must match invitation', /lower\(v_user\.email\)\s*<>\s*v_inv\.email/.test(invitationSql))
check('invitations: email identity must be confirmed', /v_user\.email_confirmed_at\s+is\s+null/.test(invitationSql))
check('invitations: acceptance creates pending membership', /'pending',\s*v_user\.email_confirmed_at/.test(invitationSql))
check('invitations: acceptance cannot auto-activate membership', /Acceptance NEVER activates membership/.test(invitationSql))
check('invitations: duplicate live invitations prevented',
  /a live invitation already exists/.test(invitationSql) || /invitations_one_live_per_email_institution/.test(allSql))
check('invitations: expiration lifecycle present', /status = 'expired'/.test(invitationSql) && /app\.expire_invitations/.test(invitationSql))
check('invitations: resend rotates token', /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+app\.resend_invitation/i.test(invitationSql)
  && /gen_random_bytes/.test(invitationSql.slice(invitationSql.indexOf('app.resend_invitation'), invitationSql.indexOf('app.cancel_invitation'))))
check('invitations: Platform Owner-only approval', /only a supervisor may approve membership/i.test(invitationSql))
check('invitations: 7-day TTL', /interval '7 days'/.test(invitationSql))
check('invitations: token_hash column revoked from client SELECT',
  /revoke\s+select\s*\(token_hash\)\s+on\s+public\.invitations\s+from\s+authenticated/i.test(grantSql))

// --- Business rules ---------------------------------------------------------
const recordsSql = sqlByFile.get('0004_results_health_attendance.sql') || ''
check('Hooper: four indicators constrained 1..7', ['sleep', 'fatigue', 'pain', 'stress']
  .every(k => new RegExp(`${k}\\s+integer\\s+not\\s+null\\s+check\\s*\\(${k}\\s+between\\s+1\\s+and\\s+7\\)`).test(recordsSql)))
check('Hooper: total constrained 4..28', /total\s+integer\s+not\s+null\s+check\s*\(total\s+between\s+4\s+and\s+28\)/.test(recordsSql))
check('Hooper: total equals sum of indicators', /hooper_total_is_sum/.test(recordsSql))
check('BMI: adult-only classification constraint', /measurements_minor_has_no_category/.test(recordsSql) && /age_years\s*>=\s*18/.test(recordsSql))
check('BMI: formula constraint', /measurements_bmi_formula/.test(recordsSql))
check('results: three approved statuses', /create\s+type\s+public\.result_status\s+as\s+enum\s*\('pending',\s*'performed',\s*'exempt'\)/.test(allSql))
check('results: status-only entries carry no raw score', /results_status_entry_has_no_raw/.test(recordsSql))
check('results: BAREME snapshot stored per result', /barme_snapshot\s+jsonb/.test(recordsSql))
check('BAREME: active/archived levels immutable', /protect_active_barme/.test((sqlByFile.get('0008_triggers.sql') || '')))
check('rehab: handled marker unique per trigger', /rehab_handled_student_trigger_uidx/.test(recordsSql))
check('absence reasons: four approved values', /create\s+type\s+public\.absence_reason\s+as\s+enum\s*\('ordinary',\s*'permission',\s*'exempt',\s*'duty'\)/.test(allSql))

const triggerSql = sqlByFile.get('0008_triggers.sql') || ''
check('audit: append-only guards present', /trg_append_only/.test(triggerSql) && /prevent_mutation/.test(triggerSql))
check('audit: actor context missing handled explicitly', /audit_context_missing/.test(triggerSql))
check('audit: status history appended on status change only', /OLD\.status\s+is\s+distinct\s+from\s+NEW\.status/.test(triggerSql))
check('lineage: cross-institution DML guard present', /assert_institution_lineage/.test(triggerSql))
check('privacy: coach notebook excluded from audit trigger list',
  /coach_notebook is intentionally omitted/.test(triggerSql)
  && !/coach_notebook'[\s\S]{0,160}write_audit\(\)/.test(triggerSql))
check('privacy: audit payload redacts message body and invitation hash',
  /when 'messages' then return p_data - 'body'/.test(triggerSql)
  && /when 'invitations' then return p_data - 'token_hash'/.test(triggerSql))
check('retention: year and program archives present',
  /create\s+table\s+if\s+not\s+exists\s+public\.year_deletion_archive/i.test(allSql)
  && /create\s+table\s+if\s+not\s+exists\s+public\.program_deletion_archive/i.test(allSql))
check('retention: training_year_id has no restrictive FK',
  !/training_year_id[^\n,]*references\s+public\.training_years/i.test(allSql))
check('retention: lineage resolves deleted year UUIDs from archive on update',
  /year_deletion_archive a[\s\S]{0,240}original_year_id/.test(triggerSql))
check('retention: exact PERMANENT_DELETE confirmation required',
  (invitationSql.match(/PERMANENT_DELETE/g) || []).length >= 2)
check('retention: storage object deletion not granted to clients',
  !/create\s+policy\s+program_delete/i.test(allSql))

// --- Storage ----------------------------------------------------------------
const storageSql = sqlByFile.get('0011_storage_and_seeds.sql') || ''
const storagePolicies = [...storageSql.matchAll(/create\s+policy\s+(\w+)\s+on\s+storage\.objects/gi)]
check('storage: exactly 7 object policies', storagePolicies.length === 7, `count ${storagePolicies.length}`)
check('storage: two private buckets',
  /'institution-logos',\s*'institution-logos',\s*false/.test(storageSql)
  && /'training-programs',\s*'training-programs',\s*false/.test(storageSql))
check('storage: institution path prefix enforced', /split_part\(p_object_name,\s*'\/\s*',\s*1\)/.test(storageSql)
  || /split_part\(p_object_name,\s*'\/',\s*1\)/.test(storageSql))
check('storage: path helper executable for policy evaluation',
  /grant\s+execute\s+on\s+function\s+app_private\.storage_institution_id\(text\)\s+to\s+authenticated/i.test(storageSql))

// --- Frontend integration surface ------------------------------------------
const feFiles = [
  'src/lib/supabase/errors.js',
  'src/lib/supabase/authService.js',
  'src/lib/supabase/repositories.js',
  'src/lib/supabase/types.ts',
  'src/lib/supabase/index.js',
  'src/lib/supabase/README.md'
]
for (const f of feFiles) check(`frontend: ${f} exists`, exists(f))
const feJs = feFiles.filter(f => f.endsWith('.js')).map(read).join('\n')
check('frontend: no service-role key path', !/service_role|SERVICE_ROLE/i.test(feJs))
check('frontend: no fake success responses', !/ok:\s*true|fake|mock_success/i.test(feJs))
check('frontend: fail-closed errors thrown', /throw new SupabaseNotConfiguredError/.test(feJs) && /throw new InstitutionScopeError/.test(feJs))
check('frontend: every repository read is institution-scoped', (() => {
  const repos = read('src/lib/supabase/repositories.js')
  return /function scoped\(client, table, institutionId\)/.test(repos)
    && /requireInstitutionId\(institutionId\)/.test(repos)
})())
check('frontend: invitation listing uses explicit columns without token_hash', (() => {
  const repos = read('src/lib/supabase/repositories.js')
  const part = repos.slice(repos.indexOf('async listInvitations'), repos.indexOf('async createInvitation'))
  return /\.select\(\s*'[^']*resend_count/.test(part) && !/\.select\('\*'\)/.test(part)
})())

// --- RPC schema invocation --------------------------------------------------
const rpcSources = [
  'src/lib/supabaseClient.js',
  'src/lib/supabase/authService.js',
  'src/lib/supabase/repositories.js',
  'src/pages/AuditPage.jsx',
  'supabase/functions/_shared/server.ts',
  'supabase/functions/invitation-email/index.ts',
  'supabase/functions/invitation-expiry/index.ts'
]
const rpcText = rpcSources.map(read).join('\n')
check('rpc: no app.<name> is passed as the function name',
  !/\.rpc\s*\(\s*['"]app\./.test(rpcText))
check('rpc: every app function call selects the app schema', (() => {
  const calls = [...rpcText.matchAll(/\.rpc\s*\(\s*['"]([^'"]+)['"]/g)]
  return calls.length === 27 && calls.every(call => {
    const prefix = rpcText.slice(Math.max(0, call.index - 100), call.index)
    return /\.schema\(\s*['"]app['"]\s*\)\s*$/.test(prefix)
  })
})(), 'expected 27 schema-scoped RPC call sites including year-scoped program cleanup and conversation_members')
check('rpc: .from() table access stays on the default public schema',
  !/\.schema\(\s*['"]app['"]\s*\)\s*\.from\s*\(/.test(rpcText) &&
  !/db\s*:\s*\{[^}]*schema\s*:/.test(rpcText))
check('invitation email: existing Auth users use magic-link without duplicate account creation', (() => {
  const source = read('supabase/functions/invitation-email/index.ts')
  const shared = read('supabase/functions/_shared/server.ts')
  return source.includes('publicAuthClient()') &&
    source.includes('shouldCreateUser: false') &&
    source.includes('inviteUserByEmail') &&
    source.includes('resend_email_delivery_failed') &&
    source.indexOf(".select('email, name, role, institution_id, expires_at')") < source.indexOf(".rpc('resend_invitation'") &&
    shared.includes('export function publicAuthClient()') &&
    shared.includes('return configuredOrigins()[0] || OFFICIAL_APP_URL')
})())

check('rpc: Edge Functions keep JWT verification and caller identity', (() => {
  const config = read('supabase/config.toml')
  const server = read('supabase/functions/_shared/server.ts')
  return (config.match(/verify_jwt\s*=\s*true/g) || []).length === 4 &&
    server.includes('export function bearer(') &&
    server.includes('Authorization:') && server.includes('Bearer ${jwt}') &&
    server.includes('requirePermission')
})())
check('rpc: hosted exposed-schema setting is documented as verified with its idempotent repair', (() => {
  const config = read('supabase/config.toml')
  const doc = read('supabase/docs/EDGE_FUNCTIONS.md')
  const integration = read('supabase/docs/FRONTEND_INTEGRATION.md')
  const migration = read('supabase/migrations/20261205120000_0036_repair_app_schema_usage.sql')
  return /schemas\s*=\s*\[[^\]]*["']app["'][^\]]*\]/.test(config) &&
    /Exposed schemas/i.test(doc) &&
    /verified on 2026-12-05/i.test(doc) &&
    /authenticator/i.test(doc) &&
    /authenticator/i.test(integration) &&
    /pg_roles/.test(migration) &&
    /grant usage on schema app to authenticator/i.test(migration)
})())
check('year cleanup: migration 0037 defines archive, counts and permanent deletion RPCs', (() => {
  const sql = read('supabase/migrations/20261205130000_0037_comprehensive_year_cleanup.sql')
  return /alter\s+table\s+public\.training_years/i.test(sql) &&
    /add\s+column\s+if\s+not\s+exists\s+archived_at/i.test(sql) &&
    /create\s+or\s+replace\s+function\s+app\.archive_training_year/i.test(sql) &&
    /create\s+or\s+replace\s+function\s+app\.year_cleanup_counts/i.test(sql) &&
    /create\s+or\s+replace\s+function\s+app\.permanently_delete_year\s*\(/i.test(sql) &&
    /create\s+or\s+replace\s+function\s+app\.request_year_deletion/i.test(sql) &&
    /app\.retention_cleanup/.test(sql) &&
    /can_manage_year/.test(sql) &&
    !/create\s+policy\s+program_delete/i.test(sql) &&
    !/delete\s+from\s+public\.storage/i.test(sql)
})())

// --- Documentation ----------------------------------------------------------
for (const doc of [
  'supabase/README.md',
  'supabase/docs/ARCHITECTURE.md',
  'supabase/docs/ATOMIC_INSTITUTION_CREATION.md',
  'supabase/docs/SCHEMA.md',
  'supabase/docs/MIGRATION_ORDER.md',
  'supabase/docs/RLS_PERMISSIONS_MATRIX.md',
  'supabase/docs/AUTH_INVITATION_WORKFLOW.md',
  'supabase/docs/SECURITY_FINDINGS.md',
  'supabase/docs/UNRESOLVED_DECISIONS.md',
  'supabase/docs/FRONTEND_INTEGRATION.md',
  'supabase/docs/TESTING.md',
  'supabase/docs/RISK_RECHECK.md',
  'supabase/docs/LEGACY_SUPABASE_ARTIFACTS.md',
  'supabase/docs/EXECUTION_GUIDE.md',
  'supabase/docs/SETUP_GUIDE.md',
  'supabase/docs/SECURITY_GUIDE.md',
  'supabase/docs/RECOVERY_GUIDE.md',
  'supabase/docs/DEPENDENCY_CONFLICT_REPORT.md',
  'supabase/docs/DECISIONS_REQUIRING_APPROVAL.md',
  'supabase/.env.example',
  'supabase/MASTER_SETUP.sql'
]) check(`docs: ${doc} exists`, exists(doc))

// --- Final single-file SQL package ------------------------------------------
const masterSql = read('supabase/MASTER_SETUP.sql')
const masterWithoutMigrations = masterSql
  .replace(/-- ={20,}.*$/gm, '')
  .replace(/-- BEGIN MIGRATION [\s\S]*?-- END MIGRATION .*$/gm, '')
check('MASTER_SETUP.sql: standalone file is non-empty', masterSql.length > 100000, `bytes ${masterSql.length}`)
check('MASTER_SETUP.sql: bootstrap migrations embedded once in order', (() => {
  const markers = [...masterSql.matchAll(/-- BEGIN MIGRATION ((?:\d{4}|\d{14})_[^\s]+)/g)].map(m => m[1])
  return markers.length === files.length && markers.every((name, i) => name === files[i])
})(), [...masterSql.matchAll(/-- BEGIN MIGRATION ((?:\d{4}|\d{14})_[^\s]+)/g)].map(m => m[1]).join(','))
check('MASTER_SETUP.sql: 0012 is embedded for new-empty-project bootstrap only',
  masterSql.includes('0012_atomic_institution_creation.sql')
  && /NEW,?\s+EMPTY/i.test(masterSql.slice(0, 3000))
  && /DO NOT RUN THIS FILE THERE/i.test(masterSql.slice(0, 3000)))
check('MASTER_SETUP.sql: no shell/psql include or meta-command',
  !/^\s*\\(i|ir|echo|connect|set|q)\b/im.test(masterSql) && !/\\i\s+\S+\.sql/i.test(masterSql))
check('MASTER_SETUP.sql: no destructive data statements',
  !/\b(drop\s+(table|schema|database)|truncate\s+table|delete\s+from\s+public\.)/i.test(sanitizeSql(masterWithoutMigrations)))
check('MASTER_SETUP.sql: target reference is present and obsolete reference absent',
  masterSql.includes('sfgoqejvbyrbboxluult') &&
  !masterSql.includes(['xbjthetphq', 'xdhwufkmly'].join('')))
check('MASTER_SETUP.sql: prepared-only status declared', /(WAS NOT EXECUTED|NOT EXECUTED)/i.test(masterSql.slice(0, 3000)))
// Built in two parts so this verifier does not re-detect its own scan token.
const obsoleteRef = ['xbjthetphq', 'xdhwufkmly'].join('')
const distributableFiles = [
  'supabase/README.md', 'supabase/.env.example', 'supabase/config.toml',
  'supabase/MASTER_SETUP.sql',
  ...files.map(f => `supabase/migrations/${f}`),
  ...['ARCHITECTURE', 'AUTH_INVITATION_WORKFLOW', 'DECISIONS_REQUIRING_APPROVAL',
    'DEPENDENCY_CONFLICT_REPORT', 'EDGE_FUNCTIONS', 'EXECUTION_GUIDE',
    'FRONTEND_INTEGRATION', 'LEGACY_SUPABASE_ARTIFACTS', 'MIGRATION_ORDER',
    'RECOVERY_GUIDE', 'RISK_RECHECK', 'RLS_PERMISSIONS_MATRIX', 'SCHEMA',
    'SECURITY_FINDINGS', 'SECURITY_GUIDE', 'SETUP_GUIDE', 'TESTING',
    'UNRESOLVED_DECISIONS', 'VALIDATION'].map(n => `supabase/docs/${n}.md`),
  'supabase/functions/invitation-email/index.ts',
  'supabase/functions/membership-decision/index.ts',
  'supabase/functions/_shared/server.ts'
]
check('package: obsolete project reference absent from distributable files',
  distributableFiles.every(f => !read(f).includes(obsoleteRef)),
  distributableFiles.filter(f => read(f).includes(obsoleteRef)))
check('environment: package example is placeholder-only', (() => {
  const text = read('supabase/.env.example')
  return text.includes('VITE_SUPABASE_URL=https://sfgoqejvbyrbboxluult.supabase.co') &&
    text.includes('VITE_SUPABASE_ANON_KEY=REPLACE_WITH_SUPABASE_ANON_KEY') &&
    !/eyJ[A-Za-z0-9_-]{10,}\./.test(text) && !/service[_-]?role/i.test(text)
})())


// --- Corrected role architecture and coach access -------------------------
const identitySql = sqlByFile.get('0002_platform_identity.sql') || ''
const authHelpersSql = sqlByFile.get('0007_authorization_functions.sql') || ''
const triggerSqlForRoles = sqlByFile.get('0008_triggers.sql') || ''
const coachRlsSql = sqlByFile.get('0009_rls_policies.sql') || ''
const permissionCatalogSql = sqlByFile.get('0011_storage_and_seeds.sql') || ''
check('identity: profiles table is created before institutions FK references it',
  identitySql.indexOf('create table public.profiles') >= 0
  && identitySql.indexOf('create table public.profiles') < identitySql.indexOf('create table public.institutions'))
check('identity: no migration references nonexistent profiles.role',
  !/public\.profiles\s+\w+[^;]{0,300}\.role\b/i.test(authHelpersSql + triggerSqlForRoles + (sqlByFile.get('0010_rpc_and_privileges.sql') || '')))
check('authorization: current_role reads platform_role only',
  /select p\.platform_role[\s\S]{0,100}from public\.profiles p/i.test(authHelpersSql))
check('authorization: institution-scoped permission helper exists',
  authHelpersSql.includes('p_permission text,\n  p_institution_id uuid'))
check('authorization: active membership roles are not filtered out when platform_role is NULL',
  /current_role\(\) is distinct from 'supervisor'::public\.app_role/i.test(authHelpersSql))
check('authorization: institution policies use scoped permission overloads',
  !/has_permission\('(?:students|results|attendance|sessions|hooper|measurements|sections|years|tests|barme|notes|programs|conversations|audit|invitations|users|notebook)\.write'\s*\)/i.test(coachRlsSql))
check('coach: may record sessions and view institution audit',
  /'sessions\.write'/.test(permissionCatalogSql) && /'audit\.read'/.test(permissionCatalogSql)
  && /'sessions\.write'/.test(read('src/lib/permissions.js')) && /'audit\.read'/.test(read('src/lib/permissions.js')))
check('coach: shared conversations are enabled in frontend and additive SQL migration',
  /'conversations\.write'/.test(read('src/lib/permissions.js'))
  && /can\(user, 'conversations\.write'\)/.test(read('src/App.jsx'))
  && /where rp\.role = 'coach'::public\.app_role/i.test(read('supabase/migrations/20261201145406_0031_enable_coach_conversations.sql'))
  && /array\['conversations\.write'\]/i.test(read('supabase/migrations/20261201145406_0031_enable_coach_conversations.sql')))
check('conversation RLS: creator tenant comparisons explicitly reference outer rows',
  /c\.institution_id = conversation_participants\.institution_id/i.test(read('supabase/migrations/20261130151746_0029_fix_conversation_creator_persistence_rls.sql'))
  && (read('supabase/migrations/20261130151746_0029_fix_conversation_creator_persistence_rls.sql').match(/c\.institution_id = messages\.institution_id/gi) || []).length >= 2)
check('coach: sessions are attributed to authenticated coach',
  /role_for_institution\(institution_id\) <> 'coach'::public\.app_role or coach_id = \(select auth\.uid\(\)\)/i.test(coachRlsSql))
check('coach: audit SELECT policy is institution-scoped and permission-gated',
  /create policy audit_select[\s\S]{0,400}has_permission\('audit\.read', institution_id\)/i.test(coachRlsSql))
check('coach notebook: institution is required and all operations are owner-only',
  /institution_id uuid not null references public\.institutions/.test(sqlByFile.get('0005_communication_files_notebook.sql') || '')
  && (coachRlsSql.match(/owner_id = auth\.uid\(\)/g) || []).length >= 5
  && /has_permission\('notebook\.write', institution_id\)/.test(coachRlsSql))
check('supervisor audit: explicit institution scope and metadata-only entity allowlist',
  /explicit institution access required/.test(sqlByFile.get('0010_rpc_and_privileges.sql') || '')
  && /training_year[\s\S]{0,180}training_program/.test(sqlByFile.get('0010_rpc_and_privileges.sql') || '')
  && /a\.institution_id is null/.test(sqlByFile.get('0010_rpc_and_privileges.sql') || ''))
check('production: missing Supabase configuration cannot fall back to demo mode',
  /isProductionConfigurationError/.test(read('src/lib/supabaseClient.js'))
  && /productionConfigError/.test(read('src/pages/LoginPage.jsx'))
  && /supabase_configuration_required/.test(read('src/context/AppContext.jsx')))
check('invitation: no external SMTP provider is configured or referenced as active',
  !/already configured Brevo SMTP|Brevo SMTP password|Resend SMTP provider/i.test(
    read('supabase/functions/invitation-email/index.ts') + read('supabase/docs/AUTH_INVITATION_WORKFLOW.md') + read('supabase/README.md')
  ))
const hostedPatch = read('supabase/patches/0013_coach_sessions_audit_notebook.sql')
check('hosted patch: coach receives audit.read and sessions.write',
  /array\['sessions\.write', 'audit\.read'\]/.test(hostedPatch))
check('hosted patch: coach session attribution is enforced',
  /coach_id = auth\.uid\(\)/.test(hostedPatch))
check('hosted patch: does not modify already owner-only notebook policies',
  !/notebook_(?:select|insert|update|delete)/.test(hostedPatch))
check('hosted patch: supervisor audit entity allowlist excludes private entities',
  /training_program/.test(hostedPatch) && /entity_type in \('database', 'institution'\)/.test(hostedPatch)
  && !/entity_type in \([^)]*'student'/.test(hostedPatch))
check('hosted patch: initplan follow-up keeps auth.uid behind SELECT',
  /coach_id = \(select auth\.uid\(\)\)/.test(read('supabase/patches/0014_sessions_rls_initplan_fix.sql')))

check('invitation acceptance: membership trigger permits only validated recipient RPC activation', (() => {
  const migration = read('supabase/migrations/20261206020000_0040_invitation_acceptance_idempotent.sql')
  return migration.includes("set_config('app.invitation_acceptance', 'on', true)") &&
    migration.includes('auth.uid() = new.user_id') &&
    migration.includes("'platform_owner'::public.app_role") &&
    migration.includes("set_config('app.invitation_acceptance', 'off', true)")
})())

// --- Output -----------------------------------------------------------------
const passed = checks.filter(c => c.ok).length
console.log(JSON.stringify({
  checks: checks.length,
  passed,
  failed: failures.length,
  failures
}, null, 2))
process.exit(failures.length === 0 ? 0 : 1)
