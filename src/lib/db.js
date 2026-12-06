// Local durable data layer + domain rules for PERFORMANCE SPORTIVE.
//
// The running application persists to localStorage (browser) and falls back to
// an in-memory store under Node so the domain can be integration-tested.
// Every mutation is institution-scoped, permission-checked and audited.
// Supabase schema/migrations are prepared separately; nothing here executes SQL.

import {
  TEST_KEYS,
  STRENGTH_KEYS,
  ALL_TEST_KEYS,
  activeBarmeFor,
  activeSur20BarmeFor,
  barmeById,
  blankSur20Levels,
  computeBmi,
  hooperTotal,
  marksForScale,
  navetteMetrics,
  parseNumber,
  performanceFromResults,
  rehabilitationState,
  scoreFromBarme,
  scoreFromSur20,
  sur20Direction,
  sur20Unit,
  SUR20_TEST_META,
  todayISO,
  validateSur20Barme
} from './calc.js'
import {
  can,
  canAccessInstitution,
  canInviteRole,
  isInstitutionRole,
  isMembershipActive,
  isPlatformOwner,
  mutationInstitutionId,
  normalizeRole,
  ROLE_KEYS,
  visibleInstitutionIds
} from './permissions.js'

export {
  can,
  canAccessInstitution,
  canInviteRole,
  isMembershipActive,
  isPlatformOwner,
  normalizeRole,
  visibleInstitutionIds,
  PERMISSIONS,
  ROLE_KEYS
} from './permissions.js'

export const DB_KEY = 'ps_master_db_v1'
export const SESSION_KEY = 'ps_master_session'
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000
export const DEMO_PASSWORD = 'Demo1234'
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const MEMBERSHIP_STATUSES = Object.freeze(['pending', 'active', 'rejected'])
export const RESULT_STATUSES = Object.freeze(['pending', 'performed', 'exempt'])

const memory = new Map()

function getStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
      return localStorage
    }
  } catch {
    /* ignore */
  }
  return {
    getItem: key => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: key => memory.delete(key),
    clear: () => memory.clear()
  }
}

export function uid(prefix = 'id') {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return `${prefix}_${globalThis.crypto.randomUUID()}`
    }
  } catch {
    /* ignore */
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function nowISO() {
  return new Date().toISOString()
}

async function sha256Hex(text) {
  try {
    if (globalThis.crypto && globalThis.crypto.subtle) {
      const data = new TextEncoder().encode(text)
      const digest = await globalThis.crypto.subtle.digest('SHA-256', data)
      return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('')
    }
  } catch {
    /* fall through to a deterministic non-cryptographic fallback */
  }
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}

export async function hashPassword(password, salt) {
  return sha256Hex(`${salt}::${password}`)
}

/**
 * Additive, non-destructive shape migration for local demo databases.
 * Existing historical records are never removed or recalculated.
 */
export function normalizeDB(db, options = {}) {
  const { allowBootstrapDefaults = true } = options || {}
  if (!db || !Array.isArray(db.institutions)) return db
  db.trainingYears = Array.isArray(db.trainingYears) ? db.trainingYears : []
  db.sur20Barmes = Array.isArray(db.sur20Barmes) ? db.sur20Barmes : []
  db.testCancellations = Array.isArray(db.testCancellations) ? db.testCancellations : []
  db.results = Array.isArray(db.results) ? db.results : []
  db.invitations = Array.isArray(db.invitations) ? db.invitations : []
  db.coachNotebook = Array.isArray(db.coachNotebook) ? db.coachNotebook : []
  db.conversations = Array.isArray(db.conversations) ? db.conversations : []
  db.messages = Array.isArray(db.messages) ? db.messages : []
  db.conversationHides = Array.isArray(db.conversationHides) ? db.conversationHides : []
  db.messageHides = Array.isArray(db.messageHides) ? db.messageHides : []
  db.resultStatusHistory = Array.isArray(db.resultStatusHistory) ? db.resultStatusHistory : []
  db.programHistoryArchives = Array.isArray(db.programHistoryArchives) ? db.programHistoryArchives : []
  db.yearHistoryArchives = Array.isArray(db.yearHistoryArchives) ? db.yearHistoryArchives : []
  db.ambiguousBarmeCleanupLog = Array.isArray(db.ambiguousBarmeCleanupLog) ? db.ambiguousBarmeCleanupLog : []
  db.audit = Array.isArray(db.audit) ? db.audit : []

  // Manager is now an alias of Director. Keep the original value as historical
  // metadata so accounts, audit references and compatibility are preserved.
  let normalizedManagerRoles = 0
  for (const user of db.users || []) {
    if (user.role === 'manager') {
      user.legacyRole = 'manager'
      user.role = 'director'
      user.roleNormalizedFrom = 'manager'
      user.roleNormalizedAt = user.roleNormalizedAt || nowISO()
      normalizedManagerRoles += 1
    }
    user.membershipStatus = MEMBERSHIP_STATUSES.includes(user.membershipStatus)
      ? user.membershipStatus
      : 'active'
  }
  if (normalizedManagerRoles > 0 && !db.roleNormalizationAudited) {
    pushAudit(db, null, {
      institutionId: null,
      action: 'normalize_role',
      entity: 'user',
      entityId: null,
      oldValue: { legacyManagerAccounts: normalizedManagerRoles },
      newValue: { role: 'director', accounts: normalizedManagerRoles }
    })
    db.roleNormalizationAudited = true
  }

  for (const result of db.results) {
    if (!result.status) result.status = result.excluded ? 'exempt' : 'performed'
  }

  for (const institution of db.institutions) {
    if (allowBootstrapDefaults) {
      let activeYear = db.trainingYears.find(
        year => year.institutionId === institution.id && year.status === 'active' && !year.archived
      )
      if (!activeYear) {
        const label = `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`
        activeYear = {
          id: uid('year'),
          institutionId: institution.id,
          label,
          startDate: `${new Date().getFullYear()}-09-01`,
          endDate: `${new Date().getFullYear() + 1}-08-31`,
          status: 'active',
          archived: false,
          createdAt: nowISO()
        }
        db.trainingYears.push(activeYear)
      }
      for (const gender of ['male', 'female']) {
        const hasConfig = db.sur20Barmes.some(
          barme => barme.institutionId === institution.id && barme.gender === gender
        )
        if (!hasConfig) {
          db.sur20Barmes.push({
            id: uid('sur20'),
            institutionId: institution.id,
            gender,
            version: 1,
            label: `${gender === 'male' ? 'Masculin' : 'Féminin'} — BARÈME SUR 20 (brouillon)`,
            levels: blankSur20Levels(),
            active: false,
            archived: false,
            warnings: validateSur20Barme({ levels: blankSur20Levels(), gender }).warnings,
            createdAt: nowISO(),
            createdBy: 'system',
            system: 'sur20'
          })
        }
      }
    }
    for (const definition of (db.tests || []).filter(item => item.institutionId === institution.id)) {
      const meta = SUR20_TEST_META[definition.key]
      if (!meta) continue
      if (!definition.canonicalUnit) definition.canonicalUnit = sur20Unit(definition.key, 'male')
      if (!definition.unitByGender) definition.unitByGender = { ...meta.unitByGender }
    }
    // Legacy records without a training year are deliberately NOT reassigned.
    // They stay unchanged and are reported separately as unknown-year history.
  }
  return db
}

export function loadDB() {
  try {
    const raw = getStorage().getItem(DB_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !Array.isArray(parsed.institutions)) return null
    return normalizeDB(parsed)
  } catch {
    return null
  }
}

export function saveDB(db) {
  getStorage().setItem(DB_KEY, JSON.stringify(db))
  return db
}

export function clearDB() {
  getStorage().removeItem(DB_KEY)
  getStorage().removeItem(SESSION_KEY)
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------

const TESTS = [
  { key: TEST_KEYS.HOLD, ar: 'العمود القار', fr: 'Barre fixe (maintien)', en: 'Static hold', unit: 'reps60', seconds: 60 },
  { key: TEST_KEYS.FOREARM, ar: 'Pump / Pompes — تمرين الضغط', fr: 'Pump / Pompes', en: 'Pump / Push-ups', unit: 'reps60', seconds: 60 },
  { key: TEST_KEYS.ABS, ar: 'تقوية عضلات البطن', fr: 'Renforcement abdominal', en: 'Abdominal strength', unit: 'reps60', seconds: 60 },
  { key: TEST_KEYS.NAVETTE, ar: 'Navette 20m — عدو 20 متر', fr: 'Navette 20 m', en: 'Navette 20 m', unit: 'paliers', seconds: null }
]

async function makeUser({ id, email, name, role, institutionId, institutionAccess = [], legacyRole = null }) {
  const salt = uid('salt')
  const user = {
    id,
    email,
    name,
    role: normalizeRole(role),
    institutionId,
    institutionAccess,
    membershipStatus: 'active',
    salt,
    passwordHash: await hashPassword(DEMO_PASSWORD, salt),
    createdAt: nowISO()
  }
  if (legacyRole) {
    user.legacyRole = legacyRole
    user.roleNormalizedFrom = legacyRole
    user.roleNormalizedAt = nowISO()
  }
  return user
}

export async function buildSeed() {
  const today = todayISO()
  const day = offset => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return todayISO(d)
  }

  const users = [
    await makeUser({ id: 'daf76198-448d-43c9-924a-6445178d429a', email: 'ayoubmalleh772@gmail.com', name: 'صاحب المنصة', role: 'platform_owner', institutionId: null, institutionAccess: [] }),
    await makeUser({ id: 'u-director', email: 'director@demo.tn', name: 'مدير المؤسسة', role: 'director', institutionId: 'inst-main' }),
    await makeUser({ id: 'u-manager', email: 'manager@demo.tn', name: 'مدير المؤسسة (دور قديم)', role: 'director', legacyRole: 'manager', institutionId: 'inst-main' }),
    await makeUser({ id: 'u-admin', email: 'admin@demo.tn', name: 'إدارة المؤسسة', role: 'admin', institutionId: 'inst-main' }),
    await makeUser({ id: 'u-coach', email: 'coach@demo.tn', name: 'المدرب سمير', role: 'coach', institutionId: 'inst-main' }),
    await makeUser({ id: 'u-manager2', email: 'manager2@demo.tn', name: 'مدير مؤسسة النخبة', role: 'director', legacyRole: 'manager', institutionId: 'inst-second' }),
    await makeUser({ id: 'u-coach2', email: 'coach2@demo.tn', name: 'مدربة النخبة', role: 'coach', institutionId: 'inst-second' })
  ]

  const institutions = [
    { id: 'inst-main', nameAr: 'المؤسسة الرياضية النموذجية', nameFr: 'Institution Sportive Modèle', nameEn: 'Model Sport Institution', code: 'MAIN', createdAt: nowISO() },
    { id: 'inst-second', nameAr: 'مؤسسة النخبة', nameFr: 'Institution Élite', nameEn: 'Elite Institution', code: 'ELITE', createdAt: nowISO() }
  ]
  // Local demo owner sees the whole platform directory, exactly like the
  // server-side Platform Owner visibility introduced by migration 0018.
  // `institutionAccess` stays explicit; browsing must not become a write grant.
  users[0].knownInstitutionIds = institutions.map(item => item.id)

  // Demo history is explicitly stamped with its training year. This is not a
  // migration of unknown legacy data: real legacy records stay unassigned.
  const seedYears = [
    {
      id: 'year-main-demo', institutionId: 'inst-main',
      label: `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`,
      startDate: `${new Date().getFullYear()}-09-01`,
      endDate: `${new Date().getFullYear() + 1}-08-31`,
      status: 'active', archived: false, createdAt: nowISO(), createdBy: 'system'
    },
    {
      id: 'year-second-demo', institutionId: 'inst-second',
      label: `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`,
      startDate: `${new Date().getFullYear()}-09-01`,
      endDate: `${new Date().getFullYear() + 1}-08-31`,
      status: 'active', archived: false, createdAt: nowISO(), createdBy: 'system'
    }
  ]
  const seedYearFor = institutionId => seedYears.find(year => year.institutionId === institutionId)?.id || null

  const sections = [
    { id: 'sec-1', institutionId: 'inst-main', nameAr: 'القسم الأول', nameFr: 'Section 1', nameEn: 'Section 1', createdAt: nowISO() },
    { id: 'sec-2', institutionId: 'inst-main', nameAr: 'القسم الثاني', nameFr: 'Section 2', nameEn: 'Section 2', createdAt: nowISO() },
    { id: 'sec-a', institutionId: 'inst-second', nameAr: 'قسم أ', nameFr: 'Section A', nameEn: 'Section A', createdAt: nowISO() }
  ]

  const mkStudent = (id, institutionId, sectionId, code, firstAr, lastAr, firstFr, lastFr, gender, birthDate) => ({
    id,
    institutionId,
    trainingYearId: seedYearFor(institutionId),
    sectionId,
    code,
    firstNameAr: firstAr,
    lastNameAr: lastAr,
    firstNameFr: firstFr,
    lastNameFr: lastFr,
    gender,
    birthDate,
    status: 'active',
    createdAt: nowISO()
  })

  const students = [
    mkStudent('st-1', 'inst-main', 'sec-1', 'S001', 'يوسف', 'بن علي', 'Youssef', 'Ben Ali', 'male', '2010-03-14'),
    mkStudent('st-2', 'inst-main', 'sec-1', 'S002', 'أمين', 'التربسي', 'Amine', 'Trabelsi', 'male', '2010-07-02'),
    mkStudent('st-3', 'inst-main', 'sec-2', 'S003', 'عمر', 'الجزيري', 'Omar', 'Jaziri', 'male', '2009-11-21'),
    mkStudent('st-4', 'inst-main', 'sec-1', 'S004', 'سلمى', 'منصور', 'Salma', 'Mansour', 'female', '2010-01-09'),
    mkStudent('st-5', 'inst-main', 'sec-2', 'S005', 'نور', 'الحداد', 'Nour', 'Haddad', 'female', '2010-05-30'),
    mkStudent('st-6', 'inst-main', 'sec-2', 'S006', 'إنس', 'الغربي', 'Ines', 'Gharbi', 'female', '2009-09-17'),
    mkStudent('st-7', 'inst-second', 'sec-a', 'E001', 'كريم', 'السعيدي', 'Karim', 'Saidi', 'male', '2010-02-11'),
    mkStudent('st-8', 'inst-second', 'sec-a', 'E002', 'رانيا', 'العياري', 'Rania', 'Ayari', 'female', '2010-06-25')
  ]

  const tests = []
  for (const inst of institutions) {
    for (const t of TESTS) {
      tests.push({
        id: `test-${t.key}-${inst.id}`,
        institutionId: inst.id,
        key: t.key,
        nameAr: t.ar,
        nameFr: t.fr,
        nameEn: t.en,
        unit: t.unit,
        canonicalUnit: sur20Unit(t.key, 'male'),
        unitByGender: { ...SUR20_TEST_META[t.key].unitByGender },
        seconds: t.seconds,
        enabled: true,
        createdAt: nowISO()
      })
    }
  }

  const hooper = []
  const hooperSeed = [
    ['st-1', day(-4), 2, 2, 1, 2],
    ['st-1', day(-3), 2, 3, 1, 2],
    ['st-1', day(-2), 1, 2, 1, 1],
    ['st-1', day(-1), 2, 2, 2, 2],
    ['st-4', day(-3), 3, 3, 2, 3],
    ['st-4', day(-2), 2, 3, 2, 2],
    ['st-4', day(-1), 2, 2, 1, 2],
    ['st-5', day(-1), 5, 5, 4, 5]
  ]
  for (const [studentId, date, sleep, fatigue, pain, stress] of hooperSeed) {
    const h = hooperTotal({ sleep, fatigue, pain, stress })
    const student = students.find(s => s.id === studentId)
    hooper.push({
      id: uid('hooper'),
      institutionId: student.institutionId,
      trainingYearId: seedYearFor(student.institutionId),
      studentId,
      date,
      sleep,
      fatigue,
      pain,
      stress,
      total: h.total,
      classification: h.classification,
      recordedBy: 'u-coach',
      recordedAt: nowISO()
    })
  }

  const measurements = []
  const measurementSeed = [
    ['st-1', day(-90), 48.5, 158],
    ['st-1', day(-45), 50.2, 160],
    ['st-1', day(-2), 51.4, 161.5],
    ['st-4', day(-60), 44.1, 155],
    ['st-4', day(-5), 45.0, 156]
  ]
  for (const [studentId, date, weightKg, heightCm] of measurementSeed) {
    const student = students.find(s => s.id === studentId)
    measurements.push({
      id: uid('meas'),
      institutionId: student.institutionId,
      trainingYearId: seedYearFor(student.institutionId),
      studentId,
      date,
      weightKg,
      heightCm,
      bmi: computeBmi(weightKg, heightCm),
      recordedBy: 'u-coach',
      recordedAt: nowISO()
    })
  }

  const sessions = [
    {
      id: uid('session'),
      institutionId: 'inst-main',
      trainingYearId: seedYearFor('inst-main'),
      sectionId: 'sec-1',
      coachId: 'u-coach',
      coachName: 'المدرب سمير',
      date: today,
      start: '09:00',
      end: '10:00',
      durationMin: 60,
      createdAt: nowISO()
    },
    {
      id: uid('session'),
      institutionId: 'inst-main',
      trainingYearId: seedYearFor('inst-main'),
      sectionId: 'sec-2',
      coachId: 'u-coach',
      coachName: 'المدرب سمير',
      date: today,
      start: '11:00',
      end: '12:00',
      durationMin: 60,
      createdAt: nowISO()
    }
  ]

  const attendance = [
    { id: uid('att'), institutionId: 'inst-main', trainingYearId: seedYearFor('inst-main'), studentId: 'st-1', date: today, status: 'present', absenceReason: null, minutesLate: 0, sectionId: 'sec-1', recordedBy: 'u-coach', coachName: 'المدرب سمير', createdAt: nowISO() },
    { id: uid('att'), institutionId: 'inst-main', trainingYearId: seedYearFor('inst-main'), studentId: 'st-2', date: today, status: 'present', absenceReason: null, minutesLate: 0, sectionId: 'sec-1', recordedBy: 'u-coach', coachName: 'المدرب سمير', createdAt: nowISO() },
    { id: uid('att'), institutionId: 'inst-main', trainingYearId: seedYearFor('inst-main'), studentId: 'st-3', date: today, status: 'absent', absenceReason: 'permission', minutesLate: 0, sectionId: 'sec-2', recordedBy: 'u-coach', coachName: 'المدرب سمير', createdAt: nowISO() },
    { id: uid('att'), institutionId: 'inst-main', trainingYearId: seedYearFor('inst-main'), studentId: 'st-4', date: today, status: 'present', absenceReason: null, minutesLate: 0, sectionId: 'sec-1', recordedBy: 'u-coach', coachName: 'المدرب سمير', createdAt: nowISO() },
    { id: uid('att'), institutionId: 'inst-main', trainingYearId: seedYearFor('inst-main'), studentId: 'st-5', date: today, status: 'late', absenceReason: null, minutesLate: 10, sectionId: 'sec-2', recordedBy: 'u-coach', coachName: 'المدرب سمير', createdAt: nowISO() },
    { id: uid('att'), institutionId: 'inst-main', trainingYearId: seedYearFor('inst-main'), studentId: 'st-6', date: today, status: 'absent', absenceReason: 'permission', minutesLate: 0, sectionId: 'sec-2', recordedBy: 'u-coach', coachName: 'المدرب سمير', createdAt: nowISO() }
  ]

  const conversations = [
    {
      id: 'conv-main-1',
      institutionId: 'inst-main',
      title: 'تنسيق حصص الأسبوع',
      participantIds: ['u-manager', 'u-coach'],
      createdBy: 'u-manager',
      createdAt: nowISO()
    },
    {
      id: 'conv-second-1',
      institutionId: 'inst-second',
      title: 'برنامج مؤسسة النخبة',
      participantIds: ['u-manager2', 'u-coach2'],
      createdBy: 'u-manager2',
      createdAt: nowISO()
    }
  ]

  const messages = [
    {
      id: uid('msg'),
      conversationId: 'conv-main-1',
      institutionId: 'inst-main',
      senderId: 'u-manager',
      senderName: 'مدير المؤسسة',
      body: 'مرحباً، يرجى تأكيد جاهزية القاعة لحصة الغد.',
      createdAt: nowISO(),
      readBy: ['u-manager']
    },
    {
      id: uid('msg'),
      conversationId: 'conv-main-1',
      institutionId: 'inst-main',
      senderId: 'u-coach',
      senderName: 'المدرب سمير',
      body: 'تم التأكيد، القاعة جاهزة.',
      createdAt: nowISO(),
      readBy: ['u-coach']
    },
    {
      id: uid('msg'),
      conversationId: 'conv-second-1',
      institutionId: 'inst-second',
      senderId: 'u-manager2',
      senderName: 'مدير مؤسسة النخبة',
      body: 'البرنامج الجديد متاح للمراجعة.',
      createdAt: nowISO(),
      readBy: ['u-manager2']
    }
  ]

  const audit = [
    {
      id: uid('audit'),
      institutionId: 'inst-main',
      actorId: 'system',
      actorName: 'النظام',
      action: 'seed',
      entity: 'database',
      entityId: null,
      oldValue: null,
      newValue: { users: users.length, students: students.length },
      at: nowISO()
    }
  ]

  const db = {
    version: 2,
    createdAt: nowISO(),
    institutions,
    users,
    sections,
    students,
    tests,
    barmes: [],
    sur20Barmes: [],
    trainingYears: seedYears,
    testCancellations: [],
    results: [],
    hooper,
    measurements,
    attendance,
    sessions,
    conversations,
    messages,
    programs: [],
    notes: [],
    invitations: [],
    coachNotebook: [],
    resultStatusHistory: [],
    programHistoryArchives: [],
    yearHistoryArchives: [],
    ambiguousBarmeCleanupLog: [],
    audit,
    rehabHandled: []
  }
  return normalizeDB(db)
}

let seedPromise = null

export async function ensureSeeded() {
  const existing = loadDB()
  if (existing) {
    const normalized = normalizeDB(existing)
    saveDB(normalized)
    return normalized
  }
  if (!seedPromise) {
    seedPromise = buildSeed()
      .then(seed => {
        saveDB(seed)
        return seed
      })
      .finally(() => {
        seedPromise = null
      })
  }
  return seedPromise
}

export async function resetDemoData() {
  clearDB()
  return ensureSeeded()
}

// ---------------------------------------------------------------------------
// Auth & permissions
// ---------------------------------------------------------------------------

export async function authenticate(db, email, password) {
  const normalized = String(email || '').trim().toLowerCase()
  const user = (db.users || []).find(u => String(u.email).toLowerCase() === normalized)
  if (!user) return null
  const hash = await hashPassword(password, user.salt)
  return hash === user.passwordHash ? user : null
}

export function createSession(userId) {
  return JSON.stringify({ id: userId, expiresAt: Date.now() + SESSION_TTL_MS })
}

export function readSession(raw, users = []) {
  if (!raw) return null
  try {
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      // Backward compatibility with the earlier plain user-id session.
      parsed = { id: raw }
    }
    const id = typeof parsed === 'string' ? parsed : parsed.id
    if (!id) return null
    if (parsed.expiresAt && Date.now() > Number(parsed.expiresAt)) return null
    return users.find(user => user.id === id) || null
  } catch {
    return null
  }
}

