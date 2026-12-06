import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  SESSION_KEY,
  acceptInvitation as acceptInvitationDomain,
  activeTrainingYear,
  archiveTrainingYear as archiveTrainingYearDomain,
  authenticate,
  can,
  canAccessInstitution,
  cancelInvitation as cancelInvitationDomain,
  createInvitation as createInvitationDomain,
  createInstitution as createInstitutionDomain,
  createSession,
  ensureSeeded,
  institutionIdFor,
  isPlatformOwner,
  loadDB,
  permanentlyDeleteTrainingYear as permanentlyDeleteTrainingYearDomain,
  readSession,
  rejectMembership as rejectMembershipDomain,
  requestTrainingYearDeletion as requestTrainingYearDeletionDomain,
  resendInvitation as resendInvitationDomain,
  approveMembership as approveMembershipDomain,
  saveDB,
  visibleInstitutionIds,
  yearCleanupCounts as yearCleanupCountsDomain
} from '../lib/db.js'
import {
  dirFor,
  makeT
} from '../lib/i18n.js'
import {
  getBackendStatus,
  getSupabase,
  isProductionConfigurationError,
  isSupabaseMode,
  verifyConfig
} from '../lib/supabaseClient.js'
import {
  createInstitutionRemote,
  loadSnapshot,
  persistMutations
} from '../lib/supabase/dbAdapter.js'
import {
  acceptExistingSessionInvitation,
  onAuthStateChange,
  resolveInvitationSession,
  signInWithPassword,
  signOut as supabaseSignOut,
  acceptInvitationWithSession
} from '../lib/supabase/authService.js'
import {
  resendInvitationEmail,
  sendInvitationEmail
} from '../lib/supabase/invitationService.js'
import {
  manageAccount as manageAccountRemote
} from '../lib/supabase/accountService.js'
import {
  createRepositories
} from '../lib/supabase/repositories.js'

const AppContext = createContext(null)

