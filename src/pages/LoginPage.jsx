import React, { useEffect, useState } from 'react'
import {
  Activity,
  Languages,
  LogIn,
  MailCheck,
  ShieldCheck
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  DEMO_PASSWORD,
  institutionName
} from '../lib/db.js'
import {
  isProductionConfigurationError
} from '../lib/supabaseClient.js'
import {
  LANGUAGES
} from '../lib/i18n.js'
import {
  Button,
  Card,
  Field,
  Input
} from '../components/ui.jsx'

function invitationTokenFromUrl() {
  try {
    return new URLSearchParams(window.location.search).get('invite') || ''
  } catch {
    return ''
  }
}

function invitationErrorMessageKey(code) {
  const value = String(code || '')
  if (['invitation_link_expired', 'invitation_expired', 'invitation_expired_or_used', 'expired'].includes(value)) {
    return 'auth.invitationExpired'
  }
  if (value === 'invitation_email_mismatch') return 'auth.invitationEmailMismatch'
  if (value === 'invitation_email_conflict') return 'auth.invitationEmailConflict'
  if (['invitation_session_required', 'invitation_session_expired'].includes(value)) {
    return 'auth.invitationSessionRequired'
  }
  if (value === 'invitation_password_weak') return 'auth.invitationPasswordWeak'
  if (value === 'invitation_network') return 'auth.invitationNetwork'
  if (value === 'invitation_accepted_reload_failed') return 'auth.invitationAcceptedReloadFailed'
  if (value === 'invitation_already_active') return 'auth.invitationAlreadyActive'
  if (['invitation_accept_failed', 'invitation_verification_failed'].includes(value)) {
    return 'auth.invitationAcceptFailed'
  }
  return 'auth.invitationInvalid'
}

export default function LoginPage() {
  const {
    db, login, acceptInvitation, t, lang, setLang, supabaseClient,
    invitationEmail, invitationError
  } = useApp()
  const isRemote = Boolean(supabaseClient)
  const productionConfigError = isProductionConfigurationError()
  const [email, setEmail] = useState(isRemote || productionConfigError ? '' : 'director@demo.tn')
  const [password, setPassword] = useState(isRemote || productionConfigError ? '' : DEMO_PASSWORD)
  const [token, setToken] = useState(invitationTokenFromUrl)
  const [inviteEmail, setInviteEmail] = useState('')
  const [invitePassword, setInvitePassword] = useState('')
  const [error, setError] = useState('')
  const [inviteError, setInviteError] = useState('')
  const [inviteResult, setInviteResult] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (invitationEmail) setInviteEmail(current => current || invitationEmail)
  }, [invitationEmail])

  const submit = async event => {
    event.preventDefault()
    setError('')
    setBusy(true)
    const result = await login(email, password)
    setBusy(false)
    if (!result.ok) {
      const code = String(result.error || '')
      const isCredentialFailure = ['invalid_credentials', 'invalid_grant', 'email_not_confirmed'].includes(code)
      if (!isCredentialFailure) console.error('Login failed:', result.error, result.message)
      setError(isCredentialFailure ? t('auth.invalid') : t('auth.loginFailed'))
    }
  }

  const submitInvitation = async event => {
    event.preventDefault()
    setInviteError('')
    setInviteResult('')
    setBusy(true)
    const result = isRemote
      ? await acceptInvitation(token.trim(), invitePassword, inviteEmail.trim())
      : await acceptInvitation(token.trim(), invitePassword)
    setBusy(false)
    if (!result.ok) {
      setInviteError(invitationErrorMessageKey(result.error))
      return
    }
    setInviteResult(t('auth.invitationAccepted'))
  }

  const useAccount = account => {
    setEmail(account.email)
    setPassword(DEMO_PASSWORD)
    setError('')
  }

  const users = (db?.users || []).filter(u => u.role !== 'platform_owner' && u.membershipStatus === 'active')

  return (
    <div className="login-shell">
      <div className="login-brand">
        <div className="brand-mark"><img src="/icon-192.png" alt="" aria-hidden="true" className="brand-mark-img" /></div>
        <h1>{t('app.name')}</h1>
        <p>{t('app.tagline')}</p>
        <div className="login-langs">
          <Languages size={16} />
          {LANGUAGES.map(item => (
            <button
              key={item.code}
              className={`lang-pill ${lang === item.code ? 'active' : ''}`}
              onClick={() => setLang(item.code)}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
        {!productionConfigError ? (
          <div className="login-note">
            <ShieldCheck size={16} />
            <span>{t(isRemote ? 'auth.remoteNote' : 'auth.localNote')}</span>
          </div>
        ) : null}
      </div>

      <Card className="login-card" title={t('auth.title')} subtitle={t('auth.subtitle')}>
        {productionConfigError ? (
          <div className="form-error" role="alert">{t('auth.productionConfigMissing')}</div>
        ) : (
          <>
        <form onSubmit={submit} className="form-stack">
          <Field label={t('common.email')} required>
            <Input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" required />
          </Field>
          <Field label={t('common.password')} required>
            <Input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required />
          </Field>
          {error ? <div className="form-error">{error}</div> : null}
          <Button type="submit" icon={LogIn} disabled={busy}>{t('common.login')}</Button>
        </form>

        <div className="invitation-box">
          <h3><MailCheck size={16} /> {t('auth.invitation')}</h3>
          <p className="muted small">{t(isRemote ? 'auth.invitationHelpRemote' : 'auth.invitationHelp')}</p>
          {inviteError || invitationError ? (
            <div className="form-error" role="alert">
              {t(invitationErrorMessageKey(inviteError || invitationError))}
            </div>
          ) : null}
          <form onSubmit={submitInvitation} className="form-stack">
            <Field label={t('auth.invitationToken')} required>
              <Input value={token} onChange={e => setToken(e.target.value)} dir="ltr" required />
            </Field>
            {isRemote ? (
              <Field label={t('auth.invitationEmail')}>
                <Input
                  type="email"
                  value={inviteEmail}
                  onChange={e => setInviteEmail(e.target.value)}
                  autoComplete="email"
                />
              </Field>
            ) : null}
            <Field label={t(isRemote ? 'auth.invitationPassword' : 'common.password')} required>
              <Input
                type="password"
                value={invitePassword}
                onChange={e => setInvitePassword(e.target.value)}
                autoComplete="new-password"
                minLength={6}
                required
              />
            </Field>
            <Button type="submit" variant="secondary" disabled={busy}>{t('auth.acceptInvitation')}</Button>
          </form>
          {inviteResult ? <div className="form-success">{inviteResult}</div> : null}
        </div>

        {!isRemote && !productionConfigError ? (
          <div className="demo-accounts">
            <h3>{t('auth.demoAccounts')}</h3>
            {users.map(account => (
              <button key={account.id} type="button" className="demo-account" onClick={() => useAccount(account)}>
                <span>
                  <strong>{account.name}</strong>
                  <small>{account.email} · {t(`role.${account.role}`)}</small>
                  <small>{institutionName((db.institutions || []).find(i => i.id === account.institutionId), lang)}</small>
                </span>
                <em>{t('auth.useAccount')}</em>
              </button>
            ))}
            <p className="muted small">{DEMO_PASSWORD}</p>
          </div>
        ) : null}
          </>
        )}
      </Card>
    </div>
  )
}