// `can`, `PERMISSIONS`, `canAccessInstitution` and `visibleInstitutionIds`
// are defined once in lib/permissions.js and re-exported above.

export function institutionIdFor(user, override) {
  if (!user || !isMembershipActive(user)) return null
  if (isPlatformOwner(user)) {
    const target = override || null
    return canAccessInstitution(user, target, override) ? target : null
  }
  return isInstitutionRole(user) ? user.institutionId : null
}

export function assertInstitutionAccess(user, requestedId, override = null) {
  const target = mutationInstitutionId(user, requestedId, override)
  if (!target || !canAccessInstitution(user, target, override)) return null
  return target
}

// ---------------------------------------------------------------------------
// Invitations and membership approval
//
// Invitation tokens are shown once and stored only as SHA-256 hashes. Token
// possession stands in for email-link verification in this local model; actual
// email delivery remains a remote infrastructure responsibility.
// ---------------------------------------------------------------------------

function cleanEmail(value) {
  return String(value || '').trim().toLowerCase()
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

function newInvitationToken() {
  try {
    const bytes = new Uint8Array(32)
    globalThis.crypto.getRandomValues(bytes)
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    return `${uid('invite')}${uid('token')}`.replace(/[^a-zA-Z0-9]/g, '')
  }
}

function invitationView(invitation) {
  if (!invitation) return null
  const { tokenHash, ...safe } = invitation
  return safe
}

function invitationPermissionError(actor, role, institutionId) {
  if (!isMembershipActive(actor)) return 'forbidden'
  if (!canInviteRole(actor, role, institutionId)) return 'forbidden'
  if (!validEmail(actor.email)) return 'forbidden'
  return null
}

function isExpired(invitation) {
  return Boolean(invitation?.expiresAt && Date.now() > new Date(invitation.expiresAt).getTime())
}

/**
 * Create an email-only invitation. Active membership is never granted here.
 * Returns the raw token once so the owner can supply it in an email link.
 */
export async function createInvitation(db, actor, data = {}) {
  const role = normalizeRole(data.role)
  const email = cleanEmail(data.email)
  const requestedInstitution = data.institutionId || null
  const permissionError = invitationPermissionError(actor, role, requestedInstitution)
  if (permissionError) return { ok: false, error: permissionError }
  if (!validEmail(email)) return { ok: false, error: 'email' }
  if (!data.name || !String(data.name).trim()) return { ok: false, error: 'required' }

  let institutionId = requestedInstitution
  if (isPlatformOwner(actor)) {
    if (!institutionId || !(db.institutions || []).some(item => item.id === institutionId)) {
      return { ok: false, error: 'institution' }
    }
  } else {
    institutionId = actor.institutionId
    if (!institutionId) return { ok: false, error: 'institution' }
  }

  if ((db.users || []).some(user => cleanEmail(user.email) === email)) {
    return { ok: false, error: 'duplicate_account' }
  }
  const hasPendingInvitation = (db.invitations || []).some(item =>
    item.status === 'sent' && !isExpired(item) && cleanEmail(item.email) === email &&
    item.institutionId === institutionId && normalizeRole(item.role) === role
  )
  if (hasPendingInvitation) return { ok: false, error: 'duplicate_invitation' }

  const token = newInvitationToken()
  const invitation = {
    id: uid('invite'),
    tokenHash: await sha256Hex(token),
    email,
    name: String(data.name).trim(),
    role,
    institutionId,
    invitedBy: actor.id,
    invitedByName: actor.name,
    status: 'sent',
    createdAt: nowISO(),
    expiresAt: new Date(Date.now() + INVITATION_TTL_MS).toISOString(),
    acceptedAt: null,
    cancelledAt: null,
    lastSentAt: nowISO()
  }
  db.invitations.push(invitation)
  pushAudit(db, actor, {
    institutionId,
    action: 'invitation_create',
    entity: 'invitation',
    entityId: invitation.id,
    newValue: {
      targetMember: email, targetRole: role, institutionId,
      state: 'sent', expiresAt: invitation.expiresAt
    }
  })
  return {
    ok: true,
    invitation: invitationView(invitation),
    token,
    inviteUrl: `?invite=${token}#/login`
  }
}

/** Resend safely: only an unaccepted invitation may be renewed. */
export async function resendInvitation(db, actor, invitationId) {
  const invitation = (db.invitations || []).find(item => item.id === invitationId)
  if (!invitation) return { ok: false, error: 'notfound' }
  const permissionError = invitationPermissionError(actor, invitation.role, invitation.institutionId)
  if (permissionError) return { ok: false, error: permissionError }
  if (invitation.status === 'cancelled' || invitation.status === 'accepted') {
    return { ok: false, error: 'invalid_state' }
  }
  if ((db.users || []).some(user => cleanEmail(user.email) === cleanEmail(invitation.email))) {
    return { ok: false, error: 'duplicate_account' }
  }
  const token = newInvitationToken()
  const previousState = invitation.status
  invitation.tokenHash = await sha256Hex(token)
  invitation.status = 'sent'
  invitation.expiresAt = new Date(Date.now() + INVITATION_TTL_MS).toISOString()
  invitation.lastSentAt = nowISO()
  pushAudit(db, actor, {
    institutionId: invitation.institutionId,
    action: 'invitation_resend',
    entity: 'invitation',
    entityId: invitation.id,
    oldValue: { state: previousState },
    newValue: { state: 'sent', expiresAt: invitation.expiresAt }
  })
  return {
    ok: true,
    invitation: invitationView(invitation),
    token,
    inviteUrl: `?invite=${token}#/login`
  }
}

export function cancelInvitation(db, actor, invitationId) {
  const invitation = (db.invitations || []).find(item => item.id === invitationId)
  if (!invitation) return { ok: false, error: 'notfound' }
  const permissionError = invitationPermissionError(actor, invitation.role, invitation.institutionId)
  if (permissionError) return { ok: false, error: permissionError }
  if (invitation.status === 'cancelled' || invitation.status === 'accepted') {
    return { ok: false, error: 'invalid_state' }
  }
  const previousState = invitation.status
  invitation.status = 'cancelled'
  invitation.cancelledAt = nowISO()
  invitation.tokenHash = null
  pushAudit(db, actor, {
    institutionId: invitation.institutionId,
    action: 'invitation_cancel',
    entity: 'invitation',
    entityId: invitation.id,
    oldValue: { state: previousState },
    newValue: { state: 'cancelled' }
  })
  return { ok: true, invitation: invitationView(invitation) }
}

export async function invitationForToken(db, token) {
  if (!token) return null
  const hash = await sha256Hex(String(token))
  const invitation = (db.invitations || []).find(item => item.tokenHash && item.tokenHash === hash)
  if (!invitation) return null
  if (isExpired(invitation) && invitation.status === 'sent') invitation.status = 'expired'
  return invitationView(invitation)
}

/**
 * Accept the invitation and complete registration in one atomic operation.
 * Acceptance immediately activates the invited account and its institution membership.
 */
export async function acceptInvitation(db, token, data = {}) {
  if (!token) return { ok: false, error: 'token' }
  // The recipient must choose a password. Never fall back to a known default:
  // token possession alone must not create an account with a predictable secret.
  if (!data.password || String(data.password).length < 6) return { ok: false, error: 'password_weak' }
  const hash = await sha256Hex(String(token))
  const invitation = (db.invitations || []).find(item => item.tokenHash && item.tokenHash === hash)
  if (!invitation) return { ok: false, error: 'token' }
  if (isExpired(invitation)) {
    invitation.status = 'expired'
    return { ok: false, error: 'expired' }
  }
  if (invitation.status !== 'sent') return { ok: false, error: 'invalid_state' }
  const email = cleanEmail(invitation.email)
  if ((db.users || []).some(user => cleanEmail(user.email) === email)) {
    return { ok: false, error: 'duplicate_account' }
  }
  const salt = uid('salt')
  const user = {
    id: uid('user'),
    email,
    name: String(data.name || invitation.name).trim(),
    role: normalizeRole(invitation.role),
    institutionId: invitation.institutionId,
    institutionAccess: [],
    membershipStatus: 'active',
    invitationId: invitation.id,
    salt,
    passwordHash: await hashPassword(data.password, salt),
    createdAt: nowISO()
  }
  const previousState = invitation.status
  invitation.status = 'accepted'
  invitation.acceptedAt = nowISO()
  invitation.acceptedBy = user.id
  db.users.push(user)
  pushAudit(db, { id: user.id, name: user.name }, {
    institutionId: invitation.institutionId,
    action: 'invitation_accept',
    entity: 'invitation',
    entityId: invitation.id,
    oldValue: { state: previousState },
    newValue: { state: 'accepted', targetMember: email, targetRole: user.role }
  })
  pushAudit(db, { id: user.id, name: user.name }, {
    institutionId: invitation.institutionId,
    action: 'membership_activated',
    entity: 'user',
    entityId: user.id,
    newValue: { email, role: user.role, membershipStatus: 'active' }
  })
  return { ok: true, user, invitation: invitationView(invitation) }
}

function platformOwnerApprovalAllowed(actor) {
  return isMembershipActive(actor) && isPlatformOwner(actor) && can(actor, 'platform.users.write')
}

function findMembershipUser(db, membershipId) {
  const id = String(membershipId || '').trim()
  if (!id) return null
  // Strict contract: approval/rejection is keyed by membershipId.
  // Local-only records may not carry a separate membershipId; in that case the
  // record id is the membership identity (no cross-id fallback when membershipId exists).
  return (db.users || []).find(item => {
    if (item.membershipId) return String(item.membershipId) === id
    return String(item.id) === id
  }) || null
}

/** Only the Platform Owner may grant final institution membership. */
export function approveMembership(db, actor, membershipOrUserId) {
  if (!platformOwnerApprovalAllowed(actor)) return { ok: false, error: 'forbidden' }
  const user = findMembershipUser(db, membershipOrUserId)
  if (!user || user.membershipStatus !== 'pending') return { ok: false, error: 'invalid_state' }
  const oldValue = { membershipStatus: user.membershipStatus }
  user.membershipStatus = 'active'
  user.approvedBy = actor.id
  user.approvedAt = nowISO()
  pushAudit(db, actor, {
    institutionId: user.institutionId,
    action: 'membership_approve',
    entity: 'user',
    entityId: user.id,
    oldValue,
    newValue: { membershipStatus: 'active', role: normalizeRole(user.role) }
  })
  return { ok: true, user }
}

export function rejectMembership(db, actor, membershipOrUserId, reason = '') {
  if (!platformOwnerApprovalAllowed(actor)) return { ok: false, error: 'forbidden' }
  const user = findMembershipUser(db, membershipOrUserId)
  if (!user || user.membershipStatus !== 'pending') return { ok: false, error: 'invalid_state' }
  const oldValue = { membershipStatus: user.membershipStatus }
  user.membershipStatus = 'rejected'
  user.rejectedBy = actor.id
  user.rejectedAt = nowISO()
  user.rejectionReason = String(reason || '').trim() || null
  pushAudit(db, actor, {
    institutionId: user.institutionId,
    action: 'membership_reject',
    entity: 'user',
    entityId: user.id,
    oldValue,
    newValue: { membershipStatus: 'rejected', reason: user.rejectionReason }
  })
  return { ok: true, user }
}

export function invitationsForActor(db, actor) {
  if (!isMembershipActive(actor)) return []
  return (db.invitations || [])
    .filter(item => {
      if (isPlatformOwner(actor)) return true
      if (!['director', 'admin'].includes(normalizeRole(actor.role))) return false
      return item.institutionId === actor.institutionId
    })
    .map(invitationView)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

export function pendingMembersForActor(db, actor) {
  if (!platformOwnerApprovalAllowed(actor)) return []
  return (db.users || []).filter(user => user.membershipStatus === 'pending')
}

// ---------------------------------------------------------------------------
// Private coach notebook (never institutional or shared)
// ---------------------------------------------------------------------------

function ownsNotebook(actor) {
  return isMembershipActive(actor) && normalizeRole(actor.role) === 'coach' && can(actor, 'notebook.write')
}

export function notebookEntriesFor(db, actor) {
  if (!ownsNotebook(actor)) return []
  return (db.coachNotebook || [])
    .filter(entry => entry.ownerId === actor.id)
    .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
}

export function addNotebookEntry(db, actor, data = {}) {
  if (!ownsNotebook(actor)) return { ok: false, error: 'forbidden' }
  const text = String(data.text || '').trim()
  if (!text) return { ok: false, error: 'required' }
  if (data.studentId) {
    const student = (db.students || []).find(item => item.id === data.studentId)
    if (!student || student.institutionId !== actor.institutionId) return { ok: false, error: 'student' }
  }
  const entry = {
    id: uid('note'),
    ownerId: actor.id,
    institutionId: actor.institutionId,
    studentId: data.studentId || null,
    title: String(data.title || '').trim() || null,
    text,
    createdAt: nowISO(),
    updatedAt: nowISO()
  }
  db.coachNotebook.push(entry)
  return { ok: true, entry }
}

export function updateNotebookEntry(db, actor, entryId, data = {}) {
  if (!ownsNotebook(actor)) return { ok: false, error: 'forbidden' }
  const entry = (db.coachNotebook || []).find(item => item.id === entryId && item.ownerId === actor.id)
  if (!entry) return { ok: false, error: 'notfound' }
  const text = String(data.text ?? entry.text).trim()
  if (!text) return { ok: false, error: 'required' }
  entry.text = text
  entry.title = data.title === undefined ? entry.title : String(data.title || '').trim() || null
  entry.updatedAt = nowISO()
  return { ok: true, entry }
}

export function deleteNotebookEntry(db, actor, entryId) {
  if (!ownsNotebook(actor)) return { ok: false, error: 'forbidden' }
  const index = (db.coachNotebook || []).findIndex(item => item.id === entryId && item.ownerId === actor.id)
  if (index < 0) return { ok: false, error: 'notfound' }
  db.coachNotebook.splice(index, 1)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Test status history
// ---------------------------------------------------------------------------

export function statusHistoryFor(db, resultId) {
  return (db.resultStatusHistory || [])
    .filter(item => item.resultId === resultId)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

function recordStatusTransition(db, actor, result, previousStatus, newStatus, reason = '') {
  db.resultStatusHistory.push({
    id: uid('status'),
    institutionId: result.institutionId,
    resultId: result.id,
    studentId: result.studentId,
    testKey: result.testKey,
    previousStatus,
    newStatus,
    actorId: actor.id,
    actorName: actor.name,
    reason: String(reason || '').trim() || null,
    at: nowISO()
  })
}

export function setStudentTestStatus(db, actor, data = {}) {
  const status = data.status
  if (!RESULT_STATUSES.includes(status)) return { ok: false, error: 'status' }
  if (!can(actor, 'results.write')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor, data.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const student = studentById(db, data.studentId, actor)
  if (!student || student.institutionId !== institutionId) return { ok: false, error: 'notfound' }
  if (!ALL_TEST_KEYS.includes(data.testKey)) return { ok: false, error: 'required' }
  const resolvedYear = resolveTrainingYearId(db, institutionId, data.trainingYearId, { allowFallback: false })
  if (!resolvedYear.ok) return { ok: false, error: resolvedYear.error }
  if (cancelledTestsFor(db, institutionId, resolvedYear.yearId).includes(data.testKey)) {
    return { ok: false, error: 'test_cancelled' }
  }
  const date = data.date || todayISO()
  const existing = (db.results || []).find(item =>
    item.studentId === student.id && item.testKey === data.testKey && item.date === date
  )
  if (existing) return setResultStatus(db, actor, existing.id, status, data.reason)

  const barme = activeSur20BarmeFor(db, institutionId, student.gender)
  const result = {
    id: uid('res'),
    institutionId,
    studentId: student.id,
    testKey: data.testKey,
    trainingYearId: resolvedYear.yearId,
    raw: null,
    score: null,
    mark: null,
    unit: sur20Unit(data.testKey, student.gender),
    comparison: sur20Direction(data.testKey, student.gender),
    warning: null,
    barmeSystem: 'sur20',
    barmeId: barme?.id || null,
    barmeVersion: barme?.version ?? null,
    barmeGender: barme?.gender || student.gender,
    date,
    status,
    excluded: status === 'exempt',
    navette: null,
    recordedBy: actor.id,
    recordedByName: actor.name,
    recordedAt: nowISO(),
    source: 'status_entry'
  }
  db.results.push(result)
  recordStatusTransition(db, actor, result, null, status, data.reason)
  pushAudit(db, actor, {
    institutionId,
    action: 'result_status_change',
    entity: 'test_result',
    entityId: result.id,
    oldValue: { status: null },
    newValue: { status, reason: String(data.reason || '').trim() || null }
  })
  return { ok: true, result }
}

export function setResultStatus(db, actor, resultId, status, reason = '') {
  if (!RESULT_STATUSES.includes(status)) return { ok: false, error: 'status' }
  if (!can(actor, 'results.write')) return { ok: false, error: 'forbidden' }
  const result = (db.results || []).find(item => item.id === resultId)
  if (!result) return { ok: false, error: 'notfound' }
  const institutionId = assertInstitutionAccess(actor, result.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const previousStatus = result.status || (result.excluded ? 'exempt' : 'performed')
  if (previousStatus === status && !reason) return { ok: true, result }
  result.status = status
  if (status === 'exempt') result.excluded = true
  if (status === 'performed') result.excluded = false
  result.statusUpdatedBy = actor.id
  result.statusUpdatedAt = nowISO()
  recordStatusTransition(db, actor, result, previousStatus, status, reason)
  pushAudit(db, actor, {
    institutionId,
    action: 'result_status_change',
    entity: 'test_result',
    entityId: result.id,
    oldValue: { status: previousStatus },
    newValue: { status, reason: String(reason || '').trim() || null }
  })
  return { ok: true, result }
}

// ---------------------------------------------------------------------------
// Audit (append-only)
// ---------------------------------------------------------------------------

export function pushAudit(db, actor, { institutionId, action, entity, entityId = null, oldValue = null, newValue = null }) {
  db.audit.push({
    id: uid('audit'),
    institutionId,
    actorId: actor ? actor.id : 'system',
    actorName: actor ? actor.name : 'System',
    action,
    entity,
    entityId,
    oldValue,
    newValue,
    at: nowISO()
  })
}

export function auditFor(db, institutionId) {
  return (db.audit || [])
    .filter(a => a.institutionId === institutionId)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

// The Platform Owner may read platform audit events, but must never receive private
// institutional records, private coach information or conversation content.
// Even with an explicit institution override, only non-private configuration
// metadata is exposed, and arbitrary audit payloads are reduced to safe
// scalar counters/flags.
const PLATFORM_AUDIT_ENTITIES = new Set(['database', 'institution'])
const INSTITUTIONAL_METADATA_AUDIT_ENTITIES = new Set([
  'training_year', 'sur20_barme', 'barme', 'section', 'test_definition',
  'training_program'
])
const PRIVATE_AUDIT_ENTITIES = new Set([
  'student', 'student_note', 'test_result', 'attendance', 'hooper',
  'measurement', 'conversation', 'message', 'session', 'user',
  'invitation', 'membership', 'coach_notebook'
])
const SAFE_AUDIT_SCALARS = [
  'users', 'students', 'institutions', 'version', 'rows', 'warnings',
  'active', 'archived', 'status', 'count'
]

function redactAuditValue(value) {
  if (!value || typeof value !== 'object') return null
  const safe = {}
  for (const key of SAFE_AUDIT_SCALARS) {
    const item = value[key]
    if (item === null || item === undefined) continue
    if (['string', 'number', 'boolean'].includes(typeof item)) safe[key] = item
  }
  return Object.keys(safe).length ? safe : null
}

export function platformAuditFor(db, institutionId = null) {
  return (db.audit || [])
    .filter(entry => {
      if (PRIVATE_AUDIT_ENTITIES.has(entry.entity)) return false
      if (!institutionId) {
        return PLATFORM_AUDIT_ENTITIES.has(entry.entity) || !entry.institutionId
      }
      return entry.institutionId === institutionId && (
        PLATFORM_AUDIT_ENTITIES.has(entry.entity) ||
        INSTITUTIONAL_METADATA_AUDIT_ENTITIES.has(entry.entity)
      )
    })
    .map(entry => ({
      ...entry,
      actorName: entry.actorId === 'system' ? entry.actorName : null,
      oldValue: redactAuditValue(entry.oldValue),
      newValue: redactAuditValue(entry.newValue)
    }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

export function listStudents(db, institutionId, { includeArchived = false, sectionId = null, status = null } = {}) {
  return (db.students || []).filter(s => {
    if (s.institutionId !== institutionId) return false
    if (sectionId && s.sectionId !== sectionId) return false
    if (status && status !== 'all') return s.status === status
    return includeArchived || s.status !== 'archived'
  })
}

export function studentById(db, id, actor = null, override = null) {
  const student = (db.students || []).find(s => s.id === id) || null
  if (!student) return null
  // When an actor is supplied, by-id lookups are institution-scoped. This
  // closes the direct-route IDOR where #/student/<other-institution-id> could
  // reveal another institution's records. An explicit Platform Owner override is
  // honoured only when it is present in `user.institutionAccess`.
  if (actor && !canAccessInstitution(actor, student.institutionId, override)) return null
  return student
}

export function sectionById(db, id) {
  return (db.sections || []).find(s => s.id === id) || null
}

export function studentName(student, lang = 'ar') {
  if (!student) return '—'
  const first = lang === 'ar' ? student.firstNameAr : student.firstNameFr
  const last = lang === 'ar' ? student.lastNameAr : student.lastNameFr
  return `${first || ''} ${last || ''}`.trim() || student.code || '—'
}

export function sectionName(section, lang = 'ar') {
  if (!section) return '—'
  return lang === 'ar' ? section.nameAr : lang === 'fr' ? section.nameFr : section.nameEn
}

export function institutionName(institution, lang = 'ar') {
  if (!institution) return '—'
  return lang === 'ar' ? institution.nameAr : lang === 'fr' ? institution.nameFr : institution.nameEn
}

export function testDefinition(db, institutionId, key) {
  return (db.tests || []).find(t => t.institutionId === institutionId && t.key === key) || null
}

export function activeTestsFor(db, institutionId) {
  return ALL_TEST_KEYS.filter(key => {
    const definition = testDefinition(db, institutionId, key)
    return !definition || definition.enabled !== false
  })
}

export function cancelledTestsFor(db, institutionId, trainingYearId = null) {
  return (db.testCancellations || [])
    .filter(entry => entry.institutionId === institutionId && matchesTrainingYear(entry, trainingYearId))
    .map(entry => entry.testKey)
}

/** Strength tests still eligible for a denominator: active and not cancelled. */
export function activeStrengthTestsFor(db, institutionId, trainingYearId = null) {
  const active = new Set(activeTestsFor(db, institutionId))
  const cancelled = new Set(cancelledTestsFor(db, institutionId, trainingYearId))
  return STRENGTH_KEYS.filter(key => active.has(key) && !cancelled.has(key))
}

/** True when a record belongs to the selected year, or when no year is selected. */
function matchesTrainingYear(record, trainingYearId, unknownYear = 'exclude') {
  if (!trainingYearId) return true
  if (record && record.trainingYearId === trainingYearId) return true
  return Boolean(record && !record.trainingYearId && unknownYear === 'include')
}

function resolveTrainingYearId(db, institutionId, suppliedId, { allowFallback = true } = {}) {
  if (suppliedId) {
    const year = (db.trainingYears || []).find(item =>
      item.id === suppliedId && item.institutionId === institutionId && !item.archived
    )
    return year ? { ok: true, yearId: year.id } : { ok: false, error: 'training_year' }
  }
  if (allowFallback) return { ok: true, yearId: activeTrainingYear(db, institutionId)?.id || null }
  const active = activeTrainingYear(db, institutionId)
  return active
    ? { ok: true, yearId: active.id }
    : { ok: false, error: 'no_training_year' }
}

export function institutionById(db, id) {
  return (db.institutions || []).find(item => item.id === id) || null
}

export function listSections(db, institutionId) {
  return (db.sections || []).filter(section => section.institutionId === institutionId)
}

export function resultsForStudent(db, studentId, options = {}) {
  const unknownYear = options.unknownYear || 'exclude'
  return (db.results || [])
    .filter(r => r.studentId === studentId)
    .filter(r => matchesTrainingYear(r, options.trainingYearId, unknownYear))
    .sort((a, b) => `${b.date}|${b.recordedAt}`.localeCompare(`${a.date}|${a.recordedAt}`))
}

export function studentSummary(db, student, options = {}) {
  const unknownYear = options.unknownYear || 'exclude'
  const selectedYearId = options.trainingYearId || null
  const results = resultsForStudent(db, student.id, { ...options, unknownYear })
  const perf = performanceFromResults(results, {
    cancelledTests: options.cancelledTests || cancelledTestsFor(db, student.institutionId, selectedYearId),
    activeTests: options.activeTests || activeTestsFor(db, student.institutionId),
    trainingYearId: selectedYearId,
    unknownYear
  })
  const rawResults = (db.results || []).filter(r => r.studentId === student.id && r.institutionId === student.institutionId)
  const rawHooper = (db.hooper || []).filter(h => h.studentId === student.id && h.institutionId === student.institutionId)
  const rawMeasurements = (db.measurements || []).filter(m => m.studentId === student.id && m.institutionId === student.institutionId)
  const rawAttendance = (db.attendance || []).filter(a => a.studentId === student.id && a.institutionId === student.institutionId)
  const rawNotes = (db.notes || []).filter(n => n.studentId === student.id && n.institutionId === student.institutionId)
  const legacyUnknownYearCount = [rawResults, rawHooper, rawMeasurements, rawAttendance, rawNotes]
    .reduce((total, list) => total + list.filter(record => !record.trainingYearId).length, 0)

  const hooper = rawHooper
    .filter(h => matchesTrainingYear(h, selectedYearId, unknownYear))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
  const measurements = rawMeasurements
    .filter(m => matchesTrainingYear(m, selectedYearId, unknownYear))
    // Newest first: all consumers (student list, detail, measurements page and
    // reports) treat index 0 as the latest measurement. Charts re-sort their
    // own points chronologically.
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
  const attendance = rawAttendance
    .filter(a => matchesTrainingYear(a, selectedYearId, unknownYear))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
  const notes = rawNotes
    .filter(n => matchesTrainingYear(n, selectedYearId, unknownYear))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
  const rehab = rehabilitationState(attendance)
  const handled = (db.rehabHandled || []).some(
    h => h.studentId === student.id && h.triggeredAt === rehab.triggeredAt
  )
  const present = attendance.filter(a => a.status === 'present' || a.status === 'late').length
  const absent = attendance.filter(a => a.status === 'absent').length

  return {
    results,
    performance: perf,
    hooper,
    measurements,
    attendance,
    notes,
    rehab: { ...rehab, handled },
    legacyUnknownYearCount,
    attendanceRate: attendance.length ? Math.round((present / attendance.length) * 100) : null,
    counts: { present, absent, total: attendance.length }
  }
}

export function groupSummaries(db, students, options = {}) {
  return students.map(student => ({
    student,
    summary: studentSummary(db, student, options)
  }))
}

// ---------------------------------------------------------------------------
// Students & notes
// ---------------------------------------------------------------------------

function normalizeCode(code) {
  return String(code || '').trim()
}

export function addStudent(db, actor, data) {
  if (!can(actor, 'students.write')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor, data.institutionId || actor.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const code = normalizeCode(data.code)
  if (!code || !data.firstNameAr || !data.lastNameAr || !data.firstNameFr || !data.lastNameFr) {
    return { ok: false, error: 'required' }
  }
  if (!['male', 'female'].includes(data.gender)) return { ok: false, error: 'required' }
  const section = sectionById(db, data.sectionId)
  if (!section || section.institutionId !== institutionId) return { ok: false, error: 'section' }
  const duplicate = db.students.some(
    s => s.institutionId === institutionId && s.status !== 'archived' && s.code.toLowerCase() === code.toLowerCase()
  )
  if (duplicate) return { ok: false, error: 'duplicate' }

  const student = {
    id: uid('st'),
    institutionId,
    sectionId: data.sectionId,
    code,
    firstNameAr: String(data.firstNameAr).trim(),
    lastNameAr: String(data.lastNameAr).trim(),
    firstNameFr: String(data.firstNameFr).trim(),
    lastNameFr: String(data.lastNameFr).trim(),
    gender: data.gender,
    birthDate: data.birthDate || null,
    trainingYearId: db.trainingYears.find(y => y.institutionId === institutionId && y.status === 'active' && !y.archived)?.id || null,
    status: 'active',
    createdAt: nowISO()
  }
  db.students.push(student)
  pushAudit(db, actor, { institutionId, action: 'create', entity: 'student', entityId: student.id, newValue: student })
  return { ok: true, student }
}

function validIsoBirthDate(value) {
  if (!value) return true
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/**
 * Import a batch of already-previewed students. Every row is re-validated
 * against the current database; duplicates are reported and skipped, never
 * overwritten. Only valid rows are inserted, and each insertion is audited.
 */
export function importStudents(db, actor, data = {}) {
  if (!can(actor, 'students.write')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor, data.institutionId || actor.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const rows = Array.isArray(data.rows) ? data.rows : []
  if (rows.length === 0) return { ok: false, error: 'empty' }
  const activeYearId = db.trainingYears.find(
    year => year.institutionId === institutionId && year.status === 'active' && !year.archived
  )?.id || null
  const existingCodes = new Set(
    db.students
      .filter(student => student.institutionId === institutionId && student.status !== 'archived')
      .map(student => String(student.code || '').toLowerCase())
  )
  const results = []
  const importedIds = []
  let imported = 0
  let rejected = 0
  let duplicates = 0

  rows.forEach((row, index) => {
    const code = normalizeCode(row.code)
    const firstNameAr = String(row.firstNameAr || '').trim()
    const lastNameAr = String(row.lastNameAr || '').trim()
    const firstNameFr = String(row.firstNameFr || '').trim()
    const lastNameFr = String(row.lastNameFr || '').trim()
    const section = sectionById(db, row.sectionId)
    const errors = []
    if (!code) errors.push('required_code')
    if (!firstNameAr) errors.push('required_first_name_ar')
    if (!lastNameAr) errors.push('required_last_name_ar')
    if (!firstNameFr) errors.push('required_first_name_fr')
    if (!lastNameFr) errors.push('required_last_name_fr')
    if (!['male', 'female'].includes(row.gender)) errors.push('invalid_gender')
    if (!section || section.institutionId !== institutionId) errors.push('unknown_section')
    if (!validIsoBirthDate(row.birthDate)) errors.push('invalid_birth_date')

    if (code && existingCodes.has(code.toLowerCase())) {
      duplicates += 1
      results.push({ index, code, status: 'duplicate', error: 'duplicate_existing' })
      return
    }
    if (errors.length > 0) {
      rejected += 1
      results.push({ index, code, status: 'rejected', errors })
      return
    }

    const student = {
      id: uid('st'),
      institutionId,
      sectionId: section.id,
      code,
      firstNameAr,
      lastNameAr,
      firstNameFr,
      lastNameFr,
      gender: row.gender,
      birthDate: row.birthDate || null,
      trainingYearId: activeYearId,
      status: 'active',
      createdAt: nowISO(),
      source: 'xlsx_import'
    }
    db.students.push(student)
    existingCodes.add(code.toLowerCase())
    imported += 1
    importedIds.push(student.id)
    pushAudit(db, actor, {
      institutionId,
      action: 'import',
      entity: 'student',
      entityId: student.id,
      newValue: student
    })
    results.push({ index, code, status: 'imported', studentId: student.id })
  })

  pushAudit(db, actor, {
    institutionId,
    action: 'import_students',
    entity: 'student',
    oldValue: { attempted: rows.length },
    newValue: { imported, rejected, duplicates, importedIds }
  })
  return { ok: true, imported, rejected, duplicates, results }
}

export function updateStudent(db, actor, studentId, data) {
  if (!can(actor, 'students.write')) return { ok: false, error: 'forbidden' }
  const student = studentById(db, studentId)
  if (!student || student.institutionId !== actor.institutionId) return { ok: false, error: 'notfound' }
  const code = data.code !== undefined ? normalizeCode(data.code) : student.code
  if (!code) return { ok: false, error: 'required' }
  const duplicate = db.students.some(
    s => s.id !== student.id && s.institutionId === student.institutionId &&
      s.status !== 'archived' && s.code.toLowerCase() === code.toLowerCase()
  )
  if (duplicate) return { ok: false, error: 'duplicate' }
  const section = data.sectionId ? sectionById(db, data.sectionId) : sectionById(db, student.sectionId)
  if (!section || section.institutionId !== student.institutionId) return { ok: false, error: 'section' }

  const oldValue = { ...student }
  Object.assign(student, {
    code,
    sectionId: section.id,
    firstNameAr: data.firstNameAr !== undefined ? String(data.firstNameAr).trim() : student.firstNameAr,
    lastNameAr: data.lastNameAr !== undefined ? String(data.lastNameAr).trim() : student.lastNameAr,
    firstNameFr: data.firstNameFr !== undefined ? String(data.firstNameFr).trim() : student.firstNameFr,
    lastNameFr: data.lastNameFr !== undefined ? String(data.lastNameFr).trim() : student.lastNameFr,
    gender: data.gender || student.gender,
    birthDate: data.birthDate !== undefined ? data.birthDate : student.birthDate
  })
  pushAudit(db, actor, { institutionId: student.institutionId, action: 'update', entity: 'student', entityId: student.id, oldValue, newValue: { ...student } })
  return { ok: true, student }
}

export function archiveStudent(db, actor, studentId) {
  // The Platform Owner is read-only over institutional data. Archiving remains
  // a Director/Admin operation guarded by students.delete.
  if (!can(actor, 'students.delete')) return { ok: false, error: 'forbidden' }
  const student = studentById(db, studentId)
  if (!student || !canAccessInstitution(actor, student.institutionId)) return { ok: false, error: 'notfound' }
  const oldValue = { ...student }
  student.status = 'archived'
  pushAudit(db, actor, { institutionId: student.institutionId, action: 'archive', entity: 'student', entityId: student.id, oldValue, newValue: { status: 'archived' } })
  return { ok: true }
}

export function restoreStudent(db, actor, studentId) {
  if (!can(actor, 'students.delete')) return { ok: false, error: 'forbidden' }
  const student = studentById(db, studentId)
  if (!student || !canAccessInstitution(actor, student.institutionId)) return { ok: false, error: 'notfound' }
  if (student.status !== 'archived') return { ok: false, error: 'not_archived' }
  // Restoring must never create two active students with the same code. The
  // code may have been reused while this record was archived.
  const duplicate = db.students.some(
    item => item.id !== student.id &&
      item.institutionId === student.institutionId &&
      item.status !== 'archived' &&
      String(item.code || '').toLowerCase() === String(student.code || '').toLowerCase()
  )
  if (duplicate) return { ok: false, error: 'duplicate' }
  const oldValue = { ...student }
  student.status = 'active'
  pushAudit(db, actor, { institutionId: student.institutionId, action: 'restore', entity: 'student', entityId: student.id, oldValue, newValue: { status: 'active' } })
  return { ok: true }
}

export function permanentlyDeleteStudent(db, actor, studentId, options = {}) {
  // Kept for explicit institutional cleanup callers only. The Platform Owner
  // is read-only and can never permanently delete institutional data.
  if (isPlatformOwner(actor) || !can(actor, 'students.delete')) return { ok: false, error: 'forbidden' }
  if (options.confirmation !== 'PERMANENT_DELETE') return { ok: false, error: 'confirmation' }
  const student = studentById(db, studentId)
  if (!student || !canAccessInstitution(actor, student.institutionId)) return { ok: false, error: 'notfound' }
  const hasDependencies = (db.results || []).some(item => item.studentId === studentId)
    || (db.attendance || []).some(item => item.studentId === studentId)
    || (db.measurements || []).some(item => item.studentId === studentId)
    || (db.hooper || []).some(item => item.studentId === studentId)
  if (hasDependencies) return { ok: false, error: 'has_dependencies' }
  db.students = (db.students || []).filter(item => item.id !== studentId)
  pushAudit(db, actor, { institutionId: student.institutionId, action: 'permanent_delete', entity: 'student', entityId: studentId, oldValue: student, newValue: null })
  return { ok: true }
}

export function addStudentNote(db, actor, studentId, text) {
  if (!can(actor, 'notes.write')) return { ok: false, error: 'forbidden' }
  const student = studentById(db, studentId)
  if (!student || student.institutionId !== actor.institutionId) return { ok: false, error: 'notfound' }
  const body = String(text || '').trim()
  if (!body) return { ok: false, error: 'required' }
  const note = {
    id: uid('note'),
    institutionId: student.institutionId,
    studentId,
    text: body,
    authorId: actor.id,
    authorName: actor.name,
    at: nowISO()
  }
  db.notes.push(note)
  pushAudit(db, actor, { institutionId: student.institutionId, action: 'create', entity: 'student_note', entityId: note.id, newValue: note })
  return { ok: true, note }
}

// ---------------------------------------------------------------------------
// Tests & results
// ---------------------------------------------------------------------------

export function updateTestDefinition(db, actor, testId, data) {
  if (!can(actor, 'tests.write')) return { ok: false, error: 'forbidden' }
  const test = db.tests.find(t => t.id === testId && t.institutionId === actor.institutionId)
  if (!test) return { ok: false, error: 'notfound' }
  const oldValue = { ...test }
  if (data.enabled !== undefined) test.enabled = Boolean(data.enabled)
  if (data.nameAr) test.nameAr = String(data.nameAr).trim()
  if (data.nameFr) test.nameFr = String(data.nameFr).trim()
  if (data.nameEn) test.nameEn = String(data.nameEn).trim()
  pushAudit(db, actor, { institutionId: test.institutionId, action: 'update', entity: 'test_definition', entityId: test.id, oldValue, newValue: { ...test } })
  return { ok: true, test }
}

function resultConflictSummary(result) {
  if (!result) return null
  return {
    id: result.id,
    raw: result.raw,
    score: result.score,
    mark: result.mark,
    unit: result.unit,
    date: result.date,
    status: result.status || (result.excluded ? 'exempt' : 'performed'),
    excluded: Boolean(result.excluded),
    recordedAt: result.recordedAt || null,
    recordedByName: result.recordedByName || null
  }
}

export function addResult(db, actor, data) {
  if (!can(actor, 'results.write')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor, data.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const student = studentById(db, data.studentId, actor)
  if (!student || student.institutionId !== institutionId) return { ok: false, error: 'notfound' }
  if (!ALL_TEST_KEYS.includes(data.testKey)) return { ok: false, error: 'required' }
  const definition = testDefinition(db, institutionId, data.testKey)
  if (!definition || definition.enabled === false) return { ok: false, error: 'test_disabled' }

  const resolvedYear = resolveTrainingYearId(db, institutionId, data.trainingYearId, { allowFallback: false })
  if (!resolvedYear.ok) return { ok: false, error: resolvedYear.error }
  const yearId = resolvedYear.yearId
  if (cancelledTestsFor(db, institutionId, yearId).includes(data.testKey)) {
    return { ok: false, error: 'test_cancelled' }
  }

  const raw = parseNumber(data.raw)
  if (raw === null || raw < 0) return { ok: false, error: 'invalid' }
  const barme = activeSur20BarmeFor(db, institutionId, student.gender)
  if (!barme) return { ok: false, error: 'barme_missing' }
  const scored = scoreFromSur20(raw, data.testKey, student.gender, barme)
  if (scored.score === null) return { ok: false, error: scored.warning || 'barme_incomplete', warnings: scored.warnings }

  const date = data.date || todayISO()
  const existing = db.results.find(
    r => r.studentId === student.id && r.testKey === data.testKey && r.date === date
  )
  // Replacing an official result is never silent. The caller must explicitly
  // confirm after seeing the previous and the incoming values.
  if (existing && data.overwrite !== true) {
    return {
      ok: false,
      error: 'exists',
      existing: resultConflictSummary(existing),
      incoming: {
        raw,
        score: scored.score,
        mark: scored.mark,
        unit: scored.unit,
        date,
        status: RESULT_STATUSES.includes(data.status) ? data.status : 'performed'
      }
    }
  }
  const shuttles = data.shuttles === undefined
    ? (existing?.navette?.shuttles ?? null)
    : parseNumber(data.shuttles)
  const navette = data.testKey === TEST_KEYS.NAVETTE
    ? navetteMetrics(raw, shuttles)
    : null

  const record = {
    id: existing ? existing.id : uid('res'),
    institutionId,
    studentId: student.id,
    testKey: data.testKey,
    trainingYearId: yearId,
    raw,
    score: scored.score,
    mark: scored.mark,
    unit: scored.unit,
    comparison: scored.direction,
    warning: scored.warning,
    barmeSystem: 'sur20',
    barmeId: barme.id,
    barmeVersion: barme.version,
    barmeGender: barme.gender,
    date,
    status: RESULT_STATUSES.includes(data.status) ? data.status : 'performed',
    excluded: data.excluded === undefined ? Boolean(existing?.excluded) : Boolean(data.excluded),
    navette,
    recordedBy: actor.id,
    recordedByName: actor.name,
    recordedAt: nowISO()
  }

  if (existing) {
    const oldValue = { ...existing }
    const previousStatus = existing.status || (existing.excluded ? 'exempt' : 'performed')
    if (previousStatus !== record.status) {
      recordStatusTransition(db, actor, existing, previousStatus, record.status, 'actual result recorded')
    }
    Object.assign(existing, record)
    pushAudit(db, actor, { institutionId, action: 'update', entity: 'test_result', entityId: existing.id, oldValue, newValue: { ...existing } })
    return { ok: true, result: existing }
  }

  db.results.push(record)
  pushAudit(db, actor, { institutionId, action: 'create', entity: 'test_result', entityId: record.id, newValue: record })
  return { ok: true, result: record }
}

export function setResultExcluded(db, actor, resultId, excluded, override = null) {
  if (!can(actor, 'results.write')) return { ok: false, error: 'forbidden' }
  const institutionId = institutionIdFor(actor, override)
  const result = db.results.find(r => r.id === resultId && r.institutionId === institutionId)
  if (!result) return { ok: false, error: 'notfound' }
  const oldValue = { excluded: result.excluded }
  result.excluded = Boolean(excluded)
  pushAudit(db, actor, { institutionId: result.institutionId, action: 'update', entity: 'test_result', entityId: result.id, oldValue, newValue: { excluded: result.excluded } })
  return { ok: true, result }
}

// Deprecated: hard deletion of official results is not part of the confirmed
// model. It remains only for the unresolved legacy manager role and is not
// exposed in the UI. Use director test cancellation instead.
export function deleteResult(db, actor, resultId, override = null) {
  if (!can(actor, 'results.delete')) return { ok: false, error: 'forbidden' }
  const institutionId = institutionIdFor(actor, override)
  const index = db.results.findIndex(r => r.id === resultId && r.institutionId === institutionId)
  if (index === -1) return { ok: false, error: 'notfound' }
  const oldValue = { ...db.results[index] }
  db.results.splice(index, 1)
  pushAudit(db, actor, { institutionId, action: 'delete', entity: 'test_result', entityId: resultId, oldValue })
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Bulk result entry
// ---------------------------------------------------------------------------

/**
 * Save a spreadsheet batch in one controlled operation. Every row is
 * validated and scored against the exact active SUR20 BARÈME version before
 * any write occurs. Invalid rows are returned in `failures` and a single audit
 * entry records the whole batch.
 */
export function bulkSaveResults(db, actor, payload = {}) {
  if (!can(actor, 'bulk.write')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor, payload.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const { trainingYearId, sectionId, testKey, date = todayISO(), rows = [] } = payload
  if (!ALL_TEST_KEYS.includes(testKey)) return { ok: false, error: 'required' }
  const resolvedYear = resolveTrainingYearId(db, institutionId, trainingYearId, { allowFallback: false })
  if (!resolvedYear.ok) return { ok: false, error: resolvedYear.error }
  const resolvedTrainingYearId = resolvedYear.yearId
  if (cancelledTestsFor(db, institutionId, resolvedTrainingYearId).includes(testKey)) {
    return { ok: false, error: 'test_cancelled' }
  }
  if (!Array.isArray(rows) || rows.length === 0) return { ok: false, error: 'empty' }

  const definition = testDefinition(db, institutionId, testKey)
  if (!definition || definition.enabled === false) return { ok: false, error: 'test_disabled' }

  const eligible = db.students.filter(
    student => student.institutionId === institutionId &&
      student.status !== 'archived' &&
      (!sectionId || student.sectionId === sectionId) &&
      student.trainingYearId === resolvedTrainingYearId
  )
  const eligibleIds = new Set(eligible.map(student => student.id))
  const barmes = {
    male: activeSur20BarmeFor(db, institutionId, 'male'),
    female: activeSur20BarmeFor(db, institutionId, 'female')
  }
  const successes = []
  const failures = []
  const prepared = []

  for (const row of rows) {
    const student = eligible.find(item => item.id === row.studentId)
    if (!student || !eligibleIds.has(row.studentId)) {
      failures.push({ studentId: row.studentId, error: 'student_not_eligible' })
      continue
    }
    const rawText = String(row.raw ?? '').trim()
    if (rawText === '') continue
    const raw = parseNumber(rawText)
    if (raw === null || raw < 0) {
      failures.push({ studentId: student.id, error: 'invalid_number', raw: rawText })
      continue
    }
    const barme = barmes[student.gender]
    if (!barme) {
      failures.push({ studentId: student.id, error: 'barme_missing' })
      continue
    }
    const scored = scoreFromSur20(raw, testKey, student.gender, barme)
    if (scored.score === null) {
      failures.push({ studentId: student.id, error: scored.warning || 'barme_incomplete', raw })
      continue
    }
    const existing = db.results.find(
      result => result.studentId === student.id && result.testKey === testKey && result.date === date
    )
    const shuttles = row.shuttles === undefined
      ? (existing?.navette?.shuttles ?? null)
      : parseNumber(row.shuttles)
    // Bulk entry must never silently reactivate an excluded result.
    const excluded = Boolean(existing?.excluded) || Boolean(row.excluded)
    prepared.push({ student, raw, scored, barme, shuttles, excluded, existing })
  }

  const conflicts = prepared
    .filter(item => item.existing)
    .map(item => ({
      studentId: item.student.id,
      studentName: studentName(item.student, 'fr'),
      testKey,
      date,
      existing: resultConflictSummary(item.existing),
      incoming: {
        raw: item.raw,
        score: item.scored.score,
        mark: item.scored.mark,
        unit: item.scored.unit,
        status: 'performed'
      }
    }))
  if (conflicts.length > 0 && payload.overwrite !== true) {
    return {
      ok: false,
      error: 'conflicts',
      conflicts,
      prepared: prepared.length,
      failures
    }
  }

  const overwrites = []
  for (const item of prepared) {
    const { student, raw, scored, barme } = item
    const existing = db.results.find(
      result => result.studentId === student.id && result.testKey === testKey && result.date === date
    )
    if (existing) {
      overwrites.push({
        studentId: student.id,
        resultId: existing.id,
        oldValue: resultConflictSummary(existing),
        newValue: { raw, score: scored.score, mark: scored.mark, unit: scored.unit }
      })
    }
    const record = {
      id: existing ? existing.id : uid('res'),
      institutionId,
      studentId: student.id,
      testKey,
      trainingYearId: resolvedTrainingYearId,
      raw,
      score: scored.score,
      mark: scored.mark,
      unit: scored.unit,
      comparison: scored.direction,
      warning: scored.warning,
      barmeSystem: 'sur20',
      barmeId: barme.id,
      barmeVersion: barme.version,
      barmeGender: barme.gender,
      date,
      status: 'performed',
      excluded: item.excluded,
      navette: testKey === TEST_KEYS.NAVETTE ? navetteMetrics(raw, item.shuttles) : null,
      recordedBy: actor.id,
      recordedByName: actor.name,
      recordedAt: nowISO(),
      source: 'bulk_entry'
    }
    if (existing) {
      const previousStatus = existing.status || (existing.excluded ? 'exempt' : 'performed')
      if (previousStatus !== record.status) {
        recordStatusTransition(db, actor, existing, previousStatus, record.status, 'actual result recorded in bulk entry')
      }
      Object.assign(existing, record)
    } else {
      db.results.push(record)
    }
    successes.push({ studentId: student.id, resultId: record.id, raw, mark: record.mark })
  }

  pushAudit(db, actor, {
    institutionId,
    action: 'bulk_results_save',
    entity: 'test_result',
    entityId: resolvedTrainingYearId,
    oldValue: { attempted: rows.length, sectionId, testKey, date },
    newValue: { saved: successes.length, failed: failures.length, successes, failures, overwrites }
  })
  return { ok: true, saved: successes.length, failed: failures.length, successes, failures, overwrites }
}

// ---------------------------------------------------------------------------
// Training years and test cancellation
// ---------------------------------------------------------------------------

export function listTrainingYears(db, institutionId, { includeArchived = true } = {}) {
  return (db.trainingYears || [])
    .filter(year => year.institutionId === institutionId && (includeArchived || !year.archived))
    .sort((a, b) => String(b.label).localeCompare(String(a.label)))
}

export function activeTrainingYear(db, institutionId) {
  return (db.trainingYears || []).find(year => year.institutionId === institutionId && year.status === 'active' && !year.archived) || null
}

export function createTrainingYear(db, actor, data = {}, override = null) {
  if (!can(actor, 'years.write')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor, data.institutionId, override)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const label = String(data.label || '').trim()
  if (!label) return { ok: false, error: 'required' }
  if (db.trainingYears.some(year => year.institutionId === institutionId && year.label.toLowerCase() === label.toLowerCase())) {
    return { ok: false, error: 'duplicate' }
  }
  const year = {
    id: uid('year'),
    institutionId,
    label,
    startDate: data.startDate || null,
    endDate: data.endDate || null,
    status: data.status === 'active' ? 'active' : 'draft',
    archived: false,
    createdAt: nowISO(),
    createdBy: actor.id
  }
  if (year.status === 'active') {
    for (const other of db.trainingYears) {
      if (other.institutionId === institutionId && other.status === 'active') other.status = 'closed'
    }
  }
  db.trainingYears.push(year)
  pushAudit(db, actor, { institutionId, action: 'create', entity: 'training_year', entityId: year.id, newValue: year })
  return { ok: true, year }
}

export function activateTrainingYear(db, actor, yearId, override = null) {
  if (!can(actor, 'years.write')) return { ok: false, error: 'forbidden' }
  const year = (db.trainingYears || []).find(item => item.id === yearId)
  if (!year || !canAccessInstitution(actor, year.institutionId, override)) return { ok: false, error: 'notfound' }
  if (year.archived) return { ok: false, error: 'archived' }
  const old = { ...year }
  for (const other of db.trainingYears) {
    if (other.institutionId === year.institutionId && other.status === 'active') other.status = 'closed'
  }
  year.status = 'active'
  pushAudit(db, actor, { institutionId: year.institutionId, action: 'activate', entity: 'training_year', entityId: year.id, oldValue: old, newValue: { ...year } })
  return { ok: true, year }
}

export function closeTrainingYear(db, actor, yearId, override = null) {
  if (!can(actor, 'years.write')) return { ok: false, error: 'forbidden' }
  const year = (db.trainingYears || []).find(item => item.id === yearId)
  if (!year || !canAccessInstitution(actor, year.institutionId, override)) return { ok: false, error: 'notfound' }
  if (year.archived) return { ok: false, error: 'archived' }
  const old = { ...year }
  year.status = 'closed'
  pushAudit(db, actor, { institutionId: year.institutionId, action: 'close', entity: 'training_year', entityId: year.id, oldValue: old, newValue: { ...year } })
  return { ok: true, year }
}

export function archiveTrainingYear(db, actor, yearId, options = {}) {
  const opts = typeof options === 'string' ? { override: options } : (options || {})
  const year = (db.trainingYears || []).find(item => item.id === yearId)
  if (!year) return { ok: false, error: 'notfound' }
  if (!canManageYear(actor, year.institutionId, opts.override || null)) {
    return { ok: false, error: 'forbidden' }
  }
  if (year.status === 'active') return { ok: false, error: 'active_year' }

  const wasArchived = Boolean(year.archived)
  const existingCounts = year.archiveCounts && typeof year.archiveCounts === 'object'
    ? year.archiveCounts
    : null
  const cleanup = collectYearCleanup(db, yearId)
  cleanup.remove()
  const counts = wasArchived && existingCounts && Object.keys(existingCounts).length
    ? existingCounts
    : cleanup.counts

  year.archived = true
  year.archivedAt = year.archivedAt || nowISO()
  year.archivedBy = year.archivedBy || actor.id
  year.archiveReason = String(opts.reason || '').trim() || year.archiveReason || ''
  year.archiveCounts = counts
  year.status = 'archived'
  pushAudit(db, actor, {
    institutionId: year.institutionId,
    action: 'archive',
    entity: 'training_year',
    entityId: year.id,
    newValue: {
      label: year.label,
      counts,
      reason: year.archiveReason,
      studentDataRemoved: true
    }
  })
  return {
    ok: true,
    year,
    counts,
    removedNow: cleanup.counts,
    alreadyArchived: wasArchived
  }
}

export function isTestCancelled(db, institutionId, trainingYearId, testKey) {
  return (db.testCancellations || []).some(
    entry => entry.institutionId === institutionId && entry.trainingYearId === trainingYearId && entry.testKey === testKey
  )
}

export function cancelTest(db, actor, data = {}, override = null) {
  if (!can(actor, 'tests.cancel')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor, data.institutionId, override)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  if (!ALL_TEST_KEYS.includes(data.testKey)) return { ok: false, error: 'required' }
  const year = (db.trainingYears || []).find(item => item.id === data.trainingYearId && item.institutionId === institutionId)
  if (!year) return { ok: false, error: 'training_year' }
  if (isTestCancelled(db, institutionId, year.id, data.testKey)) return { ok: false, error: 'duplicate' }
  const cancellation = {
    id: uid('cancel'),
    institutionId,
    trainingYearId: year.id,
    testKey: data.testKey,
    reason: String(data.reason || '').trim() || null,
    cancelledBy: actor.id,
    cancelledByName: actor.name,
    at: nowISO()
  }
  db.testCancellations.push(cancellation)
  pushAudit(db, actor, {
    institutionId,
    action: 'cancel_test',
    entity: 'test_definition',
    entityId: data.testKey,
    newValue: cancellation
  })
  return { ok: true, cancellation }
}

// ---------------------------------------------------------------------------
// BARÈME SUR 20 versions
// ---------------------------------------------------------------------------

export function listSur20Barmes(db, institutionId, gender) {
  return (db.sur20Barmes || [])
    .filter(barme => barme.institutionId === institutionId && (!gender || barme.gender === gender))
    .sort((a, b) => (b.version || 0) - (a.version || 0))
}

const SUR20_HEADER_ALIASES = {
  hold: ['hold', 'barre fixe', 'barre fixe maintien', 'maintien', 'العمود القار', 'العمود'],
  forearm: ['forearm', 'pump', 'pompes', 'pump / pompes', 'تمرين الضغط', 'بومبي', 'forearm strength', 'avant-bras', 'avant bras', 'الساعدين', 'قوة عضلات الساعدين'],
  abs: ['abs', 'abdominaux', 'abdominal strength', 'البطن', 'قوة عضلات البطن'],
  navette: ['navette', 'navette 20m', '20m', '20 m', '20 متر', 'عدو 20 متر', 'عدو 20 متر ذهابا وايابا', 'عدو 20 متر ذهاباً وإياباً'],
  mark: ['mark', 'note', 'score', 'الدرجة', 'العلامة', 'النقطة']
}

function normalizeSur20Header(cell) {
  return String(cell || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/\s+/g, ' ')
}

function detectSur20Header(cell) {
  const normalized = normalizeSur20Header(cell)
  for (const [key, aliases] of Object.entries(SUR20_HEADER_ALIASES)) {
    if (aliases.some(alias => normalizeSur20Header(alias) === normalized)) return key
  }
  return null
}

export function parseSur20Text(text, gender, scale = 'integer') {
  const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const levels = blankSur20Levels(scale)
  const marks = marksForScale(scale)
  const warnings = []
  if (lines.length === 0) return { levels, warnings: ['empty'] }
  const split = line => (line.includes('\t') ? line.split('\t') : line.includes(';') ? line.split(';') : line.split(','))
  const headerCells = split(lines[0])
  const mapped = headerCells.map(detectSur20Header)
  const hasHeader = mapped.some(Boolean)
  const order = ['hold', 'forearm', 'abs', 'navette']
  const columnFor = {}
  let start = 0
  let leadingMarkOffset = 0

  if (hasHeader) {
    start = 1
    mapped.forEach((key, index) => {
      if (!key) return
      if (key === 'mark') return
      if (columnFor[key] !== undefined) warnings.push(`duplicate_column:${key}`)
      else columnFor[key] = index
    })
    mapped.forEach((key, index) => {
      if (!key && String(headerCells[index] || '').trim()) {
        warnings.push(`unmapped_header:${String(headerCells[index]).trim()}`)
      }
    })
    for (const key of order) {
      if (columnFor[key] === undefined) warnings.push(`missing_columns:${key}`)
    }
    if (Object.keys(columnFor).length !== order.length) {
      return { levels, warnings: [...new Set(warnings)] }
    }
  } else {
    order.forEach((key, index) => { columnFor[key] = index })
    const firstCells = split(lines[0])
    // The legacy accepted format may place the 0..20 mark in column one.
    // Only a five-column first row is interpreted that way; no columns are guessed.
    if (firstCells.length === order.length + 1) leadingMarkOffset = 1
  }

  const dataLines = lines.slice(start)
  if (dataLines.length !== marks.length) warnings.push(`expected_${marks.length}_rows:${dataLines.length}`)
  for (let index = 0; index < Math.min(dataLines.length, marks.length); index += 1) {
    const cells = split(dataLines[index])
    for (let column = 0; column < order.length; column += 1) {
      const testKey = order[column]
      const cellIndex = hasHeader ? columnFor[testKey] : column + leadingMarkOffset
      const cell = String(cells[cellIndex] ?? '').trim()
      if (cell === '') continue
      const value = parseNumber(cell)
      if (value === null) warnings.push(`ambiguous:row_${index + 1}:col_${cellIndex + 1}:${testKey}:${cell}`)
      else levels[testKey][marks[index]] = value
    }
  }
  const candidate = { levels, gender, scale }
  const validation = validateSur20Barme(candidate)
  return { levels, warnings: [...new Set([...warnings, ...validation.warnings])] }
}

export function saveSur20Barme(db, actor, data = {}, override = null) {
  if (!can(actor, 'barme.write')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor, data.institutionId, override)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  if (!['male', 'female'].includes(data.gender)) return { ok: false, error: 'gender' }
  const previous = data.barmeId
    ? (db.sur20Barmes || []).find(barme => barme.id === data.barmeId && barme.institutionId === institutionId)
    : listSur20Barmes(db, institutionId, data.gender)[0]
  const version = listSur20Barmes(db, institutionId, data.gender).reduce((max, barme) => Math.max(max, barme.version || 0), 0) + 1
  const scale = data.scale === 'quarter' ? 'quarter' : 'integer'
  const levels = blankSur20Levels(scale)
  for (const testKey of ALL_TEST_KEYS) {
    for (const mark of marksForScale(scale)) {
      const value = data.levels?.[testKey]?.[mark]
      if (value !== null && value !== undefined && value !== '') levels[testKey][mark] = parseNumber(value)
    }
  }
  const candidate = { levels, gender: data.gender, institutionId, version, scale }
  const validation = validateSur20Barme(candidate)
  const barme = {
    id: uid('sur20'),
    institutionId,
    gender: data.gender,
    version,
    scale,
    label: String(data.label || '').trim() || `BARÈME SUR 20 v${version}`,
    levels,
    active: false,
    archived: false,
    warnings: validation.warnings,
    createdAt: nowISO(),
    createdBy: actor.id,
    replacedVersionId: previous ? previous.id : null,
    system: 'sur20'
  }
  db.sur20Barmes.push(barme)
  pushAudit(db, actor, {
    institutionId,
    action: 'create',
    entity: 'sur20_barme',
    entityId: barme.id,
    oldValue: previous ? { id: previous.id, version: previous.version } : null,
    newValue: { id: barme.id, version: barme.version, warnings: barme.warnings.length }
  })
  return { ok: true, barme, warnings: barme.warnings }
}

export function activateSur20Barme(db, actor, id, override = null) {
  if (!can(actor, 'barme.write')) return { ok: false, error: 'forbidden' }
  const barme = (db.sur20Barmes || []).find(item => item.id === id)
  if (!barme || !canAccessInstitution(actor, barme.institutionId, override)) return { ok: false, error: 'notfound' }
  const validation = validateSur20Barme(barme)
  if (!validation.valid) return { ok: false, error: 'incomplete', warnings: validation.warnings }
  const old = { ...barme }
  for (const other of db.sur20Barmes) {
    if (other.institutionId === barme.institutionId && other.gender === barme.gender) other.active = false
  }
  barme.active = true
  barme.activatedAt = nowISO()
  pushAudit(db, actor, { institutionId: barme.institutionId, action: 'activate', entity: 'sur20_barme', entityId: barme.id, oldValue: old, newValue: { active: true } })
  return { ok: true, barme }
}

export function archiveSur20Barme(db, actor, id, override = null) {
  if (!can(actor, 'barme.write')) return { ok: false, error: 'forbidden' }
  const barme = (db.sur20Barmes || []).find(item => item.id === id)
  if (!barme || !canAccessInstitution(actor, barme.institutionId, override)) return { ok: false, error: 'notfound' }
  if (barme.active) return { ok: false, error: 'active' }
  const old = { ...barme }
  barme.archived = true
  barme.archivedAt = nowISO()
  pushAudit(db, actor, { institutionId: barme.institutionId, action: 'archive', entity: 'sur20_barme', entityId: barme.id, oldValue: old, newValue: { archived: true } })
  return { ok: true, barme }
}

/**
 * Remove only demonstrably invalid or contradictory ACTIVE BARÈME cells.
 * Missing cells stay empty, archived versions and historical results are never
 * changed, and every removed value is recorded for the owner's documentation.
 */
export function removeAmbiguousBarmeValues(db, actor, { institutionId = null, barmeId = null } = {}) {
  if (!can(actor, 'barme.write')) return { ok: false, error: 'forbidden' }
  const targetInstitution = institutionId || actor.institutionId
  const scopedId = assertInstitutionAccess(actor, targetInstitution)
  if (!scopedId) return { ok: false, error: 'forbidden' }
  const removed = []

  const sur20Candidates = (db.sur20Barmes || []).filter(item =>
    item.institutionId === scopedId && item.active && !item.archived &&
    (!barmeId || item.id === barmeId)
  )
  for (const barme of sur20Candidates) {
    const validation = validateSur20Barme(barme)
    const cells = new Map()
    const addCell = (testKey, mark) => {
      const series = barme.levels?.[testKey]
      if (!series) return
      const value = series[mark]
      if (value === null || value === undefined || value === '') return
      cells.set(`${testKey}:${mark}`, { system: 'sur20', barmeId: barme.id, version: barme.version, gender: barme.gender, testKey, mark, value })
    }
    for (const warning of validation.warnings) {
      const parts = String(warning).split(':')
      if (['invalid', 'invalid_time', 'non_integer'].includes(parts[0])) {
        addCell(parts[1], Number(parts[2]))
      } else if (parts[0] === 'contradictory') {
        // Both values in the contradictory pair are ambiguous; remove both.
        const mark = Number(parts[2])
        const step = barme.scale === 'quarter' ? 0.25 : 1
        addCell(parts[1], Number((mark - step).toFixed(2)))
        addCell(parts[1], mark)
      }
    }
    for (const cell of cells.values()) {
      barme.levels[cell.testKey][cell.mark] = null
      removed.push({ ...cell, reason: 'invalid_or_contradictory_active_cell' })
    }
    barme.warnings = validateSur20Barme(barme).warnings
  }

  const legacyCandidates = (db.barmes || []).filter(item =>
    item.institutionId === scopedId && item.active && !item.archived &&
    (!barmeId || item.id === barmeId)
  )
  for (const barme of legacyCandidates) {
    const ambiguousRows = new Map()
    for (const row of barme.rows || []) {
      const assigned = parseNumber(row.assigned)
      const rawAssigned = row.assigned
      if (rawAssigned !== null && rawAssigned !== undefined && rawAssigned !== '' &&
          (assigned === null || assigned < 0 || assigned > 20)) {
        removed.push({ system: 'legacy', barmeId: barme.id, version: barme.version, gender: barme.gender, rowRaw: { ...row }, value: rawAssigned, reason: 'invalid_assigned_score' })
        row.assigned = null
      }
      for (const testKey of ALL_TEST_KEYS) {
        const threshold = parseNumber(row[testKey])
        if (row[testKey] !== null && row[testKey] !== undefined && row[testKey] !== '' &&
            (threshold === null || threshold < 0)) {
          removed.push({ system: 'legacy', barmeId: barme.id, version: barme.version, gender: barme.gender, testKey, rowRaw: { ...row }, value: row[testKey], reason: 'invalid_threshold' })
          row[testKey] = null
        }
      }
    }
    for (const testKey of ALL_TEST_KEYS) {
      const groups = new Map()
      for (const row of barme.rows || []) {
        const threshold = parseNumber(row[testKey])
        if (threshold === null) continue
        const key = String(threshold)
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(row)
      }
      for (const rows of groups.values()) {
        const scores = new Set(rows.map(row => String(row.assigned ?? '')))
        if (rows.length > 1 && scores.size > 1) {
          for (const row of rows) {
            if (row.assigned === null || row.assigned === undefined || row.assigned === '') continue
            removed.push({ system: 'legacy', barmeId: barme.id, version: barme.version, gender: barme.gender, testKey, rowRaw: { ...row }, value: row.assigned, reason: 'contradictory_duplicate_threshold' })
            ambiguousRows.set(row, true)
          }
        }
      }
    }
    for (const row of ambiguousRows.keys()) row.assigned = null
  }

  if (removed.length === 0) return { ok: true, removed: [], note: 'no_ambiguous_active_values_found' }
  const entry = {
    id: uid('barme-cleanup'),
    institutionId: scopedId,
    actorId: actor.id,
    at: nowISO(),
    removed
  }
  db.ambiguousBarmeCleanupLog.push(entry)
  pushAudit(db, actor, {
    institutionId: scopedId,
    action: 'remove_ambiguous_barme_values',
    entity: 'barme',
    entityId: barmeId || null,
    oldValue: { removedCount: removed.length },
    newValue: { removed }
  })
  return { ok: true, removed, cleanupId: entry.id }
}

// ---------------------------------------------------------------------------
// Legacy BARÈME import / versions (retained only for pre-SUR20 history)
// ---------------------------------------------------------------------------

function normalizeHeader(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ')
}

const HEADER_ALIASES = {
  forearm: ['forearm', 'pump', 'pompes', 'pump / pompes', 'تمرين الضغط', 'بومبي', 'قوة عضلات الساعدين', 'الساعدين', 'avant-bras', 'avant bras', 'forearm strength'],
  navette: ['navette', 'عدو 20 متر', 'عدو 20 متر ذهابا وايابا', 'عدو 20 متر ذهاباً وإياباً', '20m', '20 m', '20 متر'],
  hold: ['hold', 'العمود القار', 'العمود', 'barre fixe', 'static hold'],
  abs: ['abs', 'قوة عضلات البطن', 'البطن', 'abdominaux', 'abdominal strength'],
  assigned: ['assigned', 'العدد المسند', 'عدد مسند', 'score', 'note', 'النقطة']
}

function detectColumn(header) {
  const h = normalizeHeader(header)
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some(a => normalizeHeader(a) === h)) return key
  }
  return null
}

/**
 * Parse a pasted/imported five-column BARÈME table.
 * Blank cells become null and are never converted to zero.
 */
export function parseBarmeText(text) {
  const warnings = []
  const rows = []
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (lines.length === 0) return { rows, warnings: ['empty'], header: false }

  const splitLine = line => {
    if (line.includes('\t')) return line.split('\t')
    if (line.includes(';')) return line.split(';')
    return line.split(',')
  }

  let start = 0
  const firstCells = splitLine(lines[0])
  const mapped = firstCells.map(detectColumn)
  const hasHeader = mapped.filter(Boolean).length >= 3
  let columnMap = { forearm: 0, navette: 1, hold: 2, abs: 3, assigned: 4 }

  if (hasHeader) {
    start = 1
    columnMap = {}
    mapped.forEach((key, index) => {
      if (key && columnMap[key] === undefined) columnMap[key] = index
    })
    const missing = ['forearm', 'navette', 'hold', 'abs', 'assigned'].filter(k => columnMap[k] === undefined)
    if (missing.length > 0) {
      return { rows, warnings: [`missing_columns:${missing.join(',')}`], header: true }
    }
  }

  for (let i = start; i < lines.length; i++) {
    const cells = splitLine(lines[i])
    const row = { forearm: null, navette: null, hold: null, abs: null, assigned: null }
    let nonEmpty = 0
    for (const key of Object.keys(columnMap)) {
      const rawCell = cells[columnMap[key]]
      const cell = rawCell === undefined ? '' : String(rawCell).trim()
      if (cell === '') continue
      nonEmpty += 1
      const n = parseNumber(cell)
      if (n === null) {
        warnings.push(`ambiguous:row_${i + 1}:${key}:${cell}`)
        row[key] = null
      } else {
        row[key] = n
      }
    }
    if (nonEmpty === 0) continue
    row.sourceRow = i + 1
    rows.push(row)
  }

  return { rows, warnings, header: hasHeader }
}

export function importBarme(db, actor, { institutionId, gender, label, text, rows: providedRows }) {
  if (!can(actor, 'barme.write')) return { ok: false, error: 'forbidden' }
  const scopedInstitutionId = assertInstitutionAccess(actor, institutionId)
  if (!scopedInstitutionId) return { ok: false, error: 'forbidden' }
  if (!['male', 'female'].includes(gender)) return { ok: false, error: 'gender' }
  const parsed = providedRows ? { rows: providedRows, warnings: [] } : parseBarmeText(text)
  if (!parsed.rows || parsed.rows.length === 0) return { ok: false, error: 'empty' }

  const sameGender = db.barmes.filter(b => b.institutionId === scopedInstitutionId && b.gender === gender)
  const version = sameGender.reduce((max, b) => Math.max(max, b.version || 0), 0) + 1
  const barme = {
    id: uid('barme'),
    institutionId: scopedInstitutionId,
    gender,
    label: label || `${gender === 'male' ? 'Masculin' : 'Féminin'} v${version}`,
    version,
    active: false,
    rows: parsed.rows.map(r => ({
      forearm: r.forearm === undefined ? null : r.forearm,
      navette: r.navette === undefined ? null : r.navette,
      hold: r.hold === undefined ? null : r.hold,
      abs: r.abs === undefined ? null : r.abs,
      assigned: r.assigned === undefined ? null : r.assigned
    })),
    warnings: parsed.warnings || [],
    createdAt: nowISO(),
    createdBy: actor.id,
    createdByName: actor.name,
    archived: false
  }
  db.barmes.push(barme)
  pushAudit(db, actor, { institutionId: scopedInstitutionId, action: 'import', entity: 'barme', entityId: barme.id, newValue: { gender, version, rows: barme.rows.length, warnings: barme.warnings } })
  return { ok: true, barme }
}

export function activateBarme(db, actor, barmeId) {
  if (!can(actor, 'barme.write')) return { ok: false, error: 'forbidden' }
  const barme = db.barmes.find(b => b.id === barmeId && canAccessInstitution(actor, b.institutionId))
  if (!barme) return { ok: false, error: 'notfound' }
  for (const b of db.barmes) {
    if (b.institutionId === barme.institutionId && b.gender === barme.gender) b.active = false
  }
  barme.active = true
  barme.activatedAt = nowISO()
  pushAudit(db, actor, { institutionId: barme.institutionId, action: 'activate', entity: 'barme', entityId: barme.id, newValue: { version: barme.version, gender: barme.gender } })
  return { ok: true, barme }
}

export function archiveBarme(db, actor, barmeId) {
  if (!can(actor, 'barme.write')) return { ok: false, error: 'forbidden' }
  const barme = db.barmes.find(b => b.id === barmeId && canAccessInstitution(actor, b.institutionId))
  if (!barme) return { ok: false, error: 'notfound' }
  if (barme.active) return { ok: false, error: 'active' }
  barme.archived = true
  pushAudit(db, actor, { institutionId: barme.institutionId, action: 'archive', entity: 'barme', entityId: barme.id })
  return { ok: true }
}

export function saveBarmeAsNewVersion(db, actor, sourceId, rows) {
  if (!can(actor, 'barme.write')) return { ok: false, error: 'forbidden' }
  const source = db.barmes.find(b => b.id === sourceId && canAccessInstitution(actor, b.institutionId))
  if (!source) return { ok: false, error: 'notfound' }
  const sameGender = db.barmes.filter(b => b.institutionId === source.institutionId && b.gender === source.gender)
  const version = sameGender.reduce((max, b) => Math.max(max, b.version || 0), 0) + 1
  const barme = {
    ...source,
    id: uid('barme'),
    version,
    active: false,
    rows: (rows || source.rows).map(r => ({
      forearm: parseNumber(r.forearm),
      navette: parseNumber(r.navette),
      hold: parseNumber(r.hold),
      abs: parseNumber(r.abs),
      assigned: parseNumber(r.assigned)
    })),
    createdAt: nowISO(),
    createdBy: actor.id,
    createdByName: actor.name,
    warnings: []
  }
  db.barmes.push(barme)
  pushAudit(db, actor, { institutionId: barme.institutionId, action: 'create_version', entity: 'barme', entityId: barme.id, newValue: { version, gender: barme.gender } })
  return { ok: true, barme }
}

// ---------------------------------------------------------------------------
// Attendance, sessions, rehabilitation
// ---------------------------------------------------------------------------

// New entries: exactly these four reasons. Legacy 'ordinary' records remain stored/readable but are not selectable.
export const ABSENCE_REASONS = ['permission', 'duty', 'maladie', 'exempt']
export const LEGACY_ABSENCE_REASONS = ['ordinary']
export const ALL_ABSENCE_REASONS = [...ABSENCE_REASONS, ...LEGACY_ABSENCE_REASONS]

export function saveAttendance(db, actor, { date, sectionId, records, trainingYearId = null, sessionId = null }) {
  if (!can(actor, 'attendance.write')) return { ok: false, error: 'forbidden' }
  if (!date || !Array.isArray(records)) return { ok: false, error: 'required' }
  const institutionId = assertInstitutionAccess(actor)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const section = sectionById(db, sectionId)
  if (!section || section.institutionId !== institutionId) return { ok: false, error: 'section' }
  const resolvedYear = resolveTrainingYearId(db, institutionId, trainingYearId)
  if (!resolvedYear.ok) return { ok: false, error: resolvedYear.error }
  const yearId = resolvedYear.yearId
  // Optional explicit session link. The attendance row stays keyed by
  // student+date+year (one record per student per day), so linking a session
  // never creates a duplicate/conflicting record — it only enriches it.
  let linkedSession = null
  if (sessionId) {
    linkedSession = (db.sessions || []).find(item => item.id === sessionId) || null
    if (!linkedSession
      || linkedSession.institutionId !== institutionId
      || linkedSession.sectionId !== sectionId
      || linkedSession.date !== date
      || (linkedSession.trainingYearId && linkedSession.trainingYearId !== yearId)) {
      return { ok: false, error: 'session_scope' }
    }
    if (normalizeRole(actor.role) === 'coach' && linkedSession.coachId !== actor.id) {
      return { ok: false, error: 'session_scope' }
    }
  }

  // Validate the whole batch before writing anything. A late row without a
  // positive whole number of minutes must never be silently converted to 0 or
  // saved as a partial batch.
  const prepared = []
  for (const rec of records) {
    const student = studentById(db, rec.studentId, actor)
    // Never skip a row silently: a mismatched/out-of-scope student aborts the
    // whole batch before any write, with the offending id in the result.
    if (!student || student.institutionId !== institutionId || student.sectionId !== sectionId) {
      return { ok: false, error: 'student_scope', studentId: rec.studentId || null }
    }
    if (!['present', 'absent', 'late'].includes(rec.status)) return { ok: false, error: 'status' }

    const existing = db.attendance.find(
      a => a.studentId === student.id && a.date === date && a.trainingYearId === yearId
    )

    let absenceReason = null
    if (rec.status === 'absent') {
      const rawReason = rec.absenceReason
      // An ordinary absence is an absent status without an extra reason. Blank
      // reasons are therefore valid; only the four approved reasons may be
      // selected explicitly for new entries. `ordinary` is preserved only when
      // it is already the stored legacy value.
      if (rawReason !== null && rawReason !== undefined && rawReason !== '') {
        const allowedLegacy = LEGACY_ABSENCE_REASONS.includes(rawReason)
          && existing?.status === 'absent'
          && existing?.absenceReason === rawReason
        if (!ABSENCE_REASONS.includes(rawReason) && !allowedLegacy) return { ok: false, error: 'absence_reason' }
        absenceReason = rawReason
      }
    }

    let minutesLate = 0
    if (rec.status === 'late') {
      const value = parseNumber(rec.minutesLate)
      if (!Number.isInteger(value) || value <= 0) return { ok: false, error: 'minutes_late' }
      minutesLate = value
    }

    // Notes are bounded at 2000 characters. Reject (do not silently truncate)
    // an over-long note so the coach learns the exact failing row.
    if (typeof rec.note === 'string' && rec.note.trim().length > 2000) {
      return { ok: false, error: 'note_too_long', studentId: student.id }
    }
    const note = typeof rec.note === 'string' ? rec.note.trim() : ''

    prepared.push({ student, status: rec.status, absenceReason, minutesLate, note, existing, sessionId: linkedSession?.id || existing?.sessionId || null })
  }

  let saved = 0
  for (const entry of prepared) {
    const existing = entry.existing || db.attendance.find(
      a => a.studentId === entry.student.id && a.date === date && a.trainingYearId === yearId
    )
    const value = {
      status: entry.status,
      absenceReason: entry.absenceReason,
      minutesLate: entry.minutesLate,
      note: entry.note,
      sectionId,
      sessionId: entry.sessionId,
      trainingYearId: yearId,
      recordedBy: actor.id,
      coachName: actor.name,
      updatedAt: nowISO()
    }
    if (existing) {
      Object.assign(existing, value)
    } else {
      db.attendance.push({
        id: uid('att'),
        institutionId,
        studentId: entry.student.id,
        date,
        ...value,
        createdAt: nowISO()
      })
    }
    saved += 1
  }
  pushAudit(db, actor, {
    institutionId,
    action: 'attendance_save',
    entity: 'attendance',
    entityId: sectionId,
    newValue: { date, sectionId, sessionId: linkedSession?.id || null, trainingYearId: yearId, saved }
  })
  return { ok: true, saved }
}

export function deleteAttendance(db, actor, attendanceId) {
  if (!can(actor, 'attendance.write')) return { ok: false, error: 'forbidden' }
  const record = (db.attendance || []).find(item => item.id === attendanceId)
  if (!record || record.institutionId !== actor.institutionId) return { ok: false, error: 'notfound' }
  db.attendance = (db.attendance || []).filter(item => item.id !== attendanceId)
  pushAudit(db, actor, {
    institutionId: record.institutionId,
    action: 'delete',
    entity: 'attendance',
    entityId: attendanceId,
    oldValue: record,
    newValue: null
  })
  return { ok: true }
}

export function markRehabHandled(db, actor, studentId, triggeredAt) {
  if (!can(actor, 'attendance.write')) return { ok: false, error: 'forbidden' }
  const student = studentById(db, studentId)
  if (!student || student.institutionId !== actor.institutionId) return { ok: false, error: 'notfound' }
  const existing = (db.rehabHandled || []).some(item =>
    item.studentId === studentId && item.triggeredAt === triggeredAt
  )
  if (existing) return { ok: true, alreadyHandled: true }
  db.rehabHandled.push({ id: uid('rehab'), institutionId: actor.institutionId, studentId, triggeredAt, by: actor.id, at: nowISO() })
  pushAudit(db, actor, { institutionId: actor.institutionId, action: 'rehab_handled', entity: 'student', entityId: studentId, newValue: { triggeredAt } })
  return { ok: true }
}

function sessionDuration(start, end) {
  const toMinutes = value => {
    const [h, m] = String(value).split(':').map(Number)
    return h * 60 + (m || 0)
  }
  if (!start || !end) return null
  const duration = toMinutes(end) - toMinutes(start)
  return Number.isFinite(duration) ? duration : null
}

/**
 * A coach may only manage sessions they created (coach_id = own user id).
 * Director/Admin manage every session inside their own institution. The
 * Platform Owner has no sessions.write permission and therefore fails closed.
 */
export function canManageSession(actor, session) {
  if (!actor || !session || !can(actor, 'sessions.write')) return false
  if (session.institutionId !== actor.institutionId) return false
  const role = normalizeRole(actor.role)
  if (role === 'coach') return session.coachId === actor.id
  return role === 'director' || role === 'admin'
}

export function addSession(db, actor, data) {
  if (!can(actor, 'sessions.write')) return { ok: false, error: 'forbidden' }
  const section = sectionById(db, data.sectionId)
  if (!section || section.institutionId !== actor.institutionId) return { ok: false, error: 'section' }
  if (!data.date || !data.start || !data.end) return { ok: false, error: 'required' }
  const resolvedYear = resolveTrainingYearId(db, actor.institutionId, data.trainingYearId)
  if (!resolvedYear.ok) return { ok: false, error: resolvedYear.error }
  const durationMin = sessionDuration(data.start, data.end)
  if (!Number.isFinite(durationMin) || durationMin <= 0) return { ok: false, error: 'time' }
  const topic = String(data.topic || '').trim()
  const trainingType = String(data.trainingType || '').trim()
  const note = String(data.note || '').trim()
  if (topic.length > 500 || trainingType.length > 500) return { ok: false, error: 'field_too_long' }
  if (note.length > 2000) return { ok: false, error: 'note_too_long' }
  const createdAt = nowISO()
  const session = {
    id: uid('session'),
    institutionId: actor.institutionId,
    trainingYearId: resolvedYear.yearId,
    sectionId: section.id,
    coachId: actor.id,
    coachName: actor.name,
    date: data.date,
    start: data.start,
    end: data.end,
    durationMin,
    topic,
    trainingType,
    note,
    createdAt,
    updatedAt: createdAt
  }
  db.sessions.push(session)
  pushAudit(db, actor, { institutionId: actor.institutionId, action: 'create', entity: 'session', entityId: session.id, newValue: session })
  return { ok: true, session }
}

export function updateSession(db, actor, sessionId, data = {}) {
  if (!can(actor, 'sessions.write')) return { ok: false, error: 'forbidden' }
  const session = (db.sessions || []).find(item => item.id === sessionId)
  if (!session || session.institutionId !== actor.institutionId) return { ok: false, error: 'notfound' }
  if (!canManageSession(actor, session)) return { ok: false, error: 'forbidden' }
  const section = sectionById(db, data.sectionId || session.sectionId)
  if (!section || section.institutionId !== session.institutionId) return { ok: false, error: 'section' }
  const date = data.date || session.date
  const start = data.start || session.start
  const end = data.end || session.end
  if (!date || !start || !end) return { ok: false, error: 'required' }
  const resolvedYear = resolveTrainingYearId(
    db, session.institutionId, data.trainingYearId || session.trainingYearId
  )
  if (!resolvedYear.ok) return { ok: false, error: resolvedYear.error }
  const durationMin = sessionDuration(start, end)
  if (!Number.isFinite(durationMin) || durationMin <= 0) return { ok: false, error: 'time' }
  const topic = data.topic === undefined ? (session.topic || '') : String(data.topic || '').trim()
  const trainingType = data.trainingType === undefined ? (session.trainingType || '') : String(data.trainingType || '').trim()
  const note = data.note === undefined ? (session.note || '') : String(data.note || '').trim()
  if (topic.length > 500 || trainingType.length > 500) return { ok: false, error: 'field_too_long' }
  if (note.length > 2000) return { ok: false, error: 'note_too_long' }

  // Ownership fields are immutable. Editing a session can never transfer it
  // to another coach or another institution.
  const oldValue = { ...session }
  Object.assign(session, {
    trainingYearId: resolvedYear.yearId,
    sectionId: section.id,
    date,
    start,
    end,
    durationMin,
    topic,
    trainingType,
    note,
    updatedAt: nowISO()
  })
  pushAudit(db, actor, {
    institutionId: session.institutionId,
    action: 'update',
    entity: 'session',
    entityId: session.id,
    oldValue,
    newValue: { ...session }
  })
  return { ok: true, session }
}

export function deleteSession(db, actor, sessionId) {
  if (!can(actor, 'sessions.write')) return { ok: false, error: 'forbidden' }
  const session = (db.sessions || []).find(item => item.id === sessionId)
  if (!session || session.institutionId !== actor.institutionId) return { ok: false, error: 'notfound' }
  if (!canManageSession(actor, session)) return { ok: false, error: 'forbidden' }
  db.sessions = (db.sessions || []).filter(item => item.id !== sessionId)
  pushAudit(db, actor, {
    institutionId: session.institutionId,
    action: 'delete',
    entity: 'session',
    entityId: sessionId,
    oldValue: session,
    newValue: null
  })
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Hooper & measurements
// ---------------------------------------------------------------------------

export function addHooper(db, actor, data) {
  if (!can(actor, 'hooper.write')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const student = studentById(db, data.studentId, actor)
  if (!student || student.institutionId !== institutionId) return { ok: false, error: 'notfound' }
  const computed = hooperTotal(data)
  if (computed.total === null) return { ok: false, error: 'invalid' }
  const date = data.date || todayISO()
  const existing = db.hooper.find(h => h.studentId === student.id && h.date === date)
  const resolvedYear = resolveTrainingYearId(
    db, institutionId, data.trainingYearId || existing?.trainingYearId
  )
  if (!resolvedYear.ok) return { ok: false, error: resolvedYear.error }
  const record = {
    id: existing ? existing.id : uid('hooper'),
    institutionId,
    studentId: student.id,
    trainingYearId: resolvedYear.yearId,
    date,
    sleep: Number(data.sleep),
    fatigue: Number(data.fatigue),
    pain: Number(data.pain),
    stress: Number(data.stress),
    total: computed.total,
    classification: computed.classification,
    recordedBy: actor.id,
    recordedAt: nowISO()
  }
  if (existing) {
    Object.assign(existing, record)
  } else {
    db.hooper.push(record)
  }
  pushAudit(db, actor, { institutionId, action: existing ? 'update' : 'create', entity: 'hooper', entityId: record.id, newValue: record })
  return { ok: true, record }
}

export function addMeasurement(db, actor, data) {
  if (!can(actor, 'measurements.write')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor, data.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const student = studentById(db, data.studentId, actor)
  if (!student || student.institutionId !== institutionId) return { ok: false, error: 'notfound' }
  const weightKg = parseNumber(data.weightKg)
  const heightCm = parseNumber(data.heightCm)
  const bmi = computeBmi(weightKg, heightCm)
  if (bmi === null) return { ok: false, error: 'invalid' }
  const date = data.date || todayISO()
  const existing = db.measurements.find(m => m.studentId === student.id && m.date === date)
  const resolvedYear = resolveTrainingYearId(
    db, institutionId, data.trainingYearId || existing?.trainingYearId
  )
  if (!resolvedYear.ok) return { ok: false, error: resolvedYear.error }
  const record = {
    id: existing ? existing.id : uid('meas'),
    institutionId,
    studentId: student.id,
    trainingYearId: resolvedYear.yearId,
    date,
    weightKg,
    heightCm,
    bmi,
    recordedBy: actor.id,
    recordedAt: nowISO()
  }
  if (existing) {
    Object.assign(existing, record)
  } else {
    db.measurements.push(record)
  }
  pushAudit(db, actor, { institutionId, action: existing ? 'update' : 'create', entity: 'measurement', entityId: record.id, newValue: record })
  return { ok: true, record }
}

// ---------------------------------------------------------------------------
// Conversations (strict institution isolation)
// ---------------------------------------------------------------------------

function conversationHiddenFor(db, userId, conversationId) {
  return (db.conversationHides || []).some(item =>
    item.userId === userId && item.conversationId === conversationId
  )
}

function messageHiddenFor(db, userId, messageId) {
  return (db.messageHides || []).some(item =>
    item.userId === userId && item.messageId === messageId
  )
}

function eligibleConversationMember(user, institutionId) {
  const sameInstitution = user && (
    user.institutionId === institutionId
    || user.conversationInstitutionId === institutionId
    || (Array.isArray(user.institutionAccess) && user.institutionAccess.includes(institutionId))
  )
  if (!user || !sameInstitution) return false
  const role = normalizeRole(user.role)
  if (!['director', 'admin', 'coach'].includes(role)) return false
  if (!isMembershipActive(user)) return false
  if (['suspended', 'deleted'].includes(user.accountStatus)) return false
  return true
}

export function conversationMembers(db, conversation) {
  return (conversation?.participantIds || [])
    .map(id => (db.users || []).find(user => user.id === id))
    .filter(Boolean)
}

function conversationActivityAt(db, conversation) {
  const last = lastMessageAt(db, conversation.id)
  const updated = conversation?.updatedAt || ''
  return String(last) > String(updated) ? last : updated
}

export function conversationsFor(db, user) {
  return (db.conversations || [])
    .filter(c => c.institutionId === user.institutionId
      && Array.isArray(c.participantIds)
      && c.participantIds.includes(user.id)
      && !conversationHiddenFor(db, user.id, c.id))
    .sort((a, b) => String(conversationActivityAt(db, b)).localeCompare(String(conversationActivityAt(db, a))))
}

export function lastMessageAt(db, conversationId) {
  const messages = (db.messages || []).filter(m => m.conversationId === conversationId)
  return messages.length ? messages[messages.length - 1].createdAt : ''
}

export function messagesFor(db, user, conversationId) {
  const conversation = db.conversations.find(
    c => c.id === conversationId && c.institutionId === user.institutionId && c.participantIds.includes(user.id)
  )
  if (!conversation) return []
  return (db.messages || [])
    .filter(m => m.conversationId === conversationId
      && m.institutionId === user.institutionId
      && !messageHiddenFor(db, user.id, m.id))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
}

export function unreadCount(db, user, conversationId) {
  return messagesFor(db, user, conversationId).filter(m => !(m.readBy || []).includes(user.id)).length
}

export function createConversation(db, actor, { title, participantIds, type = null } = {}) {
  if (!can(actor, 'conversations.write')) return { ok: false, error: 'forbidden' }
  const unique = Array.from(new Set([actor.id, ...(participantIds || [])]))
  if (unique.length < 2) return { ok: false, error: 'participants' }
  const members = unique.map(id => (db.users || []).find(user => user.id === id))
  if (members.some(member => !member)) return { ok: false, error: 'participants' }
  if (members.some(member => !eligibleConversationMember(member, actor.institutionId))) {
    return { ok: false, error: 'forbidden' }
  }
  const conversationType = type === 'group' || type === 'direct'
    ? type
    : (unique.length === 2 ? 'direct' : 'group')
  if (conversationType === 'direct' && unique.length !== 2) return { ok: false, error: 'participants' }
  if (conversationType === 'group' && unique.length < 3) return { ok: false, error: 'participants' }
  const other = members.find(member => member.id !== actor.id)
  const cleanTitle = String(title || '').trim()
  if (conversationType === 'group' && !cleanTitle) return { ok: false, error: 'required' }
  const conversation = {
    id: uid('conv'),
    institutionId: actor.institutionId,
    title: cleanTitle || other?.name || 'Conversation',
    type: conversationType,
    participantIds: unique,
    createdBy: actor.id,
    createdAt: nowISO(),
    updatedAt: nowISO()
  }
  db.conversations.push(conversation)
  // Creating a conversation that had been hidden for the actor brings it back
  // for that user only; other participants are unaffected.
  db.conversationHides = (db.conversationHides || []).filter(item =>
    !(item.conversationId === conversation.id && item.userId === actor.id)
  )
  pushAudit(db, actor, {
    institutionId: actor.institutionId,
    action: 'create',
    entity: 'conversation',
    entityId: conversation.id,
    newValue: { title: conversation.title, type: conversationType, participants: unique }
  })
  return { ok: true, conversation }
}

export const MESSAGE_ATTACHMENT_KINDS = Object.freeze(['image', 'video', 'audio'])
export const MESSAGE_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024

function normalizeMessageAttachment(attachment) {
  if (!attachment) return { ok: true, attachment: null }
  const kind = attachment.kind
  const mimeType = String(attachment.mimeType || '').trim().toLowerCase()
  const fileName = String(attachment.fileName || '').trim()
  const size = Number(attachment.size) || 0
  const storagePath = attachment.storagePath || null
  const dataUrl = typeof attachment.dataUrl === 'string' && attachment.dataUrl.startsWith('data:') ? attachment.dataUrl : null
  if (!MESSAGE_ATTACHMENT_KINDS.includes(kind)) return { ok: false }
  if (!mimeType.startsWith(`${kind}/`) && !(kind === 'audio' && mimeType.startsWith('audio/'))) return { ok: false }
  if (!fileName || size <= 0 || size > MESSAGE_ATTACHMENT_MAX_BYTES) return { ok: false }
  if (!storagePath && !dataUrl) return { ok: false }
  return {
    ok: true,
    attachment: {
      kind,
      storagePath,
      fileName,
      mimeType,
      size,
      ...(dataUrl ? { dataUrl } : {})
    }
  }
}

export function sendMessage(db, actor, conversationId, body, attachment = null) {
  if (!can(actor, 'conversations.write')) return { ok: false, error: 'forbidden' }
  const conversation = db.conversations.find(
    c => c.id === conversationId && c.institutionId === actor.institutionId && c.participantIds.includes(actor.id)
  )
  if (!conversation) return { ok: false, error: 'forbidden' }
  const text = String(body || '').trim()
  const normalized = normalizeMessageAttachment(attachment)
  if (!normalized.ok) return { ok: false, error: 'attachment' }
  if (!text && !normalized.attachment) return { ok: false, error: 'required' }
  const createdAt = nowISO()
  const att = normalized.attachment
  const message = {
    id: uid('msg'),
    conversationId,
    institutionId: actor.institutionId,
    senderId: actor.id,
    senderName: actor.name,
    body: text,
    ...(att ? {
      attachmentKind: att.kind,
      attachmentPath: att.storagePath || null,
      attachmentName: att.fileName,
      attachmentMimeType: att.mimeType,
      attachmentSize: att.size,
      ...(att.dataUrl ? { attachmentDataUrl: att.dataUrl } : {})
    } : {}),
    createdAt,
    editedAt: null,
    readBy: [actor.id]
  }
  db.messages.push(message)
  // conversation.updated_at is maintained by the database trigger on message
  // insert; the client never needs UPDATE on the conversations row.
  pushAudit(db, actor, {
    institutionId: conversation.institutionId,
    action: 'send_message',
    entity: 'conversation',
    entityId: conversation.id,
    // Message text is private; audit only the non-content metadata.
    newValue: { messageId: message.id, createdAt: message.createdAt }
  })
  return { ok: true, message }
}

/**
 * Editing is intentionally restricted to the original sender and to the
 * message body. Sender, timestamp, conversation and read receipts cannot be
 * rewritten. The edited_at marker is persisted so every participant sees the
 * "edited" status.
 */
export function editMessage(db, actor, messageId, body) {
  if (!can(actor, 'conversations.write')) return { ok: false, error: 'forbidden' }
  const message = (db.messages || []).find(item => item.id === messageId)
  if (!message || message.institutionId !== actor.institutionId) return { ok: false, error: 'notfound' }
  const conversation = (db.conversations || []).find(item =>
    item.id === message.conversationId
    && item.institutionId === actor.institutionId
    && item.participantIds.includes(actor.id)
  )
  if (!conversation) return { ok: false, error: 'forbidden' }
  if (message.senderId !== actor.id) return { ok: false, error: 'forbidden' }
  const text = String(body || '').trim()
  if (!text) return { ok: false, error: 'required' }
  if (text === message.body) return { ok: true, message, unchanged: true }
  const previousBody = message.body
  message.body = text
  message.editedAt = nowISO()
  // An edit is conversation activity: bump updatedAt so the conversation
  // re-sorts to the top. In Supabase mode the DB trigger maintains the same
  // column; the adapter excludes it from client updates (see changedPairs).
  conversation.updatedAt = message.editedAt
  pushAudit(db, actor, {
    institutionId: message.institutionId,
    action: 'edit_message',
    entity: 'message',
    entityId: message.id,
    // Never persist private message text in the audit trail.
    oldValue: { length: previousBody.length },
    newValue: { length: text.length, editedAt: message.editedAt }
  })
  return { ok: true, message }
}

/** Delete-for-me only: the row stays intact for every other participant. */
export function deleteMessageForUser(db, user, messageId) {
  const message = (db.messages || []).find(item => item.id === messageId)
  if (!message || message.institutionId !== user.institutionId) return { ok: false, error: 'notfound' }
  const conversation = (db.conversations || []).find(item =>
    item.id === message.conversationId
    && item.institutionId === user.institutionId
    && item.participantIds.includes(user.id)
  )
  if (!conversation) return { ok: false, error: 'forbidden' }
  db.messageHides = Array.isArray(db.messageHides) ? db.messageHides : []
  if (!messageHiddenFor(db, user.id, messageId)) {
    db.messageHides.push({
      id: uid('msghide'),
      messageId,
      conversationId: message.conversationId,
      institutionId: message.institutionId,
      userId: user.id,
      hiddenAt: nowISO()
    })
  }
  pushAudit(db, user, {
    institutionId: message.institutionId,
    action: 'hide_message_for_me',
    entity: 'message',
    entityId: messageId,
    newValue: { userId: user.id }
  })
  return { ok: true }
}

/** Delete-for-me only: other participants keep the conversation untouched. */
export function deleteConversationForUser(db, user, conversationId) {
  const conversation = (db.conversations || []).find(item =>
    item.id === conversationId
    && item.institutionId === user.institutionId
    && item.participantIds.includes(user.id)
  )
  if (!conversation) return { ok: false, error: 'notfound' }
  db.conversationHides = Array.isArray(db.conversationHides) ? db.conversationHides : []
  if (!conversationHiddenFor(db, user.id, conversationId)) {
    db.conversationHides.push({
      id: uid('convhide'),
      conversationId,
      institutionId: conversation.institutionId,
      userId: user.id,
      hiddenAt: nowISO()
    })
  }
  pushAudit(db, user, {
    institutionId: conversation.institutionId,
    action: 'hide_conversation_for_me',
    entity: 'conversation',
    entityId: conversationId,
    newValue: { userId: user.id }
  })
  return { ok: true }
}

export function markConversationRead(db, user, conversationId) {
  const messages = messagesFor(db, user, conversationId)
  let marked = 0
  for (const message of messages) {
    if (!message.readBy) message.readBy = []
    if (!message.readBy.includes(user.id)) {
      message.readBy.push(user.id)
      marked += 1
    }
  }
  if (marked > 0) {
    const conversation = (db.conversations || []).find(item => item.id === conversationId)
    pushAudit(db, user, {
      institutionId: conversation ? conversation.institutionId : null,
      action: 'conversation_read',
      entity: 'conversation',
      entityId: conversationId,
      newValue: { marked }
    })
  }
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Training program documents
// ---------------------------------------------------------------------------

export const PROGRAM_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]

function validateProgramFile(data) {
  if (!PROGRAM_TYPES.includes(data?.mimeType)) return { ok: false, error: 'type' }
  if (!data?.title || !data?.fileName || !data?.dataUrl) return { ok: false, error: 'required' }
  if (Number(data.size) > 8 * 1024 * 1024) return { ok: false, error: 'size' }
  return { ok: true }
}

export function addProgram(db, actor, data) {
  if (!can(actor, 'programs.write')) return { ok: false, error: 'forbidden' }
  const institutionId = assertInstitutionAccess(actor, data.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const file = validateProgramFile(data)
  if (!file.ok) return file
  if (data.trainingYearId) {
    const year = (db.trainingYears || []).find(item => item.id === data.trainingYearId && item.institutionId === institutionId)
    if (!year || year.archived || year.status !== 'active') return { ok: false, error: 'training_year' }
  }
  const program = {
    id: uid('prog'),
    institutionId,
    trainingYearId: data.trainingYearId || null,
    title: String(data.title).trim(),
    description: String(data.description || '').trim(),
    fileName: data.fileName,
    mimeType: data.mimeType,
    size: Number(data.size) || 0,
    dataUrl: data.dataUrl,
    version: 1,
    archived: false,
    uploadedBy: actor.id,
    uploadedByName: actor.name,
    uploadedAt: nowISO()
  }
  db.programs.push(program)
  pushAudit(db, actor, { institutionId, action: 'upload', entity: 'training_program', entityId: program.id, newValue: { title: program.title, fileName: program.fileName } })
  return { ok: true, program }
}

/**
 * Replace a program by creating a new version and archiving the previous row.
 * No file or historical record is removed; final retention is an owner decision.
 */
export function replaceProgram(db, actor, programId, fileData) {
  if (!can(actor, 'programs.write')) return { ok: false, error: 'forbidden' }
  const existing = (db.programs || []).find(item => item.id === programId)
  if (!existing) return { ok: false, error: 'notfound' }
  const institutionId = assertInstitutionAccess(actor, existing.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  if (existing.archived) return { ok: false, error: 'archived' }
  const file = validateProgramFile(fileData)
  if (!file.ok) return file
  const replacement = {
    id: uid('prog'),
    institutionId,
    trainingYearId: existing.trainingYearId || null,
    title: String(fileData.title || existing.title).trim(),
    description: String(fileData.description ?? existing.description ?? '').trim(),
    fileName: fileData.fileName,
    mimeType: fileData.mimeType,
    size: Number(fileData.size) || 0,
    dataUrl: fileData.dataUrl,
    version: (Number(existing.version) || 1) + 1,
    archived: false,
    replacesId: existing.id,
    uploadedBy: actor.id,
    uploadedByName: actor.name,
    uploadedAt: nowISO()
  }
  existing.archived = true
  existing.archivedAt = nowISO()
  existing.archivedBy = actor.id
  existing.replacedBy = replacement.id
  db.programs.push(replacement)
  pushAudit(db, actor, {
    institutionId,
    action: 'replace_program',
    entity: 'training_program',
    entityId: replacement.id,
    oldValue: { id: existing.id, version: existing.version, fileName: existing.fileName },
    newValue: { id: replacement.id, version: replacement.version, fileName: replacement.fileName }
  })
  return { ok: true, program: replacement }
}

/** Safe program "deletion": reversible archive only, never a hard delete. */
export function archiveProgram(db, actor, programId) {
  if (!can(actor, 'programs.write')) return { ok: false, error: 'forbidden' }
  const program = (db.programs || []).find(item => item.id === programId)
  if (!program) return { ok: false, error: 'notfound' }
  const institutionId = assertInstitutionAccess(actor, program.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  if (program.archived) return { ok: false, error: 'archived' }
  const oldValue = { archived: Boolean(program.archived) }
  program.archived = true
  program.archivedAt = nowISO()
  program.archivedBy = actor.id
  pushAudit(db, actor, {
    institutionId,
    action: 'archive',
    entity: 'training_program',
    entityId: program.id,
    oldValue,
    newValue: { archived: true }
  })
  return { ok: true }
}

/**
 * Confirmed permanent program deletion. The program configuration/file is
 * removed from active use, while its metadata and lineage are retained in a
 * dedicated historical archive and the append-only audit log.
 */
export function permanentlyDeleteProgram(db, actor, programId, options = {}) {
  const role = normalizeRole(actor?.role)
  if (!['director', 'admin'].includes(role) || !can(actor, 'programs.write')) {
    return { ok: false, error: 'forbidden' }
  }
  if (options.confirmation !== 'PERMANENT_DELETE') return { ok: false, error: 'confirmation' }
  const index = (db.programs || []).findIndex(item => item.id === programId)
  if (index < 0) return { ok: false, error: 'notfound' }
  const program = db.programs[index]
  const institutionId = assertInstitutionAccess(actor, program.institutionId)
  if (!institutionId) return { ok: false, error: 'forbidden' }
  const affectedFiles = [program.fileName, program.fileNameFr].filter(Boolean)
  db.programHistoryArchives.push({
    id: uid('program-archive'),
    programId: program.id,
    institutionId,
    trainingYearId: program.trainingYearId || null,
    version: program.version || 1,
    programType: program.programType || program.type || null,
    fileName: program.fileName || null,
    replacesId: program.replacesId || null,
    replacedBy: program.replacedBy || null,
    deletedBy: actor.id,
    deletedAt: nowISO(),
    reason: String(options.reason || '').trim() || null
  })
  db.programs.splice(index, 1)
  pushAudit(db, actor, {
    institutionId,
    action: 'permanent_delete',
    entity: 'training_program',
    entityId: program.id,
    oldValue: { version: program.version || 1, affectedFiles },
    newValue: { archivedMetadata: true }
  })
  return { ok: true, affectedFiles, archiveCount: db.programHistoryArchives.length }
}

// ---------------------------------------------------------------------------
// Institution / section / user administration
// ---------------------------------------------------------------------------

export function addSection(db, actor, name) {
  if (!can(actor, 'sections.write')) return { ok: false, error: 'forbidden' }
  const value = String(name || '').trim()
  if (!value) return { ok: false, error: 'required' }
  const duplicate = db.sections.some(
    s => s.institutionId === actor.institutionId && s.nameAr.toLowerCase() === value.toLowerCase()
  )
  if (duplicate) return { ok: false, error: 'duplicate' }
  const section = {
    id: uid('sec'),
    institutionId: actor.institutionId,
    nameAr: value,
    nameFr: value,
    nameEn: value,
    createdAt: nowISO()
  }
  db.sections.push(section)
  pushAudit(db, actor, { institutionId: actor.institutionId, action: 'create', entity: 'section', entityId: section.id, newValue: section })
  return { ok: true, section }
}

/**
 * Backward-compatible helper. It no longer creates an active account: it sends
 * an email invitation, which is accepted into `pending` membership first.
 */
export async function addUser(db, actor, data) {
  const result = await createInvitation(db, actor, data)
  if (!result.ok) {
    if (result.error === 'duplicate_account') return { ok: false, error: 'duplicate' }
    return result
  }
  const { email, name, role } = result.invitation
  return { ok: true, pending: { email, name, role }, invitation: result.invitation, token: result.token }
}

/** Compatibility wrapper: invite, accept, and leave the member pending. */
export async function createUser(db, actor, data) {
  const invitation = await addUser(db, actor, data)
  if (!invitation.ok) return invitation
  const accepted = await acceptInvitation(db, invitation.token, { password: data.password, name: data.name })
  if (!accepted.ok) return accepted
  return { ok: true, user: accepted.user, invitation: accepted.invitation }
}

export function usersForInstitution(db, institutionId) {
  if (!institutionId) return []
  const participantIds = new Set(
    (db.conversations || [])
      .filter(conversation => conversation.institutionId === institutionId)
      .flatMap(conversation => conversation.participantIds || [])
  )
  return (db.users || []).filter(u => {
    if (u.institutionId === institutionId || u.conversationInstitutionId === institutionId) return true
    // Include institution-role users explicitly granted access to this
    // institution in snapshot data, but never treat the Platform Owner as an
    // institution member.
    if (normalizeRole(u.role) === 'platform_owner') return false
    if (Array.isArray(u.institutionAccess) && u.institutionAccess.includes(institutionId)) return true
    // Fallback for snapshots where a peer's membership row is not visible to
    // this caller (coach without users.write): an existing participant of an
    // institution conversation is a known member of that institution. The
    // role/status checks in eligibleConversationMember still apply.
    return participantIds.has(u.id)
  })
}

/**
 * Conversation participant pickers may only offer active institution members.
 * Pending/rejected/suspended/deleted accounts and the read-only Platform Owner
 * are never valid conversation participants.
 */
export function activeUsersForInstitution(db, institutionId) {
  return usersForInstitution(db, institutionId).filter(u =>
    eligibleConversationMember(u, institutionId)
  )
}

const INSTITUTION_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const MAX_LOGO_BYTES = 2 * 1024 * 1024

// ---------------------------------------------------------------------------
// Platform institution creation
//
// The Platform Owner may register an institution even when the table is empty. The
// permission is platform-scoped, so no institution scope or override is needed
// here. The creator receives an explicit access row for the NEW institution
// only; existing institutions remain accessible only when explicitly granted.
// The same validation is shared by the local domain path and the Supabase
// adapter so both modes enforce identical rules.
// ---------------------------------------------------------------------------

const INSTITUTION_CODE_RE = /^[A-Z0-9][A-Z0-9._-]{1,39}$/

/** Validate and build an institution record without mutating the database. */
export function prepareInstitution(db, actor, data = {}) {
  if (!isPlatformOwner(actor) || !can(actor, 'platform.institutions.write')) {
    return { ok: false, error: 'forbidden' }
  }
  const nameAr = String(data.nameAr ?? data.name ?? '').trim()
  const nameFr = String(data.nameFr ?? '').trim()
  const nameEn = String(data.nameEn ?? '').trim()
  const code = String(data.code ?? '').trim().toUpperCase()

  if (!nameAr || !code) return { ok: false, error: 'required' }
  if ([nameAr, nameFr, nameEn].some(value => value.length > 120)) return { ok: false, error: 'length' }
  if (!INSTITUTION_CODE_RE.test(code)) return { ok: false, error: 'code' }
  if ((db?.institutions || []).some(item => String(item.code || '').trim().toUpperCase() === code)) {
    return { ok: false, error: 'duplicate' }
  }

  const now = nowISO()
  return {
    ok: true,
    institution: {
      id: uid('inst'),
      code,
      nameAr,
      nameFr,
      nameEn,
      createdAt: now,
      createdBy: actor.id || null,
      updatedAt: now
    }
  }
}

/** Create an institution and grant the creator explicit access to it only. */
export function createInstitution(db, actor, data = {}) {
  const prepared = prepareInstitution(db, actor, data)
  if (!prepared.ok) return prepared
  const institution = prepared.institution

  db.institutions = Array.isArray(db.institutions) ? db.institutions : []
  db.institutions.push(institution)

  const target = (db.users || []).find(item => item.id === actor.id && item.role === 'platform_owner')
  if (target) {
    target.institutionAccess = [...new Set([
      ...(Array.isArray(target.institutionAccess) ? target.institutionAccess : []),
      institution.id
    ])]
  }

  pushAudit(db, actor, {
    institutionId: null,
    action: 'create',
    entity: 'institution',
    entityId: institution.id,
    newValue: { code: institution.code, nameAr: institution.nameAr }
  })
  return { ok: true, institution, user: target || null }
}

/** Institution logo is institution-scoped and separate from the global app icon. */
export function setInstitutionLogo(db, actor, institutionId, fileData) {
  // Logo management is an institutional write. Platform Owner visibility does
  // not grant platform.institutions.write over another institution's identity.
  if (!can(actor, 'institutions.write')) return { ok: false, error: 'forbidden' }
  const scopedId = assertInstitutionAccess(actor, institutionId)
  if (!scopedId) return { ok: false, error: 'forbidden' }
  const institution = institutionById(db, scopedId)
  if (!institution) return { ok: false, error: 'notfound' }
  if (!INSTITUTION_LOGO_TYPES.includes(fileData?.mimeType)) return { ok: false, error: 'type' }
  if (Number(fileData.size) > MAX_LOGO_BYTES) return { ok: false, error: 'size' }
  if (typeof fileData.dataUrl !== 'string' || !fileData.dataUrl.startsWith('data:image/')) {
    return { ok: false, error: 'required' }
  }
  const old = institution.logo || null
  const logo = {
    dataUrl: fileData.dataUrl,
    mimeType: fileData.mimeType,
    size: Number(fileData.size) || 0,
    fileName: fileData.fileName || null,
    uploadedBy: actor.id,
    uploadedByName: actor.name,
    uploadedAt: nowISO()
  }
  institution.logo = logo
  institution.logoHistory = Array.isArray(institution.logoHistory) ? institution.logoHistory : []
  if (old) institution.logoHistory.push(old)
  pushAudit(db, actor, {
    institutionId: scopedId,
    action: old ? 'replace_logo' : 'upload_logo',
    entity: 'institution',
    entityId: scopedId,
    newValue: { mimeType: logo.mimeType, size: logo.size }
  })
  return { ok: true, institution }
}

/** Explicit Platform Owner access only; never auto-grants all institutions. */
export function updateUserInstitutionAccess(db, actor, userId, institutionIds) {
  if (!can(actor, 'platform.users.write')) return { ok: false, error: 'forbidden' }
  const target = (db.users || []).find(user => user.id === userId)
  if (!target || target.role !== 'platform_owner') return { ok: false, error: 'notfound' }
  if (!Array.isArray(institutionIds)) return { ok: false, error: 'required' }
  const known = new Set((db.institutions || []).map(item => item.id))
  if (institutionIds.some(id => !known.has(id))) return { ok: false, error: 'institution' }
  const oldValue = { institutionAccess: [...(target.institutionAccess || [])] }
  target.institutionAccess = [...new Set(institutionIds)]
  pushAudit(db, actor, {
    institutionId: null,
    action: 'update',
    entity: 'user',
    entityId: target.id,
    oldValue,
    newValue: { institutionAccess: [...target.institutionAccess] }
  })
  return { ok: true, user: target }
}

/**
 * platform_owner and director only. A director is restricted to their own
 * institution; admin and coach always fail closed.
 */
function canManageYear(actor, institutionId, override = null) {
  if (!actor || !institutionId) return false
  if (!isMembershipActive(actor)) return false
  if (!canAccessInstitution(actor, institutionId, override)) return false
  // Platform Owner access is intentionally read-only: even with a selected
  // institution it cannot archive or delete training years.
  const role = normalizeRole(actor.role)
  return role === 'director' && !isPlatformOwner(actor)
}

const YEAR_AUDIT_ENTITIES = new Set([
  'student', 'students', 'student_note', 'student_notes', 'test_result', 'results',
  'result_status_history', 'attendance', 'sessions', 'hooper',
  'measurement', 'measurements', 'rehab_handled', 'test_cancellations',
  'coach_notebook', 'training_program', 'programs'
])

/**
 * Collect every student-linked row for a year. The returned `remove()`
 * deletes exactly those rows from the draft snapshot, including the audit rows
 * that carry student payloads. Institutional data is never included.
 */
function collectYearCleanup(db, yearId) {
  const students = (db.students || []).filter(item => item.trainingYearId === yearId)
  const studentIds = new Set(students.map(item => item.id))
  const results = (db.results || []).filter(item =>
    item.trainingYearId === yearId || studentIds.has(item.studentId))
  const resultIds = new Set(results.map(item => item.id))
  const attendance = (db.attendance || []).filter(item =>
    item.trainingYearId === yearId || studentIds.has(item.studentId))
  const attendanceIds = new Set(attendance.map(item => item.id))
  const sessions = (db.sessions || []).filter(item => item.trainingYearId === yearId)
  const sessionIds = new Set(sessions.map(item => item.id))
  const hooper = (db.hooper || []).filter(item =>
    item.trainingYearId === yearId || studentIds.has(item.studentId))
  const hooperIds = new Set(hooper.map(item => item.id))
  const measurements = (db.measurements || []).filter(item =>
    item.trainingYearId === yearId || studentIds.has(item.studentId))
  const measurementIds = new Set(measurements.map(item => item.id))
  const notes = (db.notes || []).filter(item => studentIds.has(item.studentId))
  const noteIds = new Set(notes.map(item => item.id))
  const rehab = (db.rehabHandled || []).filter(item => studentIds.has(item.studentId))
  const rehabIds = new Set(rehab.map(item => item.id))
  const cancellations = (db.testCancellations || []).filter(item => item.trainingYearId === yearId)
  const cancellationIds = new Set(cancellations.map(item => item.id))
  const notebook = (db.coachNotebook || []).filter(item => studentIds.has(item.studentId))
  const notebookIds = new Set(notebook.map(item => item.id))
  const history = (db.resultStatusHistory || []).filter(item =>
    resultIds.has(item.resultId) || studentIds.has(item.studentId))
  const historyIds = new Set(history.map(item => item.id))
  const programs = (db.programs || []).filter(item => item.trainingYearId === yearId)
  const programIds = new Set(programs.map(item => item.id))
  const programArchives = (db.programHistoryArchives || []).filter(item =>
    item.trainingYearId === yearId || programIds.has(item.programId))

  const auditEntityIds = new Set([
    ...studentIds, ...resultIds, ...attendanceIds, ...sessionIds,
    ...hooperIds, ...measurementIds, ...noteIds, ...rehabIds,
    ...cancellationIds, ...notebookIds, ...historyIds, ...programIds
  ])
  const auditEntries = (db.audit || []).filter(entry => {
    if (entry.entity === 'training_year' && entry.entityId === yearId) return false
    if (entry.entity === 'test_result' && entry.entityId === yearId) return true
    return YEAR_AUDIT_ENTITIES.has(entry.entity) && auditEntityIds.has(entry.entityId)
  })
  const auditIds = new Set(auditEntries.map(item => item.id))

  const counts = {
    students: students.length,
    results: results.length,
    resultStatusHistory: history.length,
    attendance: attendance.length,
    sessions: sessions.length,
    hooper: hooper.length,
    measurements: measurements.length,
    notes: notes.length,
    rehabHandled: rehab.length,
    testCancellations: cancellations.length,
    coachNotebook: notebook.length,
    programs: programs.length,
    programArchives: programArchives.length,
    auditEntries: auditEntries.length
  }

  const withoutIds = (rows, ids) => (rows || []).filter(item => !ids.has(item.id))
  const remove = () => {
    db.students = withoutIds(db.students, studentIds)
    db.results = withoutIds(db.results, resultIds)
    db.attendance = withoutIds(db.attendance, attendanceIds)
    db.sessions = withoutIds(db.sessions, sessionIds)
    db.hooper = withoutIds(db.hooper, hooperIds)
    db.measurements = withoutIds(db.measurements, measurementIds)
    db.notes = withoutIds(db.notes, noteIds)
    db.rehabHandled = withoutIds(db.rehabHandled, rehabIds)
    db.testCancellations = withoutIds(db.testCancellations, cancellationIds)
    db.coachNotebook = withoutIds(db.coachNotebook, notebookIds)
    db.resultStatusHistory = withoutIds(db.resultStatusHistory, historyIds)
    db.programs = withoutIds(db.programs, programIds)
    const archiveIds = new Set(programArchives.map(item => item.id))
    db.programHistoryArchives = withoutIds(db.programHistoryArchives, archiveIds)
    db.audit = withoutIds(db.audit, auditIds)
  }

  return { counts, remove }
}

/** Read-only aggregate counts; no student identifier or sports value. */
export function yearCleanupCounts(db, yearId) {
  return collectYearCleanup(db, yearId).counts
}

/** Deletion request after archive; platform_owner/director only. */
export function requestTrainingYearDeletion(db, actor, yearId, options = {}) {
  const opts = typeof options === 'string' ? { override: options } : (options || {})
  const year = (db.trainingYears || []).find(item => item.id === yearId)
  if (!year) return { ok: false, error: 'notfound' }
  if (!canManageYear(actor, year.institutionId, opts.override || null)) {
    return { ok: false, error: 'forbidden' }
  }
  if (year.status === 'active') return { ok: false, error: 'active_year' }
  if (!year.archived) return { ok: false, error: 'not_archived' }
  const oldValue = { deletionPending: Boolean(year.deletionPending) }
  year.deletionPending = true
  year.deletionRequestedBy = actor.id
  year.deletionRequestedAt = nowISO()
  pushAudit(db, actor, {
    institutionId: year.institutionId,
    action: 'request_deletion',
    entity: 'training_year',
    entityId: year.id,
    oldValue,
    newValue: { deletionPending: true }
  })
  return { ok: true, year }
}

/**
 * platform_owner/director permanent deletion of an archived year. Student data
 * was already removed by archiveTrainingYear; any retention archive row for
 * this year is removed so no copy survives.
 */
export function permanentlyDeleteTrainingYear(db, actor, yearId, options = {}) {
  const opts = typeof options === 'string' ? { override: options } : (options || {})
  if (opts.confirmation !== 'PERMANENT_DELETE') return { ok: false, error: 'confirmation' }
  const year = (db.trainingYears || []).find(item => item.id === yearId)
  if (!year) return { ok: false, error: 'notfound' }
  if (!canManageYear(actor, year.institutionId, opts.override || null)) {
    return { ok: false, error: 'forbidden' }
  }
  if (year.status === 'active') return { ok: false, error: 'active_year' }
  if (!year.archived || !year.deletionPending) return { ok: false, error: 'deletion_not_requested' }

  const cleanup = collectYearCleanup(db, yearId)
  const counts = year.archiveCounts && Object.keys(year.archiveCounts).length
    ? year.archiveCounts
    : cleanup.counts
  cleanup.remove()

  const archiveRowsRemoved = (db.yearHistoryArchives || [])
    .filter(item => item.deletedYearId === yearId).length
  db.yearHistoryArchives = (db.yearHistoryArchives || [])
    .filter(item => item.deletedYearId !== yearId)

  const index = db.trainingYears.findIndex(item => item.id === yearId)
  if (index >= 0) db.trainingYears.splice(index, 1)

  pushAudit(db, actor, {
    institutionId: year.institutionId,
    action: 'permanent_delete',
    entity: 'training_year',
    entityId: year.id,
    oldValue: { label: year.label, status: year.status },
    newValue: {
      label: year.label,
      counts,
      removedNow: cleanup.counts,
      reason: String(opts.reason || '').trim(),
      archiveRowsRemoved,
      archiveCopyRetained: false
    }
  })
  return {
    ok: true,
    relatedRecordCounts: counts,
    removedNow: cleanup.counts,
    archiveRowsRemoved,
    yearId,
    label: year.label
  }
}

export function supabaseConfigured() {
  try {
    const env = import.meta && import.meta.env ? import.meta.env : {}
    return Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY)
  } catch {
    return false
  }
}

/**
 * Honest runtime status. Configuration variables alone never prove an
 * authenticated Supabase connection; no such connection is established here.
 */
export function backendStatus() {
  const configured = supabaseConfigured()
  return Object.freeze({
    mode: configured ? 'configured_unverified' : 'local_demo',
    configured,
    authenticated: false,
    connected: false,
    labelKey: configured ? 'settings.backendConfigured' : 'settings.backendLocalDemo'
  })
}
