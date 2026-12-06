import React, { lazy, Suspense, useMemo, useState } from 'react'
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  CalendarCheck,
  ClipboardCheck,
  ClipboardList,
  Dumbbell,
  FileText,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  NotebookPen,
  Ruler,
  ScrollText,
  Settings,
  ShieldCheck,
  TrendingUp,
  Users,
  X
} from 'lucide-react'
import {
  useApp
} from './context/AppContext.jsx'
import {
  can,
  conversationsFor,
  institutionName,
  unreadCount
} from './lib/db.js'
import {
  LANGUAGES
} from './lib/i18n.js'
import {
  Spinner,
  ToastHost
} from './components/ui.jsx'

import LoginPage from './pages/LoginPage.jsx'
import AwaitingApprovalPage from './pages/AwaitingApprovalPage.jsx'
import NotFoundPage from './pages/NotFoundPage.jsx'

// Route-level code splitting keeps the initial login shell small. Every page is
// still permission-gated by the same domain checks; lazy loading only changes
// when its JavaScript is fetched.
const DashboardPage = lazy(() => import('./pages/DashboardPage.jsx'))
const PlatformOwnerDashboard = lazy(() => import('./pages/PlatformOwnerDashboard.jsx'))
const StudentsPage = lazy(() => import('./pages/StudentsPage.jsx'))
const StudentDetailPage = lazy(() => import('./pages/StudentDetailPage.jsx'))
const AttendancePage = lazy(() => import('./pages/AttendancePage.jsx'))
const SessionsPage = lazy(() => import('./pages/SessionsPage.jsx'))
const TestsPage = lazy(() => import('./pages/TestsPage.jsx'))
const ResultsPage = lazy(() => import('./pages/ResultsPage.jsx'))
const BulkEntryPage = lazy(() => import('./pages/BulkEntryPage.jsx'))
const BarmePage = lazy(() => import('./pages/BarmePage.jsx'))
const AnalysisPage = lazy(() => import('./pages/AnalysisPage.jsx'))
const YearsPage = lazy(() => import('./pages/YearsPage.jsx'))
const HooperPage = lazy(() => import('./pages/HooperPage.jsx'))
const MeasurementsPage = lazy(() => import('./pages/MeasurementsPage.jsx'))
const ConversationsPage = lazy(() => import('./pages/ConversationsPage.jsx'))
const ProgramsPage = lazy(() => import('./pages/ProgramsPage.jsx'))
const ReportsPage = lazy(() => import('./pages/ReportsPage.jsx'))
const AuditPage = lazy(() => import('./pages/AuditPage.jsx'))
const SettingsPage = lazy(() => import('./pages/SettingsPage.jsx'))
const PlatformInvitationsPage = lazy(() => import('./pages/PlatformInvitationsPage.jsx'))
const NotebookPage = lazy(() => import('./pages/NotebookPage.jsx'))

function ComparisonRoute() {
  return <AnalysisPage initialSection="comparison" />
}

