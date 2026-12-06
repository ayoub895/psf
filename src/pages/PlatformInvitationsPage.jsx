import React, { useState } from 'react'
import {
  Building2,
  Mail
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  institutionName,
  invitationsForActor,
  pendingMembersForActor
} from '../lib/db.js'
import {
  Badge,
  Button,
  Card,
  Empty,
  PageHeader
} from '../components/ui.jsx'

const STATUS_TONE = {
  sent: 'warning',
  accepted: 'success',
  cancelled: 'neutral',
  expired: 'danger',
  pending: 'warning',
  active: 'success',
  rejected: 'danger'
}

export default function PlatformInvitationsPage() {
  const { db, user, lang, t, toast, manageInvitation } = useApp()
  const invitations = invitationsForActor(db, user)
  const pendingMembers = pendingMembersForActor(db, user)
  const [resendToken, setResendToken] = useState('')
  const [resendEmailSent, setResendEmailSent] = useState(false)

  const handleInvitation = async (action, memberOrId) => {
    const id = typeof memberOrId === 'object' ? (memberOrId.membershipId || memberOrId.id) : memberOrId
    let reason = ''
    if (action === 'reject') {
      reason = window.prompt(t('invitations.rejectReason'), '') || ''
      if (!reason.trim()) return
    }
    const result = await manageInvitation(action, id, reason.trim())
    if (!result.ok) {
      toast(t(result.error === 'storage' ? 'settings.backendError' : 'errors.forbidden'), 'error')
      return
    }
    if (action === 'resend') {
      setResendToken(result.token || '')
      setResendEmailSent(Boolean(result.emailSent))
      toast(
        t(result.emailSent ? 'invitations.emailConfirmed' : 'invitations.resendEmailPending'),
        result.emailSent ? 'success' : 'info'
      )
    } else {
      toast(t('common.saved'))
    }
  }

  const formatDate = value => {
    if (!value) return '—'
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return String(value)
    return date.toLocaleDateString(lang === 'ar' ? 'ar-TN' : lang === 'fr' ? 'fr-FR' : 'en-GB')
  }

  return (
    <div className="page">
      <PageHeader
        icon={Mail}
        title={t('invitations.platformTitle')}
        subtitle={t('invitations.subtitle')}
      />


      <Card title={t('invitations.list')} subtitle={t('invitations.platformListHelp')}>
        {invitations.length === 0 ? <Empty text={t('common.noData')} icon={Mail} /> : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{t('common.email')}</th>
                  <th>{t('common.name')}</th>
                  <th>{t('common.role')}</th>
                  <th>{t('invitations.institution')}</th>
                  <th>{t('common.status')}</th>
                  <th>{t('common.date')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {invitations.map(item => {
                  const inst = (db.institutions || []).find(instItem => instItem.id === item.institutionId)
                  const status = item.status || 'sent'
                  return (
                    <tr key={item.id}>
                      <td><small dir="auto">{item.email}</small></td>
                      <td>{item.name || '—'}</td>
                      <td>{t(`role.${item.role}`)}</td>
                      <td>{inst ? institutionName(inst, lang) : '—'}</td>
                      <td><Badge tone={STATUS_TONE[status] || 'neutral'}>{t(`invitations.${status}`)}</Badge></td>
                      <td><small dir="ltr">{formatDate(item.createdAt)}</small></td>
                      <td>
                        <div className="row-actions">
                          {['sent', 'expired'].includes(status) ? <Button size="sm" variant="ghost" onClick={() => handleInvitation('resend', item.id)}>{t('invitations.resend')}</Button> : null}
                          {['sent', 'expired'].includes(status) ? <Button size="sm" variant="ghost" onClick={() => handleInvitation('cancel', item.id)}>{t('invitations.cancel')}</Button> : null}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t('invitations.pendingMembers')} subtitle={t('invitations.pendingMembersHelp')}>
        {pendingMembers.length === 0 ? <Empty text={t('common.noData')} icon={Mail} /> : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{t('common.name')}</th>
                  <th>{t('common.email')}</th>
                  <th>{t('common.role')}</th>
                  <th>{t('invitations.institution')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {pendingMembers.map(member => {
                  const inst = (db.institutions || []).find(instItem => instItem.id === member.institutionId)
                  return (
                    <tr key={member.membershipId || member.id}>
                      <td>{member.name || '—'}</td>
                      <td><small dir="auto">{member.email || '—'}</small></td>
                      <td>{t(`role.${member.role}`)}</td>
                      <td>{inst ? institutionName(inst, lang) : '—'}</td>
                      <td>
                        <div className="row-actions">
                          <Button size="sm" onClick={() => handleInvitation('approve', member)}>{t('invitations.approve')}</Button>
                          <Button size="sm" variant="ghost" onClick={() => handleInvitation('reject', member)}>{t('invitations.reject')}</Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {resendToken ? (
        <div className="token-box">
          <p className="muted small">{t(resendEmailSent ? 'invitations.tokenEmailSent' : 'invitations.tokenOnce')}</p>
          <code dir="ltr">{resendToken}</code>
        </div>
      ) : null}
    </div>
  )
}
