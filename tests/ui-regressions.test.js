import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const settings = fs.readFileSync(new URL('../src/pages/SettingsPage.jsx', import.meta.url), 'utf8')
const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
const adapter = fs.readFileSync(new URL('../src/lib/supabase/dbAdapter.js', import.meta.url), 'utf8')
const years = fs.readFileSync(new URL('../src/pages/YearsPage.jsx', import.meta.url), 'utf8')
const sw = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
const attendance = fs.readFileSync(new URL('../src/pages/AttendancePage.jsx', import.meta.url), 'utf8')
const appContext = fs.readFileSync(new URL('../src/context/AppContext.jsx', import.meta.url), 'utf8')

test('desktop density scales rem-based UI from the html root without changing tablet/mobile rules', () => {
  const desktop = css.match(/@media \(min-width: 1025px\) \{([\s\S]*?)\n\}/)?.[1] || ''
  assert.match(desktop, /html\s*\{\s*font-size:\s*14px;/)
  assert.match(desktop, /body\s*\{\s*font-size:\s*14px;/)
  assert.match(css, /@media \(max-width: 820px\)/)
  assert.match(css, /@media \(max-width: 520px\)/)
})

test('Platform Owner invitation institution options use the authorised visible institution list', () => {
  assert.match(settings, /visibleInstitutions\.map\(item => \(/)
  const invitationField = settings.slice(settings.indexOf("label={t('invitations.institution')}"), settings.indexOf('</Field>', settings.indexOf("label={t('invitations.institution')}")))
  assert.match(invitationField, /visibleInstitutions\.map/)
  assert.doesNotMatch(invitationField, /db\.institutions/)
  assert.match(settings, /availableIds\.has\(current\.institutionId\)/)
  assert.match(settings, /institutionId: result\.institution\.id/)
})

test('remote Platform Owner settings do not expose retired explicit-access controls or invitation approval UI', () => {
  assert.match(settings, /const canManageAccess = user\.role === 'platform_owner' && canDo\('platform\.users\.write'\) && !supabaseClient/)
  assert.doesNotMatch(settings, /canReviewMembers|pendingMembersForActor|invitations\.approve/)
  assert.match(settings, /\{canManageAccess \? \(/)
})

test('mobile navigation exposes its drawer relationship and expanded state accessibly', () => {
  assert.match(app, /aria-expanded=\{menuOpen\}/)
  assert.match(app, /aria-controls="app-sidebar"/)
  assert.match(app, /id="app-sidebar"/)
  assert.match(app, /menuOpen \? <button className="sidebar-scrim"/)
})


test('year and program permanent deletion is routed through audited Supabase RPCs', () => {
  assert.match(adapter, /repos\.requestYearDeletion\(row\.id\)/)
  assert.match(adapter, /repos\.permanentlyDeleteYear\(id, 'PERMANENT_DELETE'\)/)
  assert.match(adapter, /repos\.permanentlyDeleteProgram\(id, 'PERMANENT_DELETE'\)/)
  assert.match(years, /canManageYears && year\.archived && year\.deletionPending/)
  assert.match(years, /year\.status === 'active/)
  assert.match(appContext, /const manageYear = useCallback/)
})


test('service worker cache version is advanced so installed clients can receive the repaired assets', () => {
  assert.match(sw, /const CACHE = CACHE_PREFIX \+ 'v6'/)
  assert.doesNotMatch(sw, /CACHE_PREFIX \+ 'v3'/)
  assert.doesNotMatch(sw, /CACHE_PREFIX \+ 'v5'/)
})


test('rehabilitation follow-up can be marked from attendance and uses the secured RPC in Supabase mode', () => {
  assert.match(attendance, /markRehabHandled\(/)
  assert.match(attendance, /attendance\.markHandled/)
  assert.match(adapter, /repos\.markRehabHandled\(row\.studentId, row\.triggeredAt\)/)
  assert.match(attendance, /summary\.rehab\.handled/)
})