// `visible` is a UI concern only; every mutation is independently checked in
// the domain layer and must also be enforced by database policies in Supabase.
const NAV_GROUPS = [
  {
    label: null,
    items: [
      { page: 'dashboard', label: 'nav.dashboard', icon: LayoutDashboard },
      { page: 'students', label: 'nav.students', icon: Users, visible: (user, scope) => Boolean(scope.institutionId) }
    ]
  },
  {
    label: 'nav.performance',
    items: [
      { page: 'tests', label: 'nav.tests', icon: Dumbbell, visible: (user, scope) => Boolean(scope.institutionId) },
      { page: 'results', label: 'nav.results', icon: TrendingUp, visible: (user, scope) => Boolean(scope.institutionId) },
      { page: 'analysis', label: 'nav.analysis', icon: BarChart3, visible: (user, scope) => Boolean(scope.institutionId) },
      { page: 'comparison', label: 'nav.comparison', icon: ArrowLeftRight, visible: (user, scope) => Boolean(scope.institutionId) },
      { page: 'bulk', label: 'nav.bulk', icon: ClipboardList, visible: (user, scope) => can(user, 'bulk.write') && Boolean(scope.institutionId) },
      { page: 'barme', label: 'nav.barme', icon: ScrollText, visible: (user, scope) => Boolean(scope.institutionId) },
      { page: 'hooper', label: 'nav.hooper', icon: HeartPulse, visible: (user, scope) => Boolean(scope.institutionId) },
      { page: 'measurements', label: 'nav.measurements', icon: Ruler, visible: (user, scope) => Boolean(scope.institutionId) },
      { page: 'reports', label: 'nav.reports', icon: FileText, visible: (user, scope) => can(user, 'reports.view') && Boolean(scope.institutionId) }
    ]
  },
  {
    label: 'nav.administration',
    items: [
      { page: 'attendance', label: 'nav.attendance', icon: ClipboardCheck, visible: (user, scope) => Boolean(scope.institutionId) },
      { page: 'sessions', label: 'nav.sessions', icon: CalendarCheck, visible: (user, scope) => Boolean(scope.institutionId) },
      { page: 'years', label: 'nav.years', icon: CalendarCheck, visible: (user, scope) => can(user, 'years.view') && Boolean(scope.institutionId) },
      { page: 'programs', label: 'nav.programs', icon: BookOpen, visible: (user, scope) => Boolean(scope.institutionId) },
      { page: 'audit', label: 'nav.audit', icon: ShieldCheck, visible: (user, scope) => can(user, 'platform.audit.read') || (Boolean(scope.institutionId) && can(user, 'audit.read')) }
    ]
  },
  {
    label: 'nav.communication',
    items: [
      { page: 'conversations', label: 'nav.conversations', icon: MessageSquare, visible: (user, scope) => Boolean(scope.institutionId) && can(user, 'conversations.write') },
      { page: 'notebook', label: 'notebook.nav', icon: NotebookPen, visible: user => can(user, 'notebook.write') },
      { page: 'platformInvitations', label: 'invitations.platformTitle', icon: Mail, visible: user => user.role === 'platform_owner' },
      { page: 'settings', label: 'nav.settings', icon: Settings, visible: (user, scope) => user.role === 'platform_owner' || (Boolean(scope.institutionId) && user.role !== 'coach') }
    ]
  }
]

const PAGES = {
  dashboard: DashboardPage,
  students: StudentsPage,
  student: StudentDetailPage,
  attendance: AttendancePage,
  sessions: SessionsPage,
  tests: TestsPage,
  results: ResultsPage,
  analysis: AnalysisPage,
  comparison: ComparisonRoute,
  bulk: BulkEntryPage,
  barme: BarmePage,
  years: YearsPage,
  hooper: HooperPage,
  measurements: MeasurementsPage,
  conversations: ConversationsPage,
  programs: ProgramsPage,
  reports: ReportsPage,
  audit: AuditPage,
  settings: SettingsPage,
  platformInvitations: PlatformInvitationsPage,
  notebook: NotebookPage
}

