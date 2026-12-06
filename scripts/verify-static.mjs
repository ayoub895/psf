// Static verification for the current PERFORMANCE SPORTIVE source package.
// Local/read-only: no network, database connection, SQL execution or deployment.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { translations } from '../src/lib/i18n.js'
import { ROLE_KEYS } from '../src/lib/permissions.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const exists = file => fs.existsSync(path.join(root, file))
const checks = []
const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail })
const walk = (dir, extensions) => {
  const out = []
  const visit = current => {
    for (const item of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, item.name)
      if (item.isDirectory()) visit(full)
      else if (extensions.includes(path.extname(item.name))) out.push(path.relative(root, full).split(path.sep).join('/'))
    }
  }
  visit(path.join(root, dir))
  return out
}

// Internationalisation
const sourceFiles = [...walk('src', ['.js', '.jsx']), ...walk('tests', ['.js', '.mjs'])]
const usedKeys = new Set()
for (const file of sourceFiles) {
  const source = read(file)
  for (const match of source.matchAll(/\bt\(\s*["']([A-Za-z0-9_.-]+)["']/g)) usedKeys.add(match[1])
}
const englishKeys = Object.keys(translations.en)
const missingKeys = [...usedKeys].filter(key => !Object.hasOwn(translations.en, key))
const rowKeys = [...read('src/lib/i18n.js').matchAll(/^\s*\['([^']+)'\s*,/gm)].map(match => match[1])
const duplicateKeys = [...new Set(rowKeys.filter((key, index) => rowKeys.indexOf(key) !== index))]
check('i18n: Arabic, French and English key sets match', ['ar', 'fr', 'en'].every(lang => englishKeys.every(key => Object.hasOwn(translations[lang], key))))
check('i18n: no duplicate or missing translation keys', duplicateKeys.length === 0 && missingKeys.length === 0, { duplicateKeys, missingKeys })
check('i18n: no empty translations', Object.values(translations).every(dict => Object.values(dict).every(value => String(value ?? '').trim())))

// Application identity, PWA and deployment package
const manifest = JSON.parse(read('public/manifest.webmanifest'))
check('identity: official app name and standalone PWA', manifest.name === 'Performance Sportive' && manifest.display === 'standalone' && manifest.start_url === '/')
check('PWA: all manifest icon files exist', (manifest.icons || []).every(icon => exists(path.join('public', icon.src.replace(/^\//, '')))))
check('PWA: service worker cache is versioned', /CACHE_PREFIX\s*\+\s*['"]v\d+['"]/.test(read('public/sw.js')))
const wrangler = JSON.parse(read('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, ''))
check('Cloudflare: correct Performance Sportive static SPA target', wrangler.name === 'performance-sportive' && wrangler.assets?.directory === './dist' && wrangler.assets?.not_found_handling === 'single-page-application' && !Object.hasOwn(wrangler, 'main'))
check('deployment: source and production distribution entry points exist', exists('index.html') && exists('dist/index.html') && exists('wrangler.jsonc'))

// Supabase project and security boundaries
const envExample = read('env.example')
const retiredSupabaseReference = ['dnauapl', 'myccpl', 'qxfjzur'].join('')
check('Supabase: package points to the agreed project', envExample.includes('https://sfgoqejvbyrbboxluult.supabase.co') && !envExample.includes(retiredSupabaseReference))
check('Supabase: no service-role key or external SMTP secret in client env example', !/SERVICE[_-]?ROLE.*=\S/i.test(envExample) && !/^\s*SMTP.*PASSWORD\s*=/im.test(envExample))
const client = read('src/lib/supabaseClient.js')
check('Supabase: browser client has no service-role environment lookup', !/import\.meta\.env\.[A-Z_]*SERVICE[_-]?ROLE|readEnv\([^)]*SERVICE[_-]?ROLE|sb_secret_/i.test(client))
check('Supabase: RPC calls are schema-scoped', !/\.rpc\(\s*['"]app\./.test(walk('src', ['.js', '.jsx']).map(read).join('\n')))

// Agreed roles and invitation lifecycle
check('roles: exactly four active roles', JSON.stringify(ROLE_KEYS) === JSON.stringify(['platform_owner', 'director', 'admin', 'coach']))
const auth = read('src/lib/supabase/authService.js')
const invitationSql = read('supabase/migrations/20261206020000_0040_invitation_acceptance_idempotent.sql')
const context = read('src/context/AppContext.jsx')
check('invitations: no duplicate signup during acceptance', !auth.includes('auth.signUp') && auth.includes('needsInvitationSession'))
check('invitations: Auth link session and recipient password precede one-time redemption', auth.includes('auth.getSession()') && auth.includes('auth.updateUser({ password })') && auth.includes("rpc('accept_invitation'"))
check('invitations: only the implicit invite callback leaves PKCE', client.includes('resolveAuthFlow') && client.includes('flowType: authFlow') && read('src/lib/supabase/authCallback.js').includes("callback.kind === 'implicit'"))
check('invitations: a retry after a committed acceptance returns the same institution', invitationSql.includes("if v_inv.status = 'accepted'") && invitationSql.includes('return v_inv.institution_id') && invitationSql.includes('for update'))
check('invitations: database activates membership immediately without email-confirmation prerequisite', invitationSql.includes("'active'") && invitationSql.includes("set_config('app.invitation_acceptance', 'on', true)") && invitationSql.includes('validate_membership_transition') && !/email_confirmed_at\s+is\s+null/i.test(invitationSql) && !/status\s*=\s*'pending'/i.test(invitationSql))
check('invitations: accepted local memberships are active and route to the dashboard', read('src/lib/db.js').includes("membershipStatus: 'active'") && context.includes("navigate(result.user?.membershipStatus === 'active' ? 'dashboard' : 'awaiting-approval')"))
check('invitations: no old email-confirmation error is shown to invitees', !read('src/pages/LoginPage.jsx').includes('email_confirmation_required') && read('src/lib/i18n.js').includes('auth.invitationSessionRequired'))
check('invitations: legacy pending approvals are explicit; new invitations need no approval queue', read('src/pages/PlatformInvitationsPage.jsx').includes('pendingMembersForActor') && read('src/pages/PlatformInvitationsPage.jsx').includes('invitations.approve') && !read('src/pages/SettingsPage.jsx').includes('canReviewMembers'))

// Training year cleanup and institutional program separation
const programs = read('src/pages/ProgramsPage.jsx')
const domain = read('src/lib/db.js')
const adapter = read('src/lib/supabase/dbAdapter.js')
const yearSql = read('supabase/migrations/20261206010000_0039_year_scoped_program_cleanup.sql')
check('year cleanup: program documents carry an optional training-year relationship', programs.includes('trainingYearId: selectedYearId') && adapter.includes("training_year_id: 'trainingYearId'"))
check('year cleanup: local archive removes year-specific program and archive metadata', domain.includes('const programs = (db.programs || []).filter(item => item.trainingYearId === yearId)') && domain.includes('db.programHistoryArchives = withoutIds'))
check('year cleanup: Supabase removes year-specific program metadata and reports counts', yearSql.includes('cleanup_year_program_records') && yearSql.includes("'programArchives'") && yearSql.includes('training_year_id'))
check('year cleanup: Storage API deletes only year-bound program files', yearSql.includes('program_year_cleanup_delete') && read('src/lib/supabase/repositories.js').includes("storage.from('training-programs').remove") && context.includes('removeProgramStorageFiles(paths)'))
check('year cleanup: institution-wide programs are preserved', yearSql.includes('NULL means institution-wide') && yearSql.includes('training_year_id IS NULL'))

// Sports calculations and required pages
const calc = read('src/lib/calc.js')
const attendance = read('src/pages/AttendancePage.jsx')
check('sports: four official tests and quarter-point scoring exist', ['hold', 'forearm', 'abs', 'navette'].every(key => calc.includes(key)) && calc.includes('roundToQuarter') && calc.includes('Math.round(number * 4) / 4'))
check('sports: adult-only BMI classification exists', calc.includes('age < 18'))
check('sports: Hooper uses four indicators and 4–28 total', calc.includes('hooperTotal') && calc.includes('very_poor'))
check('attendance: approved absence reasons and two-session rehabilitation exist', ['permission', 'duty', 'maladie', 'exempt'].every(reason => attendance.includes(reason)) && calc.includes('markerSessionsLeft = 2'))
check('application: all primary pages are present', ['LoginPage','DashboardPage','StudentsPage','ResultsPage','AttendancePage','MeasurementsPage','HooperPage','AnalysisPage','ReportsPage','YearsPage','ProgramsPage','SettingsPage'].every(name => exists(`src/pages/${name}.jsx`)))

// Migration packaging and no-secret scan
const migrationFiles = fs.readdirSync(path.join(root, 'supabase/migrations')).filter(name => /\.sql$/.test(name)).sort()
const master = read('supabase/MASTER_SETUP.sql')
check('Supabase: all numbered migrations are embedded in clean-install SQL', migrationFiles.every(name => master.includes(name)))
const textFiles = [...walk('src', ['.js', '.jsx']), ...walk('supabase', ['.sql', '.ts', '.md']), 'env.example']
const secretFindings = []
for (const file of textFiles) {
  const content = read(file)
  if (/sb_secret_[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(content)) secretFindings.push(file)
}
check('security: no secret-like credential in source package', secretFindings.length === 0, secretFindings)

const passed = checks.filter(item => item.ok).length
const failed = checks.length - passed
console.log(JSON.stringify({ checks: checks.length, passed, failed, failures: checks.filter(item => !item.ok) }, null, 2))
if (failed) process.exitCode = 1