function clone(value) {
  if (typeof structuredClone === 'function') return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function parseHash() {
  const raw = typeof window !== 'undefined' ? window.location.hash.replace(/^#\/?/, '') : ''
  if (!raw) return { page: 'dashboard', id: null }
  const [page, id] = raw.split('/')
  return { page: page || 'dashboard', id: id || null }
}

const SAFE_REMOTE_CODE = /^[A-Za-z0-9_.:-]{1,120}$/

function remoteError(error, fallbackCode) {
  const raw = String(error?.code || error?.error || fallbackCode || 'request_failed')
  const code = SAFE_REMOTE_CODE.test(raw) ? raw : fallbackCode
  const source = error?.source === 'edge' || error?.source === 'supabase' ? error.source : 'unknown'
  const status = Number.isInteger(error?.status) ? error.status : null
  return {
    ok: false,
    error: code,
    code,
    source,
    ...(status === null ? {} : { status }),
    // Only a stable code reaches the UI; raw Supabase/Edge details stay in logs.
    message: code
  }
}

export function AppProvider({ children }) {
  const [db, setDb] = useState(null)
  const [user, setUser] = useState(null)
  const [backend, setBackend] = useState(() => verifyConfig())
  const [lang, setLangState] = useState(() => {
    try {
      return localStorage.getItem('ps_lang') || 'ar'
    } catch {
      return 'ar'
    }
  })
  const [institutionOverride, setInstitutionOverrideState] = useState(null)
  const [selectedYearId, setSelectedYearId] = useState(null)
  const [route, setRoute] = useState(parseHash)
  const [toasts, setToasts] = useState([])
  const [ready, setReady] = useState(false)
  const [institutionLoadError, setInstitutionLoadError] = useState(null)
  const [invitationEmail, setInvitationEmail] = useState('')
  const [invitationError, setInvitationError] = useState('')
  const toastId = useRef(0)
  const refreshRef = useRef(null)
  const institutionOverrideRef = useRef(null)
  const poScopeLoadedRef = useRef(undefined)

  const setInstitutionOverride = useCallback(value => {
    const next = value || null
    institutionOverrideRef.current = next
    setInstitutionOverrideState(next)
  }, [])

  const refresh = useCallback(async () => {
    if (isProductionConfigurationError()) {
      setDb(null)
      setUser(null)
      setBackend({ ...verifyConfig(), mode: 'configuration_error', labelKey: 'settings.backendError', error: 'supabase_configuration_required' })
      setInstitutionLoadError('supabase_configuration_required')
      return null
    }
    if (isSupabaseMode()) {
      try {
        const snapshot = await loadSnapshot({ institutionId: institutionOverrideRef.current })
        setDb(snapshot.db)
        setUser(snapshot.user)
        setBackend(snapshot.status)
        setInstitutionLoadError(null)
        return snapshot.db
      } catch (error) {
        console.error('Supabase snapshot refresh failed:', error)
        setInstitutionLoadError(error?.code || error?.message || 'snapshot_load_failed')
        setBackend(current => ({
          ...verifyConfig(),
          ...current,
          connected: false,
          mode: 'supabase_error',
          labelKey: 'settings.backendError',
          error: error?.message || String(error)
        }))
        return null
      }
    }
    const fresh = loadDB()
    if (fresh) setDb(fresh)
    setInstitutionLoadError(null)
    return fresh
  }, [])
  refreshRef.current = refresh

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        if (isProductionConfigurationError()) {
          setDb(null)
          setUser(null)
          setBackend({ ...verifyConfig(), mode: 'configuration_error', labelKey: 'settings.backendError', error: 'supabase_configuration_required' })
          setInstitutionLoadError('supabase_configuration_required')
        } else if (isSupabaseMode()) {
         
const inviteParam = new URLSearchParams(window.location.search).get('invite')
let snapshot = null

if (inviteParam) {
  // Consume the Auth callback returned by the invitation e-mail (implicit hash
  // tokens, or token_hash when the project template uses it) before showing the
  // password form. Do not redeem the application invitation silently here: the
  // recipient first chooses a password, then LoginPage calls accept_invitation.
  try {
    const invitationSession = await resolveInvitationSession(getSupabase())
    if (!cancelled && invitationSession?.user?.email) {
      setInvitationEmail(invitationSession.user.email)
    }
  } catch (error) {
    if (!cancelled) setInvitationError(error?.code || 'invitation_session_required')
  }
  snapshot = null
} else {
  snapshot = await loadSnapshot({
    institutionId: institutionOverrideRef.current
  })
}

if (cancelled) return

if (snapshot) {
  setDb(snapshot.db)
  setUser(snapshot.user)
  setBackend(snapshot.status)
  setInstitutionLoadError(null)
}

        } else {
          // Local demo mode: seed the browser database on first launch and
          // restore a still-valid session. Without this bootstrap the login
          // screen has a null database on a fresh browser and cannot
          // authenticate any demo account.
          const seeded = await ensureSeeded()
          if (cancelled) return
          setDb(seeded)
          setBackend(verifyConfig())
          setInstitutionLoadError(null)
          try {
            const restored = readSession(localStorage.getItem(SESSION_KEY), seeded.users || [])
            if (!cancelled) setUser(restored)
          } catch {
            /* storage may be unavailable; stay logged out */
          }
        }
      } catch (error) {
        console.error('Application bootstrap failed:', error)
        if (!cancelled) {
          setInstitutionLoadError(error?.code || error?.message || 'bootstrap_failed')
          setBackend({
            ...verifyConfig(),
            connected: false,
            mode: 'startup_error',
            labelKey: 'settings.backendError',
            error: error?.message || String(error)
          })
        }
      } finally {
        if (!cancelled) setReady(true)
      }
    })()

    let unsubscribe = null
    if (isSupabaseMode()) {
      try {
        unsubscribe = onAuthStateChange(() => {
          const pendingInvite = new URLSearchParams(window.location.search).get('invite')
          if (!cancelled && !pendingInvite && refreshRef.current) refreshRef.current().catch(error => console.error('Auth refresh failed:', error))
        })
      } catch (error) {
        console.error('Auth listener unavailable:', error)
      }
    }
    return () => {
      cancelled = true
      if (unsubscribe) unsubscribe()
    }
  }, [])

  useEffect(() => {
    const onHash = () => setRoute(parseHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem('ps_lang', lang)
    } catch {
      /* UI preference only */
    }
    document.documentElement.lang = lang
    document.documentElement.dir = dirFor(lang)
  }, [lang])

  const setLang = useCallback(code => setLangState(code), [])
  const t = useMemo(() => makeT(lang), [lang])

  const toast = useCallback((message, tone = 'success') => {
    const id = ++toastId.current
    setToasts(current => [...current, { id, message, tone }])
    setTimeout(() => {
      setToasts(current => current.filter(item => item.id !== id))
    }, 4200)
  }, [])

  const dismissToast = useCallback(id => {
    setToasts(current => current.filter(item => item.id !== id))
  }, [])

  const navigate = useCallback((page, id = null) => {
    const target = id ? `#/${page}/${id}` : `#/${page}`
    if (window.location.hash !== target) window.location.hash = target
    setRoute({ page, id })
  }, [])

  const login = useCallback(async (email, password) => {
    if (isProductionConfigurationError()) return { ok: false, error: 'supabase_configuration_required' }
    if (isSupabaseMode()) {
      try {
        await signInWithPassword(email, password)
        const snapshot = await loadSnapshot({ institutionId: institutionOverrideRef.current })
        const active = snapshot.user?.membershipStatus === 'active'
        setDb(snapshot.db)
        setUser(snapshot.user)
        setBackend(snapshot.status)
        setInstitutionOverride(null)
        setSelectedYearId(null)
        navigate(active ? 'dashboard' : 'awaiting-approval')
        return { ok: true, user: snapshot.user }
      } catch (error) {
        return remoteError(error, 'auth_failed')
      }
    }
    const current = loadDB() || db
    const found = await authenticate(current, email, password)
    if (!found) return { ok: false }
    try {
      localStorage.setItem(SESSION_KEY, createSession(found.id))
    } catch {
      /* ignore */
    }
    setUser(found)
    setInstitutionOverride(null)
    setSelectedYearId(null)
    navigate(found.membershipStatus === 'active' ? 'dashboard' : 'awaiting-approval')
    return { ok: true, user: found }
  }, [db, navigate])

  /** Accept a secure invitation token and activate membership immediately. */
  const acceptInvitation = useCallback(async (token, password, email) => {
    if (isProductionConfigurationError()) return { ok: false, error: 'supabase_configuration_required' }
    if (!token) return { ok: false, error: 'token' }
    if (isSupabaseMode()) {
      try {
        const result = email
          ? await acceptInvitationWithSession(email, password, token)
          : await acceptExistingSessionInvitation(token, password)
        if (result?.needsInvitationSession) return { ok: false, error: 'invitation_session_required' }
        if (result?.email) setInvitationEmail(result.email)
        setInvitationError('')
        try {
          const cleanUrl = new URL(window.location.href)
          if (cleanUrl.searchParams.has('invite')) {
            cleanUrl.searchParams.delete('invite')
            window.history.replaceState({}, document.title, `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`)
          }
        } catch { /* optional */ }
        // The RPC and my_context verification above have already confirmed the
        // active membership. A snapshot failure is therefore a load problem,
        // not an acceptance failure: tell the recipient clearly and keep retry
        // safe instead of misreporting an invalid invitation.
        let snapshot
        try {
          snapshot = await loadSnapshot({ institutionId: institutionOverrideRef.current })
        } catch (error) {
          console.error('Invitation accepted but snapshot load failed:', error)
          return { ok: false, error: 'invitation_accepted_reload_failed' }
        }
        setDb(snapshot.db)
        setUser(snapshot.user)
        setBackend(snapshot.status)
        setInstitutionOverride(null)
        setSelectedYearId(null)
        navigate(snapshot.user?.membershipStatus === 'active' ? 'dashboard' : 'awaiting-approval')
        return { ok: true, user: snapshot.user }
      } catch (error) {
        return remoteError(error, 'invitation_invalid')
      }
    }
    const current = loadDB() || db
    if (!current) return { ok: false, error: 'not_ready' }
    const draft = clone(current)
    const result = await acceptInvitationDomain(draft, token, { password })
    if (!result.ok) return result
    saveDB(draft)
    setDb(draft)
    try {
      localStorage.setItem(SESSION_KEY, createSession(result.user.id))
    } catch {
      /* ignore */
    }
    setUser(result.user)
    setInstitutionOverride(null)
    setSelectedYearId(null)
    navigate(result.user?.membershipStatus === 'active' ? 'dashboard' : 'awaiting-approval')
    return result
  }, [db, navigate])

  const logout = useCallback(async () => {
    if (isSupabaseMode()) {
      try {
        await supabaseSignOut()
      } catch (error) {
        console.error('Supabase sign-out failed:', error)
      }
      const snapshot = await loadSnapshot({ institutionId: institutionOverrideRef.current }).catch(() => ({ db: null, user: null, status: verifyConfig() }))
      setDb(snapshot.db)
      setUser(null)
      setBackend(snapshot.status)
    } else {
      try {
        localStorage.removeItem(SESSION_KEY)
      } catch {
        /* ignore */
      }
      setUser(null)
    }
    setInstitutionOverride(null)
    setSelectedYearId(null)
    navigate('dashboard')
  }, [navigate])

  /**
   * Apply a domain mutation to a clone, persist through the active adapter,
   * and publish the authoritative snapshot. No local write happens in
   * Supabase mode.
   */
  const mutate = useCallback(async mutator => {
    if (isProductionConfigurationError()) return { ok: false, error: 'supabase_configuration_required' }
    const current = isSupabaseMode() ? db : (loadDB() || db)
    if (!current) return { ok: false, error: 'not_ready' }
    const draft = clone(current)
    const result = await mutator(draft, user)
    if (result && result.ok === false) return result
    try {
      if (isSupabaseMode()) {
        const snapshot = await persistMutations(draft, current, { institutionId: institutionOverrideRef.current })
        setDb(snapshot.db)
        setUser(snapshot.user)
        setBackend(snapshot.status)
      } else {
        saveDB(draft)
        setDb(draft)
      }
      return result === undefined ? { ok: true } : result
    } catch (error) {
      console.error('Persistence failed:', error)
      // Cross-table persistence is a compensated saga, not one DB transaction:
      // the adapter rolls back completed domains best-effort and flags any
      // irreversible remainder. Reload the authoritative snapshot either way
      // so the UI never keeps showing the un-persisted draft as truth.
      if (isSupabaseMode()) {
        try { await refresh() } catch { /* refresh() already records the load error */ }
      }
      return remoteError(error, error?.partial ? 'storage_partial' : 'storage')
    }
  }, [db, user])

  /**
   * Platform-only institution registration. Works with an empty institution
   * table: no institution scope or override is required to create the first
   * institution. The creator is granted access to the new institution only.
   */
  const createInstitution = useCallback(async data => {
    if (isProductionConfigurationError()) return { ok: false, error: 'supabase_configuration_required' }
    if (isSupabaseMode()) {
      try {
        const institution = await createInstitutionRemote(db, user, data)
        institutionOverrideRef.current = institution.id
        poScopeLoadedRef.current = institution.id
        const snapshot = await loadSnapshot({ institutionId: institution.id })
        if (snapshot.db) setDb(snapshot.db)
        if (snapshot.user) setUser(snapshot.user)
        setBackend(snapshot.status)
        setInstitutionOverride(institution.id)
        setSelectedYearId(null)
        return { ok: true, institution }
      } catch (error) {
        return remoteError(error, 'institution_create_failed')
      }
    }
    const result = await mutate((draft, actor) => createInstitutionDomain(draft, actor, data))
    if (result.ok) {
      if (result.user) setUser({ ...user, ...result.user })
      setInstitutionOverride(result.institution.id)
      setSelectedYearId(null)
    }
    return result
  }, [db, user, mutate])

  const sendInvitation = useCallback(async data => {
    if (isSupabaseMode()) {
      try {
        const response = await sendInvitationEmail(data)
        const emailSent = response.emailSent === true
        let refreshFailed = false
        try {
          // refresh() resolves to null when the snapshot could not be reloaded.
          refreshFailed = (await refresh()) === null
        } catch (refreshError) {
          refreshFailed = true
          console.error('Invitation snapshot refresh failed:', refreshError)
        }
        return {
          ok: true,
          invitationCreated: true,
          token: response.token || null,
          invitationId: response.invitationId || null,
          emailSent,
          emailDelivery: emailSent ? 'confirmed' : 'unconfirmed',
          refreshFailed,
          message: response.message || null
        }
      } catch (error) {
        return remoteError(error, 'invite_failed')
      }
    }
    const local = await mutate((draft, actor) => createInvitationDomain(draft, actor, data))
    if (local?.ok === false) return local
    return {
      ...(local || {}),
      ok: true,
      invitationCreated: true,
      emailSent: false,
      emailDelivery: 'manual',
      refreshFailed: false
    }
  }, [mutate, refresh])

  const manageInvitation = useCallback(async (action, id, reason = '') => {
    if (isSupabaseMode()) {
      try {
        const client = getSupabase()
        const repos = createRepositories(client)
        if (action === 'resend') {
          const response = await resendInvitationEmail(id)
          await refresh()
          return {
            ok: true,
            token: response.token || null,
            emailSent: Boolean(response.emailSent)
          }
        }
        if (action === 'cancel') {
          await repos.cancelInvitation(id, reason)
          await refresh()
          return { ok: true }
        }
        if (action === 'approve') {
          await repos.approveMembership(id)
          await refresh()
          return { ok: true }
        }
        if (action === 'reject') {
          await repos.rejectMembership(id, reason || 'Membership rejected')
          await refresh()
          return { ok: true }
        }
        return { ok: false, error: 'unsupported_action' }
      } catch (error) {
        return remoteError(error, 'invitation_action_failed')
      }
    }
    return mutate((draft, actor) => {
      if (action === 'approve') return approveMembershipDomain(draft, actor, id)
      if (action === 'reject') return rejectMembershipDomain(draft, actor, id)
      if (action === 'resend') return resendInvitationDomain(draft, actor, id)
      return cancelInvitationDomain(draft, actor, id)
    })
  }, [mutate, refresh])

  const manageAccount = useCallback(async (userId, action, reason = '') => {
    if (!isSupabaseMode()) return { ok: false, error: 'remote_required' }
    try {
      const result = await manageAccountRemote({ userId, action, reason })
      await refresh()
      return { ok: true, ...result }
    } catch (error) {
      return remoteError(error, 'account_action_failed')
    }
  }, [refresh])

  /**
   * Year archive/deletion is destructive and must not pass through the generic
   * snapshot adapter. In Supabase mode it uses the audited, permission-checked
   * RPCs; in local demo mode it uses the matching domain functions.
   */
  const manageYear = useCallback(async (action, yearId, options = {}) => {
    if (isProductionConfigurationError()) return { ok: false, error: 'supabase_configuration_required' }
    if (!yearId) return { ok: false, error: 'notfound' }
    if (isSupabaseMode()) {
      try {
        const client = getSupabase()
        const repos = createRepositories(client)
        if (action === 'counts') {
          const counts = await repos.yearCleanupCounts(yearId)
          return { ok: true, counts: counts || {} }
        }
        let result = null
        if (action === 'archive' || action === 'permanentlyDelete') {
          const targetYear = (db?.trainingYears || []).find(item => item.id === yearId)
          if (!targetYear) return { ok: false, error: 'notfound' }
          if (targetYear.status === 'active') return { ok: false, error: 'active_year' }
          if (action === 'permanentlyDelete' && (!targetYear.archived || !targetYear.deletionPending)) {
            return { ok: false, error: 'deletion_not_requested' }
          }
          // Remove year-linked private documents through the Storage API before
          // the database cleanup deletes their metadata. General institution
          // programs (training_year_id IS NULL) are deliberately preserved.
          await repos.yearCleanupCounts(yearId)
          const paths = await repos.yearProgramStoragePaths(yearId)
          await repos.removeProgramStorageFiles(paths)
          if (action === 'archive') {
            result = await repos.archiveTrainingYear(yearId, options.reason || '')
          } else {
            result = await repos.permanentlyDeleteYear(yearId, options.confirmation, options.reason || '')
          }
        } else if (action === 'requestDeletion') {
          result = await repos.requestYearDeletion(yearId)
        } else {
          return { ok: false, error: 'unsupported_action' }
        }
        const fresh = await refresh()
        return { ok: true, ...(result || {}), refreshFailed: fresh === null }
      } catch (error) {
        return remoteError(error, 'year_action_failed')
      }
    }
    if (action === 'counts') {
      if (!db) return { ok: false, error: 'not_ready' }
      return { ok: true, counts: yearCleanupCountsDomain(db, yearId) }
    }
    return mutate((draft, actor) => {
      if (action === 'archive') {
        return archiveTrainingYearDomain(draft, actor, yearId, { reason: options.reason })
      }
      if (action === 'requestDeletion') {
        return requestTrainingYearDeletionDomain(draft, actor, yearId)
      }
      if (action === 'permanentlyDelete') {
        return permanentlyDeleteTrainingYearDomain(draft, actor, yearId, {
          confirmation: options.confirmation,
          reason: options.reason
        })
      }
      return { ok: false, error: 'unsupported_action' }
    })
  }, [db, mutate, refresh])

  const institutionId = user ? institutionIdFor(user, institutionOverride) : null
  const institution = db && institutionId ? db.institutions.find(i => i.id === institutionId) : null
  const defaultYear = db && institutionId ? activeTrainingYear(db, institutionId) : null
  const effectiveYearId = selectedYearId || defaultYear?.id || null
  const visibleInstitutions = useMemo(() => {
    if (!db) return []
    const institutions = db.institutions || []
    return visibleInstitutionIds(user, institutions)
      .map(id => institutions.find(i => i.id === id))
      .filter(Boolean)
  }, [db, user])

  useEffect(() => {
    if (!db || !isPlatformOwner(user)) return
    const known = (db.institutions || []).map(item => item.id).filter(Boolean)
    const current = Array.isArray(user.knownInstitutionIds) ? user.knownInstitutionIds : []
    const same = known.length === current.length && known.every(id => current.includes(id))
    if (!same) setUser(currentUser => (currentUser ? { ...currentUser, knownInstitutionIds: known } : currentUser))
  }, [db, user])

  useEffect(() => {
    if (!ready || !isSupabaseMode()) return
    if (user?.role !== 'platform_owner') {
      poScopeLoadedRef.current = undefined
      return
    }
    const scope = institutionOverride || null
    if (poScopeLoadedRef.current === scope) return
    const firstLoad = poScopeLoadedRef.current === undefined
    poScopeLoadedRef.current = scope
    if (firstLoad) return
    refreshRef.current?.()?.catch(error => console.error('PO scope refresh failed:', error))
  }, [institutionOverride, ready, user?.role])

  const value = useMemo(() => ({
    ready,
    db,
    user,
    membershipStatus: user?.membershipStatus || null,
    isPendingMember: Boolean(user && user.membershipStatus === 'pending'),
    isRejectedMember: Boolean(user && user.membershipStatus === 'rejected' && !['suspended', 'deleted'].includes(user.accountStatus)),
    isSuspendedAccount: Boolean(user && user.accountStatus === 'suspended'),
    isDeletedAccount: Boolean(user && user.accountStatus === 'deleted'),
    lang,
    dir: dirFor(lang),
    t,
    setLang,
    login,
    acceptInvitation,
    logout,
    navigate,
    route,
    institutionId,
    institution,
    institutionOverride,
    setInstitutionOverride,
    visibleInstitutions,
    institutionLoadError,
    selectedYearId: effectiveYearId,
    setSelectedYearId,
    canAccessInstitution: id => canAccessInstitution(user, id, institutionOverride),
    mutate,
    createInstitution,
    refresh,
    sendInvitation,
    manageInvitation,
    manageAccount,
    manageYear,
    toast,
    toasts,
    dismissToast,
    canDo: action => can(user, action),
    backendStatus: backend,
    supabase: backend,
    supabaseClient: isSupabaseMode() ? getSupabase() : null,
    invitationEmail,
    invitationError
  }), [
    ready, db, user, lang, t, setLang, login, acceptInvitation, logout, navigate, route,
    institutionId, institution, institutionOverride, visibleInstitutions, institutionLoadError,
    effectiveYearId, mutate, createInstitution, refresh, sendInvitation, manageInvitation, manageAccount, manageYear,
    toast, toasts, dismissToast, backend, invitationEmail, invitationError
  ])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp() {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used inside AppProvider')
  return context
}