export default function App() {
  const {
    ready, user, membershipStatus, db, t, lang, setLang, logout, navigate, route, institution,
    institutionId, visibleInstitutions, canAccessInstitution, setInstitutionOverride,
    toasts, dismissToast
  } = useApp()
  const [menuOpen, setMenuOpen] = useState(false)
  const scope = useMemo(
    () => ({ institutionId, visibleInstitutions, canAccessInstitution }),
    [institutionId, visibleInstitutions, canAccessInstitution]
  )

  const unread = useMemo(() => {
    if (!db || !user) return 0
    return conversationsFor(db, user).reduce((sum, conversation) => sum + unreadCount(db, user, conversation.id), 0)
  }, [db, user])

  const allowedPages = useMemo(() => {
    if (!user) return new Set()
    const pages = NAV_GROUPS.flatMap(group => group.items.filter(item => !item.visible || item.visible(user, scope)).map(item => item.page))
    pages.push('dashboard', 'student')
    return new Set(pages)
  }, [user, scope])

  if (!ready) {
    return <div className="boot-screen"><Spinner label={t('common.loading')} /></div>
  }

  if (!user) {
    return (
      <>
        <LoginPage />
        <ToastHost toasts={toasts} onDismiss={dismissToast} />
      </>
    )
  }

  if (membershipStatus !== 'active') {
    return (
      <>
        <AwaitingApprovalPage />
        <ToastHost toasts={toasts} onDismiss={dismissToast} />
      </>
    )
  }

  const safePage = allowedPages.has(route.page) ? route.page : 'dashboard'
  const Page = safePage === 'dashboard' && user.role === 'platform_owner'
    ? PlatformOwnerDashboard
    : (PAGES[safePage] || DashboardPage)
  // A genuinely unknown route must not silently open the dashboard.
  const isUnknownPage = route.page !== 'dashboard'
    && !Object.prototype.hasOwnProperty.call(PAGES, route.page)
  const visibleNavGroups = NAV_GROUPS
    .map(group => ({ ...group, items: group.items.filter(item => !item.visible || item.visible(user, scope)) }))
    .filter(group => group.items.length > 0)

  const go = page => {
    navigate(page)
    setMenuOpen(false)
  }

  return (
    <div className={`app-shell ${menuOpen ? 'menu-open' : ''}`}>
      <aside className="sidebar" id="app-sidebar">
        <div className="sidebar-brand">
          <span className="brand-mark small"><img src="/icon-192.png" alt="" aria-hidden="true" className="brand-mark-img" /></span>
          <div>
            <strong>{t('app.name')}</strong>
            <small>{t('app.tagline')}</small>
          </div>
          <button className="icon-btn sidebar-close" onClick={() => setMenuOpen(false)} aria-label="close"><X size={18} /></button>
        </div>

        <nav className="sidebar-nav">
          {visibleNavGroups.map((group, index) => (
            <div key={index} className="nav-group">
              {group.label ? <span className="nav-group-label">{t(group.label)}</span> : null}
              {group.items.map(item => {
                const Icon = item.icon
                const active = safePage === item.page || (item.page === 'students' && safePage === 'student')
                return (
                  <button
                    key={item.page}
                    className={`nav-item ${active ? 'active' : ''}`}
                    onClick={() => go(item.page)}
                  >
                    <Icon size={18} />
                    <span>{t(item.label)}</span>
                    {item.page === 'conversations' && unread > 0 ? <em className="nav-badge">{unread}</em> : null}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="institution-chip">
            <Building2 size={16} />
            <div>
              <small>{t('app.institution')}</small>
              <strong>{institutionName(institution, lang)}</strong>
            </div>
          </div>
        </div>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setMenuOpen(true)} aria-label="menu" aria-expanded={menuOpen} aria-controls="app-sidebar"><Menu size={20} /></button>
          <div className="topbar-title">
            <span>{t(`nav.${safePage === 'student' ? 'students' : safePage}`)}</span>
          </div>
          <div className="topbar-actions">
            {user.role === 'platform_owner' && visibleInstitutions.length > 0 ? (
              <label className="institution-switch-wrap" title={t('platform.chooseInstitution')}>
                <Building2 size={15} />
                <select
                  className="institution-switch"
                  value={institutionId || ''}
                  aria-label={t('platform.chooseInstitution')}
                  onChange={event => {
                    const nextId = event.target.value || null
                    setInstitutionOverride(nextId)
                    if (nextId) navigate('students')
                    else navigate('dashboard')
                  }}
                >
                  <option value="">{t('platform.chooseInstitution')}</option>
                  {visibleInstitutions.map(item => (
                    <option key={item.id} value={item.id}>{institutionName(item, lang)}{item.code ? ` · ${item.code}` : ''}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className="lang-switch" role="group" aria-label={t('app.language')}>
              {LANGUAGES.map(item => (
                <button
                  key={item.code}
                  className={lang === item.code ? 'active' : ''}
                  onClick={() => setLang(item.code)}
                >
                  {item.code.toUpperCase()}
                </button>
              ))}
            </div>
            <div className="user-chip">
              <span className="avatar small">{user.name.slice(0, 1)}</span>
              <div>
                <strong>{user.name}</strong>
                <small>{t(`role.${user.role}`)}</small>
              </div>
            </div>
            <button className="icon-btn" onClick={logout} title={t('common.logout')}><LogOut size={18} /></button>
          </div>
        </header>

        <main className="content">
          {isUnknownPage ? <NotFoundPage /> : (
            <Suspense fallback={<div className="page"><Spinner label={t('common.loading')} /></div>}>
              <Page />
            </Suspense>
          )}
        </main>

        <footer className="app-footer">
          <span>{t('app.name')} · {t('app.tagline')}</span>
          <span>{t('settings.version')} 2.0</span>
        </footer>
      </div>

      {menuOpen ? <button className="sidebar-scrim" onClick={() => setMenuOpen(false)} aria-label="close" /> : null}
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}
