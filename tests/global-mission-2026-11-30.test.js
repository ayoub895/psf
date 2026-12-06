import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isQualifyingAbsence, rehabilitationState } from '../src/lib/calc.js'
import { saveAttendance } from '../src/lib/db.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8')

const settings = read('src/pages/SettingsPage.jsx')
const context = read('src/context/AppContext.jsx')
const invitationService = read('src/lib/supabase/invitationService.js')
const server = read('supabase/functions/_shared/server.ts')
const i18n = read('src/lib/i18n.js')
const docs = read('supabase/docs/EDGE_FUNCTIONS.md')

test('invitation form prevents double submit and keeps a consistent busy state', () => {
  assert.match(settings, /const \[inviteBusy, setInviteBusy\] = useState\(false\)/)
  assert.match(settings, /if \(inviteBusy\) return/)
  assert.match(settings, /setInviteBusy\(true\)/)
  assert.match(settings, /setInviteBusy\(false\)/)
  assert.match(settings, /disabled=\{inviteBusy\}/)
  assert.match(settings, /t\(inviteBusy \? 'invitations\.sending' : 'invitations\.send'\)/)
})

test('invitation form never shows success after an exception or a failed invite', () => {
  assert.doesNotMatch(settings, /toast\(t\(result\.emailSent \? 'invitations\.emailDelivered' : 'invitations\.sent'\)\)/)
  assert.match(settings, /if \(!result\.ok\) \{/)
  assert.match(settings, /toast\(t\(messageKey\)\)/)
  assert.match(settings, /\} catch \{[\s\S]{0,120}setInviteError\(t\('errors\.generic'\)\)/)
  assert.doesNotMatch(settings, /isRemote \? <p className="muted small">\{t\('invitations\.emailDelivered'\)\}/)
})

test('invitation form distinguishes created, confirmed email and pending refresh', () => {
  const requiredKeys = [
    'invitations.created',
    'invitations.createdEmailPending',
    'invitations.emailConfirmed',
    'invitations.emailConfirmedRefreshPending',
    'invitations.createdRefreshPending',
    'invitations.tokenEmailSent'
  ]
  for (const key of requiredKeys) assert.match(i18n, new RegExp(`\\['${key.replaceAll('.', '\\.')}'`))
  assert.match(settings, /const emailConfirmed = result\.emailSent === true/)
  assert.match(settings, /result\.refreshFailed/)
  assert.match(settings, /inviteEmailConfirmed \? 'invitations\.tokenEmailSent' : 'invitations\.tokenOnce'/)
})

test('AppContext exposes explicit invitation state and separates refresh from invite failure', () => {
  assert.match(context, /const response = await sendInvitationEmail\(data\)/)
  assert.match(context, /invitationCreated: true/)
  assert.match(context, /emailSent,/)
  assert.match(context, /emailDelivery: emailSent \? 'confirmed' : 'unconfirmed'/)
  assert.match(context, /refreshFailed = \(await refresh\(\)\) === null/)
  assert.match(context, /\} catch \(error\) \{\s*return remoteError\(error, 'invite_failed'\)/)
  assert.match(context, /emailDelivery: 'manual'/)
})

test('remoteError preserves a stable code and source without returning raw details', () => {
  assert.match(context, /const SAFE_REMOTE_CODE = /)
  assert.match(context, /const source = error\?\.source/)
  assert.match(context, /message: code/)
  assert.doesNotMatch(context, /message: error\?\.message \|\| error\?\.details \|\| code/)
})

test('Edge client labels failed calls with their origin and HTTP status', () => {
  assert.match(invitationService, /error\.source = 'edge'/)
  assert.match(invitationService, /error\.status = response\.status/)
  assert.match(invitationService, /edge_network_error/)
  assert.doesNotMatch(invitationService, /error\.details = payload\.details \|\| null[\s\S]{0,80}throw error[\s\S]{0,120}message: error/)
})

test('Edge CORS uses the official fallback, rejects unknown origins and never allows a wildcard', () => {
  assert.match(server, /OFFICIAL_APP_URL = 'https:\/\/performance-sportive\.ayoubmalleh772\.workers\.dev'/)
  assert.match(server, /Deno\.env\.get\('ALLOWED_ORIGINS'\) \|\| Deno\.env\.get\('APP_URL'\) \|\| OFFICIAL_APP_URL/)
  assert.doesNotMatch(server, /const configured = \(Deno\.env\.get\('ALLOWED_ORIGINS'\) \|\| appUrl\(\)\)/)
  assert.match(server, /export function isOriginAllowed/)
  assert.match(server, /origin_not_allowed/)
  assert.match(server, /value !== '\*'/)
  assert.doesNotMatch(server, /'access-control-allow-origin': '\*'/)
})

test('Edge documentation uses the official production origin', () => {
  assert.match(docs, /APP_URL=https:\/\/performance-sportive\.ayoubmalleh772\.workers\.dev/)
  assert.match(docs, /ALLOWED_ORIGINS=https:\/\/performance-sportive\.ayoubmalleh772\.workers\.dev/)
  assert.doesNotMatch(docs, /ayoubmalahi01\.workers\.dev/)
})

test('ordinary absence is stored as absent without a reason and still qualifies for rehab', () => {
  const db = {
    institutions: [{ id: 'inst1' }],
    sections: [{ id: 'sec1', institutionId: 'inst1' }],
    trainingYears: [{ id: 'y1', institutionId: 'inst1', status: 'active' }],
    students: [{ id: 's1', institutionId: 'inst1', sectionId: 'sec1', code: 'S1', status: 'active' }],
    attendance: [],
    audit: [],
    rehabHandled: []
  }
  const actor = { id: 'u1', role: 'director', institutionId: 'inst1', name: 'Director' }
  const saved = saveAttendance(db, actor, {
    date: '2026-01-10',
    sectionId: 'sec1',
    trainingYearId: 'y1',
    records: [{ studentId: 's1', status: 'absent', absenceReason: '' }]
  })
  assert.equal(saved.ok, true)
  assert.equal(db.attendance[0].absenceReason, null)
  assert.equal(isQualifyingAbsence(db.attendance[0]), true)

  const legacyAttempt = saveAttendance(db, actor, {
    date: '2026-01-11',
    sectionId: 'sec1',
    trainingYearId: 'y1',
    records: [{ studentId: 's1', status: 'absent', absenceReason: 'ordinary' }]
  })
  assert.equal(legacyAttempt.ok, false)
  assert.equal(legacyAttempt.error, 'absence_reason')

  const history = Array.from({ length: 5 }, (_, index) => ({
    date: `2026-02-0${index + 1}`, status: 'absent', absenceReason: null
  }))
  history.push({ date: '2026-02-06', status: 'present' })
  const state = rehabilitationState(history)
  assert.equal(state.triggeredAt, '2026-02-06')
  assert.equal(state.markerSessionsLeft, 2)
})

test('attendance UI exposes an ordinary absence option and accessible reason selector', () => {
  const attendance = read('src/pages/AttendancePage.jsx')
  assert.match(attendance, /const ABSENCE_REASONS = \['permission', 'duty', 'maladie', 'exempt'\]/)
  assert.match(attendance, /<option value="">\{t\('attendance\.absenceNone'\)\}<\/option>/)
  assert.match(attendance, /aria-label=\{`\$\{t\('attendance\.absenceReason'\)\} — \$\{studentName\(student, lang\)\}`\}/)
  assert.doesNotMatch(attendance, /absenceReason: existing\.absenceReason \|\| 'permission'/)
  assert.doesNotMatch(attendance, /absenceReason: 'permission'/)
  assert.match(i18n, /\['attendance\.absenceNone', 'بدون سبب \(غياب عادي\)'/)
})

test('invitation resend never reports confirmed email delivery without confirmation', () => {
  assert.match(settings, /setInviteEmailConfirmed\(Boolean\(result\.emailSent\)\)/)
  assert.match(settings, /result\.emailSent \? 'invitations\.emailConfirmed' : 'invitations\.resendEmailPending'/)
  assert.match(i18n, /\['invitations\.resendEmailPending',/)
  assert.doesNotMatch(settings, /action === 'resend'[\s\S]{0,160}toast\(t\('invitations\.sent'\)\)/)
})

test('unlabelled filter selects and basic metadata accessibility issues are corrected', () => {
  const students = read('src/pages/StudentsPage.jsx')
  const audit = read('src/pages/AuditPage.jsx')
  const html = read('index.html')
  assert.match(students, /<Select aria-label=\{t\('students\.section'\)\} value=\{sectionFilter\}/)
  assert.match(students, /<Select aria-label=\{t\('common\.gender'\)\} value=\{genderFilter\}/)
  assert.match(audit, /<Select aria-label=\{t\('audit\.entity'\)\} value=\{entity\}/)
  assert.match(html, /<meta name="description"/)
  assert.equal(fs.existsSync(path.join(root, 'public/robots.txt')), true)
})

test('muted text contrast and attendance touch targets are accessible', () => {
  const css = read('src/styles.css')
  assert.match(css, /--muted: #5f7268;/)
  assert.doesNotMatch(css, /--muted: #7c8d84;/)
  assert.match(css, /\.status-pill-group\{display:flex;flex-wrap:wrap;gap:5px\}/)
  assert.match(css, /\.status-pill\{\s*min-height:28px;padding:4px 10px;/)
})

test('final ZIP excludes the stale audit distribution and requires built robots.txt', () => {
  const builder = read('scripts/build-final-zip.mjs')
  const verifier = read('scripts/verify-final-zip.mjs')
  assert.match(builder, /const EXCLUDED_DIR_RE = .*dist-audit/)
  assert.match(verifier, /const skipDir = .*dist-audit/)
  assert.match(builder, /'dist\/robots\.txt'/)
  assert.match(verifier, /'dist\/robots\.txt'/)
  assert.doesNotMatch(verifier, /dist\/_redirects/)
})
