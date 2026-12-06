import React, { useEffect, useState } from 'react'
import {
  Building2,
  Database,
  Globe2,
  Mail,
  Plus,
  RotateCcw,
  ShieldCheck,
  UserPlus,
  Users
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  DEMO_PASSWORD,
  addSection,
  canInviteRole,
  institutionName,
  invitationsForActor,
  resetDemoData,
  sectionName,
  setInstitutionLogo,
  updateUserInstitutionAccess,
  usersForInstitution
} from '../lib/db.js'
import {
  LANGUAGES
} from '../lib/i18n.js'
import {
  changePassword
} from '../lib/supabase/authService.js'
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Input,
  PageHeader,
  Select
} from '../components/ui.jsx'

const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const MAX_LOGO_SIZE = 2 * 1024 * 1024

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

function logoMimeFor(file) {
  if (LOGO_TYPES.includes(String(file.type || '').toLowerCase())) return String(file.type).toLowerCase()
  const name = String(file.name || '').toLowerCase()
  if (name.endsWith('.png')) return 'image/png'
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg'
  if (name.endsWith('.webp')) return 'image/webp'
  return ''
}

export default function SettingsPage() {
  const {
    db, user, institutionId, institution, lang, setLang, t, mutate, refresh, navigate,
    createInstitution,
    toast, canDo, backendStatus, institutionOverride, setInstitutionOverride,
    visibleInstitutions, institutionLoadError, sendInvitation, manageInvitation, manageAccount, supabaseClient
  } = useApp()
  const [sectionNameValue, setSectionNameValue] = useState('')
  const [institutionForm, setInstitutionForm] = useState({ code: '', nameAr: '', nameFr: '', nameEn: '' })
  const [institutionError, setInstitutionError] = useState('')
  const [institutionBusy, setInstitutionBusy] = useState(false)
  const [logoFile, setLogoFile] = useState(null)
  const [logoPreview, setLogoPreview] = useState(null)
  const [logoError, setLogoError] = useState('')
  const [logoBusy, setLogoBusy] = useState(false)
  const [accessUserId, setAccessUserId] = useState(user.id)
  const [accessInstitutionIds, setAccessInstitutionIds] = useState(user.institutionAccess || [])
  const [accessError, setAccessError] = useState('')
  const [inviteForm, setInviteForm] = useState({
    name: '', email: '', role: 'coach', institutionId: institutionId || ''
  })
  const [inviteError, setInviteError] = useState('')
  const [inviteToken, setInviteToken] = useState('')
  const [inviteBusy, setInviteBusy] = useState(false)
  const [inviteEmailConfirmed, setInviteEmailConfirmed] = useState(false)
  const [passwordForm, setPasswordForm] = useState({ newPassword: '', confirmPassword: '' })
  const [passwordError, setPasswordError] = useState('')
  const [passwordSuccess, setPasswordSuccess] = useState('')
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [avatarFile, setAvatarFile] = useState(null)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarError, setAvatarError] = useState('')

  // The Platform Owner may have explicitly granted access to several institutions. Keep the selected
  // institution valid as the database snapshot changes (including after a
  // newly-created institution is loaded).
  useEffect(() => {
    setAccessUserId(user.id)
    setAccessInstitutionIds(user.institutionAccess || [])
  }, [user.id, user.institutionAccess])

  useEffect(() => {
    if (user.role !== 'platform_owner') return
    const availableIds = new Set(visibleInstitutions.map(item => item.id))
    setInviteForm(current => {
      if (current.institutionId && availableIds.has(current.institutionId)) return current
      const preferredId = institutionId && availableIds.has(institutionId)
        ? institutionId
        : (visibleInstitutions[0]?.id || '')
      return { ...current, institutionId: preferredId }
    })
  }, [user.role, institutionId, visibleInstitutions])

  const changePasswordSubmit = async event => {
    event.preventDefault()
    setPasswordError('')
    setPasswordSuccess('')
    if (!passwordForm.newPassword || passwordForm.newPassword.length < 6) {
      setPasswordError(t('settings.passwordTooShort'))
      return
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordError(t('settings.passwordMismatch'))
      return
    }
    if (!isRemote) {
      setPasswordError(t('settings.passwordRemoteOnly'))
      return
    }
    setPasswordBusy(true)
    try {
      await changePassword(passwordForm.newPassword)
      setPasswordSuccess(t('settings.passwordChanged'))
      setPasswordForm({ newPassword: '', confirmPassword: '' })
    } catch (error) {
      console.error(error)
      setPasswordError(t('settings.passwordChangeFailed'))
    } finally {
      setPasswordBusy(false)
    }
  }

  const uploadAvatar = async event => {
    event.preventDefault()
    setAvatarError('')
    if (!avatarFile) {
      setAvatarError(t('errors.requiredFields'))
      return
    }
    const type = logoMimeFor(avatarFile)
    if (!type) {
      setAvatarError(t('settings.avatarInvalid'))
      return
    }
    if (avatarFile.size > MAX_LOGO_SIZE) {
      setAvatarError(t('settings.avatarTooLarge'))
      return
    }
    setAvatarBusy(true)
    try {
      if (supabaseClient) {
        if (!institutionId) throw new Error('institution_required')
        const safeName = String(avatarFile.name || 'avatar').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80)
        const objectPath = `${institutionId}/${user.id}/${Date.now()}-${safeName}`
        const { error: uploadError } = await supabaseClient.storage
          .from('avatars')
          .upload(objectPath, avatarFile, { contentType: type, upsert: false })
        if (uploadError) throw uploadError
        const { error: rpcError } = await supabaseClient.schema('app').rpc('set_my_avatar', { p_avatar_path: objectPath })
        if (rpcError) throw rpcError
        await refresh()
      } else {
        const dataUrl = await readAsDataUrl(avatarFile)
        const result = await mutate(draft => {
          const target = (draft.users || []).find(item => item.id === user.id)
          if (!target) return { ok: false, error: 'notfound' }
          target.avatarUrl = dataUrl
          target.avatarPath = null
          return { ok: true }
        })
        if (!result?.ok) throw new Error(result?.error || 'avatar_save_failed')
      }
      setAvatarFile(null)
      toast(t('settings.avatarSaved'))
    } catch (error) {
      console.error(error)
      setAvatarError(t('errors.generic'))
    } finally {
      setAvatarBusy(false)
    }
  }

  const sections = (db.sections || []).filter(s => s.institutionId === institutionId)
  const users = usersForInstitution(db, institutionId)
  const platformOwners = (db.users || []).filter(item => item.role === 'platform_owner')
  const invitations = invitationsForActor(db, user)
  const invitableRoles = ['director', 'admin', 'coach'].filter(role => canInviteRole(user, role, inviteForm.institutionId || institutionId))
  const canInvite = invitableRoles.length > 0
  // Logo management is an institutional write (Director only). The Platform
  // Owner has platform institution creation rights, not institutional writes.
  const canWriteLogo = Boolean(institutionId) && canDo('institutions.write')
  const canManageAccess = user.role === 'platform_owner' && canDo('platform.users.write') && !supabaseClient
  const backend = backendStatus || {}
  const isRemote = Boolean(supabaseClient)
  const statusLabelKey = backend.labelKey
    || (backend.mode === 'supabase_error' ? 'settings.backendError'
      : backend.mode === 'supabase_membership_inactive' ? 'settings.backendMembershipInactive'
        : backend.mode === 'supabase_unauthenticated' ? 'settings.backendSupabaseUnauth'
          : backend.mode === 'supabase_connected' ? 'settings.backendConnected'
            : backend.configured ? 'settings.backendConfigured' : 'settings.backendLocalDemo')
  const statusTone = backend.connected ? 'success' : backend.configured ? 'warning' : 'neutral'
  const logoUrl = logoPreview || institution?.logo?.dataUrl || institution?.logoDataUrl || institution?.logoUrl || null

  const submitInstitution = async event => {
    event.preventDefault()
    setInstitutionError('')
    setInstitutionBusy(true)
    try {
      const result = await createInstitution(institutionForm)
      if (!result.ok) {
        const code = String(result.error || '')
        setInstitutionError(t(
          code === 'forbidden' || code === '42501' ? 'errors.forbidden'
            : (code === 'duplicate' || code === '23505') ? 'settings.duplicate'
              : ['required', 'code', 'length', '22001', '22023', '23502'].includes(code) ? 'errors.requiredFields'
                : 'errors.generic'
        ))
        return
      }
      setInstitutionForm({ code: '', nameAr: '', nameFr: '', nameEn: '' })
      if (user.role === 'platform_owner' && result.institution?.id) {
        setInviteForm(current => ({ ...current, institutionId: result.institution.id }))
      }
      toast(t('settings.institutionCreated'))
    } finally {
      setInstitutionBusy(false)
    }
  }

  const addSectionRow = async event => {
    event.preventDefault()
    const result = await mutate((draft, actor) => addSection(draft, actor, sectionNameValue))
    if (result.ok) {
      setSectionNameValue('')
      toast(t('settings.added'))
    } else {
      toast(result.error === 'duplicate' ? t('settings.duplicate') : t('errors.forbidden'), 'error')
    }
  }

  const submitInvitation = async event => {
    event.preventDefault()
    if (inviteBusy) return
    const name = String(inviteForm.name || '').trim()
    const email = String(inviteForm.email || '').trim()
    const role = String(inviteForm.role || '')
    const institutionIdForInvite = inviteForm.institutionId || institutionId || null
    setInviteError('')
    setInviteToken('')
    setInviteEmailConfirmed(false)
    if (!name || !email || !invitableRoles.includes(role)) {
      setInviteError(t(!name ? 'errors.requiredFields' : !email ? 'invitations.emailRequired' : 'errors.forbidden'))
      return
    }
    setInviteBusy(true)
    try {
      const result = await sendInvitation({ name, email, role, institutionId: institutionIdForInvite })
      if (!result.ok) {
        const code = String(result.error || result.code || '')
        setInviteError(
          code === 'duplicate_account' || code === 'duplicate_invitation' ? t('settings.duplicate')
            : code === 'email' || code === 'invalid_email' ? t('invitations.emailRequired')
              : code === 'forbidden' || code === '42501' || code === 'membership_not_active' || code === 'authentication_required' ? t('errors.forbidden')
                : code === 'edge_network_error' || code === 'functions_url_missing' || code === 'backend_unavailable' ? t('settings.backendError')
                  : t('errors.generic')
        )
        return
      }
      const emailConfirmed = result.emailSent === true
      setInviteEmailConfirmed(emailConfirmed)
      setInviteToken(result.token || '')
      setInviteForm(current => ({ ...current, name: '', email: '' }))
      const messageKey = emailConfirmed
        ? (result.refreshFailed ? 'invitations.emailConfirmedRefreshPending' : 'invitations.emailConfirmed')
        : (result.refreshFailed ? 'invitations.createdRefreshPending' : 'invitations.createdEmailPending')
      toast(t(messageKey))
    } catch {
      setInviteError(t('errors.generic'))
    } finally {
      setInviteBusy(false)
    }
  }

  const accountAction = async (action, account) => {
    const label = action === 'delete' ? t('accounts.confirmDelete')
      : action === 'suspend' ? t('accounts.confirmSuspend') : t('accounts.confirmRestore')
    if (!window.confirm(`${label}\n${account.name || account.email}`)) return
    const reason = action === 'suspend' || action === 'delete'
      ? (window.prompt(t('accounts.reasonPrompt'), '') || '') : ''
    if ((action === 'suspend' || action === 'delete') && !reason.trim()) return
    const result = await manageAccount(account.id, action, reason.trim())
    if (!result.ok) {
      toast(t('errors.generic'), 'error')
      return
    }
    toast(t(action === 'delete' ? 'accounts.deleted' : action === 'suspend' ? 'accounts.suspended' : 'accounts.restored'))
  }

  const invitationAction = async (action, memberOrId) => {
    const id = typeof memberOrId === 'object'
      ? (memberOrId.membershipId || memberOrId.id)
      : memberOrId
    let reason = ''
    if (action === 'reject') {
      reason = window.prompt(t('invitations.rejectReason'), '') || ''
      if (!reason.trim()) return
    }
    const result = await manageInvitation(action, id, reason.trim())
    if (!result.ok) {
      toast(t(result.error === 'storage' ? 'settings.backendError' : 'errors.forbidden'), 'error')
    } else if (action === 'resend') {
      setInviteToken(result.token || '')
      setInviteEmailConfirmed(Boolean(result.emailSent))
      toast(t(result.emailSent ? 'invitations.emailConfirmed' : 'invitations.resendEmailPending'), result.emailSent ? 'success' : 'info')
    } else {
      toast(t('common.saved'))
    }
  }

  const uploadLogo = async event => {
    event.preventDefault()
    setLogoError('')
    if (!logoFile) {
      setLogoError(t('errors.requiredFields'))
      return
    }
    const type = logoMimeFor(logoFile)
    if (!type) {
      setLogoError(t('settings.logoInvalid'))
      return
    }
    if (logoFile.size > MAX_LOGO_SIZE) {
      setLogoError(t('settings.logoSize'))
      return
    }
    setLogoBusy(true)
    try {
      const dataUrl = await readAsDataUrl(logoFile)
      const result = await mutate((draft, actor) => setInstitutionLogo(draft, actor, institutionId, {
        fileName: logoFile.name,
        mimeType: type,
        size: logoFile.size,
        dataUrl
      }))
      if (result.ok) {
        const updated = result.institution || {}
        setLogoPreview(updated.logo?.dataUrl || updated.logoDataUrl || updated.logoUrl || dataUrl)
        setLogoFile(null)
        toast(t('common.saved'))
      } else if (result.error === 'size') {
        setLogoError(t('settings.logoSize'))
      } else if (result.error === 'type') {
        setLogoError(t('settings.logoInvalid'))
      } else {
        setLogoError(t(result.error === 'forbidden' ? 'errors.forbidden' : 'errors.generic'))
      }
    } catch (err) {
      console.error(err)
      setLogoError(t('errors.generic'))
    }
    setLogoBusy(false)
  }

  const selectedAccessTarget = platformOwners.find(item => item.id === accessUserId) || user
  const derivedAccessIds = new Set(Array.isArray(selectedAccessTarget?.createdInstitutionIds)
    ? selectedAccessTarget.createdInstitutionIds
    : (db.institutions || []).filter(item => item.created_by === selectedAccessTarget?.id).map(item => item.id))

  const grantAccess = async event => {
    event.preventDefault()
    setAccessError('')
    if (accessUserId !== user.id) {
      setAccessError(t('errors.forbidden'))
      return
    }
    const desired = new Set(accessInstitutionIds)
    // Created/owned institutions remain accessible through backend ownership rules;
    // never claim a checkbox revokes them.
    for (const id of derivedAccessIds) desired.add(id)

    if (supabaseClient) {
      try {
        const explicitCurrent = new Set(Array.isArray(user.explicitInstitutionAccess) ? user.explicitInstitutionAccess : (user.institutionAccess || []))
        for (const institutionItem of db.institutions || []) {
          const wasExplicit = explicitCurrent.has(institutionItem.id)
          const shouldGrant = desired.has(institutionItem.id)
          if (wasExplicit === shouldGrant) continue
          // Skip no-op revokes for derived-only access.
          if (!shouldGrant && derivedAccessIds.has(institutionItem.id) && !wasExplicit) continue
          const { error } = await supabaseClient.schema('app').rpc('platform_owner_set_institution_access', {
            p_institution_id: institutionItem.id,
            p_granted: shouldGrant
          })
          if (error) throw error
        }
        await refresh()
        toast(t('common.saved'))
      } catch (error) {
        console.error('Platform Owner institution access update failed:', error)
        setAccessError(t('errors.forbidden'))
      }
      return
    }
    const result = await mutate((draft, actor) => updateUserInstitutionAccess(
      draft, actor, accessUserId, Array.from(desired)
    ))
    if (result.ok) {
      await refresh()
      toast(t('common.saved'))
    } else {
      const errorKey = {
        forbidden: 'errors.forbidden',
        notfound: 'errors.notFound',
        required: 'errors.requiredFields'
      }[result.error] || 'errors.generic'
      setAccessError(t(errorKey))
    }
  }

  const reset = async () => {
    if (!window.confirm(t('settings.resetConfirm'))) return
    await resetDemoData()
    refresh()
    toast(t('settings.resetDone'))
  }

  const decisions = [
    'settings.ownerDecision1', 'settings.ownerDecision2', 'settings.ownerDecision3',
    'settings.ownerDecision4', 'settings.ownerDecision5', 'settings.ownerDecision6'
  ]

  return (
    <div className="page">
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />

      {canDo('platform.institutions.write') ? (
        <Card title={t('settings.createInstitution')} subtitle={t('settings.createInstitutionHelp')}>
          <form className="form-grid" onSubmit={submitInstitution}>
            <Field label={t('settings.institutionCode')} required>
              <Input
                value={institutionForm.code}
                onChange={e => setInstitutionForm({ ...institutionForm, code: e.target.value })}
                placeholder="MAIN"
                required
              />
            </Field>
            <Field label={t('settings.institutionName')} required>
              <Input
                value={institutionForm.nameAr}
                onChange={e => setInstitutionForm({ ...institutionForm, nameAr: e.target.value })}
                required
              />
            </Field>
            <Field label={t('settings.institutionNameFr')}>
              <Input
                value={institutionForm.nameFr}
                onChange={e => setInstitutionForm({ ...institutionForm, nameFr: e.target.value })}
              />
            </Field>
            <Field label={t('settings.institutionNameEn')}>
              <Input
                value={institutionForm.nameEn}
                onChange={e => setInstitutionForm({ ...institutionForm, nameEn: e.target.value })}
              />
            </Field>
            <div className="form-actions">
              <Button type="submit" icon={Plus} disabled={institutionBusy}>{t('settings.createInstitution')}</Button>
            </div>
            {institutionError ? <div className="form-error">{institutionError}</div> : null}
          </form>
        </Card>
      ) : null}

      <div className="grid-2">
        <Card title={t('settings.institution')} subtitle={institutionName(institution, lang)}>
          <div className="form-stack">
            <Field label={t('app.institution')}>
              <Input value={institutionName(institution, lang)} readOnly />
            </Field>
            {user.role === 'platform_owner' ? (
              <Field label={t('common.institution')} hint={t('settings.platformOwnerOnly')}>
                {institutionLoadError ? (
                  <div className="form-stack">
                    <div className="form-error" role="alert">{t('errors.institutionsLoadFailed')}</div>
                    <Button type="button" variant="ghost" size="sm" onClick={() => refresh()}>{t('common.retry')}</Button>
                  </div>
                ) : (
                  <Select
                    value={institutionOverride || ''}
                    onChange={e => setInstitutionOverride(e.target.value || null)}
                  >
                    <option value="">{t('common.none')}</option>
                    {visibleInstitutions.map(item => (
                      <option key={item.id} value={item.id}>{institutionName(item, lang)}</option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}
            <Field label={t('settings.language')}>
              <div className="lang-row">
                {LANGUAGES.map(item => (
                  <button
                    key={item.code}
                    type="button"
                    className={`lang-pill ${lang === item.code ? 'active' : ''}`}
                    onClick={() => setLang(item.code)}
                  >
                    <Globe2 size={14} /> {item.label}
                  </button>
                ))}
              </div>
            </Field>
            <div className="inline-summary">
              <span><Database size={14} /> <Badge tone={statusTone}>{t(statusLabelKey)}</Badge></span>
            </div>
            <p className="muted small">{t(isRemote ? 'settings.remotePersistence' : 'settings.localPersistence')}</p>
          </div>
        </Card>

        <Card title={t('settings.permissions')} subtitle={t('settings.roleHelp')}>
          <div className="permission-box">
            <div><ShieldCheck size={16} /> <strong>{t('role.coach')}</strong> — {t('settings.coachPermissions')}</div>
            <div><ShieldCheck size={16} /> <strong>{t('role.director')}</strong> / <strong>{t('role.admin')}</strong> — {t('barme.title')}, {t('nav.tests')}, {t('nav.students')}</div>
            <div><ShieldCheck size={16} /> <strong>{t('role.platform_owner')}</strong> — {t('settings.platformOwnerOnly')}</div>
          </div>
          <p className="muted small">{t('settings.roleHelp')}</p>
          <p className="muted small">{t('settings.ownerDecision6')}</p>
        </Card>
      </div>

      <div className="grid-2">
        {(canWriteLogo || logoUrl) ? (
          <Card title={t('settings.institutionLogo')} subtitle={t('settings.logoUpload')}>
            {logoUrl ? (
              <Field label={t('settings.logoPreview')}>
                <img
                  src={logoUrl}
                  alt={t('settings.logoPreview')}
                  style={{ maxWidth: 160, maxHeight: 96, objectFit: 'contain' }}
                />
              </Field>
            ) : null}
            {canWriteLogo ? (
              <form className="form-stack" onSubmit={uploadLogo}>
                <Field label={t('settings.logoUpload')} hint="PNG, JPG, WEBP — 2 MB">
                  <input
                    className="input"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={e => setLogoFile(e.target.files?.[0] || null)}
                  />
                </Field>
                {logoError ? <div className="form-error">{logoError}</div> : null}
                <Button type="submit" icon={Building2} disabled={logoBusy || !logoFile}>{t('settings.logoUpload')}</Button>
              </form>
            ) : null}
          </Card>
        ) : null}

        {canManageAccess ? (
          <Card title={t('settings.platformOwnerAccess')} subtitle={t('settings.platformOwnerAccessHelp')}>
            <form className="form-stack" onSubmit={grantAccess}>
              <Field label={t('settings.accessUser')} required>
                <Select
                  value={accessUserId}
                  onChange={e => {
                    const nextId = e.target.value
                    const target = platformOwners.find(item => item.id === nextId)
                    setAccessUserId(nextId)
                    setAccessInstitutionIds(Array.isArray(target?.institutionAccess) ? [...target.institutionAccess] : [])
                    setAccessError('')
                  }}
                  required
                >
                  <option value="">{t('common.select')}</option>
                  {platformOwners.map(item => (
                    <option key={item.id} value={item.id}>{item.name} — {item.email}</option>
                  ))}
                </Select>
              </Field>
              <Field label={t('settings.accessInstitutions')}>
                <div>
                  {(db.institutions || []).map(item => {
                    const derived = derivedAccessIds.has(item.id)
                    const checked = derived || accessInstitutionIds.includes(item.id)
                    return (
                      <label key={item.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4, opacity: derived ? 0.85 : 1 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={derived}
                          onChange={e => setAccessInstitutionIds(current => (
                            e.target.checked ? [...current, item.id] : current.filter(id => id !== item.id)
                          ))}
                        />
                        <span>{institutionName(item, lang)}</span>
                        {derived ? <span className="muted small">({t('settings.accessDerived')})</span> : null}
                      </label>
                    )
                  })}
                </div>
              </Field>
              <Button type="submit" icon={ShieldCheck} disabled={!accessUserId}>{t('settings.grantAccess')}</Button>
              {accessError ? <div className="form-error">{accessError}</div> : null}
            </form>
            <p className="muted small">{t('settings.platformOwnerAccessHelp')}</p>
          </Card>
        ) : null}
      </div>

      {user.role === 'platform_owner' ? (
        <Card title={t('accounts.title')} subtitle={t('accounts.subtitle')}>
          {!institutionId ? <Empty text={t('accounts.selectInstitution')} icon={Users} /> : users.length === 0 ? <Empty text={t('common.noData')} icon={Users} /> : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead><tr><th>{t('settings.userName')}</th><th>{t('common.email')}</th><th>{t('common.role')}</th><th>{t('common.status')}</th><th>{t('common.actions')}</th></tr></thead>
                <tbody>{users.filter(item => item.id !== user.id).map(item => (
                  <tr key={item.id}>
                    <td>{item.name}</td><td><small>{item.email || '—'}</small></td>
                    <td>{t(`role.${item.role}`)}</td>
                    <td><Badge tone={item.accountStatus === 'active' ? 'success' : item.accountStatus === 'suspended' ? 'warning' : 'danger'}>{t(`accounts.status.${item.accountStatus || 'active'}`)}</Badge></td>
                    <td><div className="row-actions">
                      {item.accountStatus === 'suspended' ? <Button size="sm" onClick={() => accountAction('restore', item)}>{t('accounts.restore')}</Button> : null}
                      {item.accountStatus === 'active' ? <Button size="sm" variant="ghost" onClick={() => accountAction('suspend', item)}>{t('accounts.suspend')}</Button> : null}
                      {item.accountStatus !== 'deleted' ? <Button size="sm" variant="danger" onClick={() => accountAction('delete', item)}>{t('accounts.delete')}</Button> : null}
                    </div></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <p className="muted small">{t('accounts.retentionNote')}</p>
        </Card>
      ) : null}

      <div className="grid-2">
        {canDo('sections.write') ? (
          <Card title={t('settings.sections')}>
            {sections.length === 0 ? <Empty text={t('common.noData')} icon={Building2} /> : (
              <ul className="list">
                {sections.map(section => (
                  <li key={section.id} className="list-row">
                    <div>
                      <strong>{sectionName(section, lang)}</strong>
                      <small>{section.id.slice(0, 14)}</small>
                    </div>
                    <Badge tone="info">
                      {(db.students || []).filter(s => s.sectionId === section.id && s.status !== 'archived').length} {t('nav.students')}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
            <form className="inline-form" onSubmit={addSectionRow}>
              <Input value={sectionNameValue} onChange={e => setSectionNameValue(e.target.value)} placeholder={t('settings.sectionName')} required />
              <Button type="submit" icon={Plus}>{t('settings.addSection')}</Button>
            </form>
          </Card>
        ) : null}

        {canDo('users.write') ? (
          <Card title={t('settings.users')}>
            {users.length === 0 ? <Empty text={t('common.noData')} icon={Users} /> : (
              <div className="table-wrap">
                <table className="data-table compact">
                  <thead>
                    <tr><th>{t('settings.userName')}</th><th>{t('common.email')}</th><th>{t('common.role')}</th><th>{t('common.status')}</th></tr>
                  </thead>
                  <tbody>
                    {users.map(item => (
                      <tr key={item.id}>
                        <td>{item.name}{item.id === user.id ? <Badge tone="info">{t('conversations.you')}</Badge> : null}</td>
                        <td><small>{item.email}</small></td>
                        <td><Badge tone={item.role === 'coach' ? 'neutral' : 'success'}>{t(`role.${item.role}`)}</Badge></td>
                        <td><Badge tone={item.membershipStatus === 'active' ? 'success' : item.membershipStatus === 'pending' ? 'warning' : 'danger'}>{t(`invitations.${item.membershipStatus || 'active'}`)}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {!isRemote ? <p className="muted small">{DEMO_PASSWORD}</p> : null}
          </Card>
        ) : null}
      </div>

      <Card title={t('invitations.title')} subtitle={t('invitations.subtitle')}>
        {user.role === 'platform_owner' ? (
          <div className="toolbar">
            <Button variant="ghost" size="sm" icon={Mail} onClick={() => navigate('platformInvitations')}>{t('platform.openInvitations')}</Button>
          </div>
        ) : null}
        {canInvite ? (
          <form className="form-grid" onSubmit={submitInvitation}>
            <Field label={t('settings.userName')} required>
              <Input value={inviteForm.name} onChange={e => setInviteForm({ ...inviteForm, name: e.target.value })} required />
            </Field>
            <Field label={t('common.email')} required>
              <Input type="email" value={inviteForm.email} onChange={e => setInviteForm({ ...inviteForm, email: e.target.value })} required />
            </Field>
            <Field label={t('invitations.role')} required>
              <Select value={inviteForm.role} onChange={e => setInviteForm({ ...inviteForm, role: e.target.value })}>
                {invitableRoles.map(role => <option key={role} value={role}>{t(`role.${role}`)}</option>)}
              </Select>
            </Field>
            {user.role === 'platform_owner' ? (
              <Field label={t('invitations.institution')} required>
                {institutionLoadError ? (
                  <div className="form-stack">
                    <div className="form-error" role="alert">{t('errors.institutionsLoadFailed')}</div>
                    <Button type="button" variant="ghost" size="sm" onClick={() => refresh()}>{t('common.retry')}</Button>
                  </div>
                ) : (
                  <Select value={inviteForm.institutionId} onChange={e => setInviteForm({ ...inviteForm, institutionId: e.target.value })} required>
                    <option value="">{t('common.select')}</option>
                    {visibleInstitutions.map(item => (
                      <option key={item.id} value={item.id}>
                        {institutionName(item, lang)}{item.code ? ` · ${item.code}` : ''}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}
            <div className="form-actions">
              <Button type="submit" icon={UserPlus} disabled={inviteBusy}>{t(inviteBusy ? 'invitations.sending' : 'invitations.send')}</Button>
            </div>
            {inviteError ? <div className="form-error">{inviteError}</div> : null}
            {inviteToken ? (
              <div className="token-box">
                <p className="muted small">{t(inviteEmailConfirmed ? 'invitations.tokenEmailSent' : 'invitations.tokenOnce')}</p>
                <code dir="ltr">{inviteToken}</code>
              </div>
            ) : null}
          </form>
        ) : null}

        {invitations.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead><tr><th>{t('common.email')}</th><th>{t('common.role')}</th><th>{t('common.status')}</th><th>{t('common.actions')}</th></tr></thead>
              <tbody>
                {invitations.map(item => (
                  <tr key={item.id}>
                    <td><small dir="auto">{item.email}</small></td>
                    <td>{t(`role.${item.role}`)}</td>
                    <td><Badge tone={item.status === 'sent' ? 'warning' : item.status === 'accepted' ? 'success' : 'neutral'}>{t(`invitations.${item.status}`)}</Badge></td>
                    <td>
                      <div className="row-actions">
                        {['sent', 'expired'].includes(item.status) ? <Button size="sm" variant="ghost" onClick={() => invitationAction('resend', item.id)}>{t('invitations.resend')}</Button> : null}
                        {['sent', 'expired'].includes(item.status) ? <Button size="sm" variant="ghost" onClick={() => invitationAction('cancel', item.id)}>{t('invitations.cancel')}</Button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}


      </Card>

      <Card title={t('settings.avatarTitle')} subtitle={t('settings.avatarHelp')}>
        <form className="form-stack" onSubmit={uploadAvatar}>
          <div className="row-actions">
            <span className="avatar" style={{ width: 44, height: 44 }}>
              {user.avatarUrl ? <img src={user.avatarUrl} alt={user.name || ''} /> : String(user.name || '?').trim().slice(0, 1)}
            </span>
            <span className="muted small">{user.name}</span>
          </div>
          <Field label={t('settings.avatarUpload')} required hint="PNG, JPG, WEBP — 2 MB">
            <input
              className="input"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={e => setAvatarFile(e.target.files?.[0] || null)}
              required
            />
          </Field>
          {avatarError ? <div className="form-error">{avatarError}</div> : null}
          <Button type="submit" icon={Users} disabled={avatarBusy || !avatarFile}>{t('settings.avatarUpload')}</Button>
        </form>
      </Card>

      <Card title={t('settings.changePassword')}>
        <form className="form-stack" onSubmit={changePasswordSubmit}>
          <Field label={t('settings.newPassword')} required>
            <Input type="password" value={passwordForm.newPassword} onChange={e => setPasswordForm({ ...passwordForm, newPassword: e.target.value })} autoComplete="new-password" required />
          </Field>
          <Field label={t('settings.confirmPassword')} required>
            <Input type="password" value={passwordForm.confirmPassword} onChange={e => setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })} autoComplete="new-password" required />
          </Field>
          {passwordError ? <div className="form-error">{passwordError}</div> : null}
          {passwordSuccess ? <div className="form-success">{passwordSuccess}</div> : null}
          <Button type="submit" disabled={passwordBusy}>{passwordBusy ? '...' : t('settings.changePassword')}</Button>
        </form>
      </Card>

      <Card title={t('settings.ownerDecisions')}>
        <ul className="decision-list">
          {decisions.map(key => (
            <li key={key}><ShieldCheck size={15} /> {t(key)}</li>
          ))}
        </ul>
      </Card>

      {user.role === 'platform_owner' && !isRemote ? (
        <Card title={t('settings.about')}>
          <div className="form-stack">
            <p className="muted small">{t('settings.localPersistence')}</p>
            <Button variant="danger" icon={RotateCcw} onClick={reset}>{t('settings.resetDemo')}</Button>
          </div>
        </Card>
      ) : null}

    </div>
  )
}
