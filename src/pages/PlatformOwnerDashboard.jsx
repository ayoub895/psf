import React, { useMemo } from 'react'
import {
  Activity,
  Building2,
  ClipboardList,
  Mail,
  Settings,
  ShieldCheck,
  Users
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  institutionName
} from '../lib/db.js'
import {
  Badge,
  Button,
  Card,
  Empty,
  PageHeader,
  Stat
} from '../components/ui.jsx'

/** Platform-wide metadata dashboard. It intentionally never reads student,
 * attendance, result, conversation, or private coach-notebook records. */
export default function PlatformOwnerDashboard() {
  const { db, user, lang, t, navigate, setInstitutionOverride, institutionLoadError, refresh } = useApp()
  const summary = useMemo(() => {
    const institutions = db?.institutions || []
    const users = db?.users || []
    const invitations = db?.invitations || []
    const activeUsers = users.filter(item => (item.membershipStatus || 'active') === 'active').length
    const pendingUsers = users.filter(item => item.membershipStatus === 'pending').length
    const pendingInvitations = invitations.filter(item => item.status === 'sent' || item.status === 'pending').length
    return { institutions, users, invitations, activeUsers, pendingUsers, pendingInvitations }
  }, [db])

  return (
    <div className="page">
      <PageHeader
        title={t('platform.title')}
        subtitle={`${t('platform.subtitle')} — ${user.email}`}
        actions={<Badge tone="success">{t('role.platform_owner')}</Badge>}
      />
      <div className="stats-grid">
        <Stat icon={Building2} label={t('platform.institutions')} value={summary.institutions.length} />
        <Stat icon={Users} label={t('platform.users')} value={summary.users.length} />
        <Stat icon={ShieldCheck} label={t('platform.activeUsers')} value={summary.activeUsers} tone="success" />
        <Stat icon={Activity} label={t('platform.pending')} value={summary.pendingUsers} tone="warning" />
        <Stat icon={Mail} label={t('platform.invites')} value={summary.pendingInvitations} />
      </div>
      <div className="grid-2">
        <Card title={t('platform.institutionList')} subtitle={t('platform.institutions')}>
          {institutionLoadError ? (
            <div className="form-stack">
              <div className="form-error" role="alert">{t('errors.institutionsLoadFailed')}</div>
              <Button size="sm" variant="ghost" onClick={() => refresh()}>{t('common.retry')}</Button>
            </div>
          ) : summary.institutions.length === 0 ? <Empty text={t('platform.noInstitutions')} icon={Building2} /> : (
            <ul className="list">
              {summary.institutions.map(item => (
                <li key={item.id} className="list-row">
                  <div>
                    <strong>{institutionName(item, lang)}</strong>
                    <small>{item.code || item.id}</small>
                  </div>
                  <div className="row-actions">
                    <Badge tone="info">{item.status || t('common.active')}</Badge>
                    <Button size="sm" onClick={() => { setInstitutionOverride(item.id); navigate('students') }}> {t('platform.openInstitution')} </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('platform.userList')} subtitle={t('platform.users')}>
          {summary.users.length === 0 ? <Empty text={t('platform.noUsers')} icon={Users} /> : (
            <ul className="list">
              {summary.users.map(item => (
                <li key={item.id} className="list-row">
                  <div>
                    <strong>{item.name || item.email}</strong>
                    <small>{item.email}</small>
                  </div>
                  <Badge tone={item.membershipStatus === 'active' ? 'success' : 'warning'}>
                    {item.role === 'platform_owner' ? t('role.platform_owner') : t(`role.${item.role}`)}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card title={t('platform.openSettings')} subtitle={t('platform.subtitle')}>
        <div className="toolbar">
          <Button icon={Settings} onClick={() => navigate('settings')}>{t('platform.openSettings')}</Button>
          <Button icon={Mail} variant="secondary" onClick={() => navigate('platformInvitations')}>{t('platform.openInvitations')}</Button>
          <Button icon={ClipboardList} variant="secondary" onClick={() => navigate('audit')}>{t('platform.openAudit')}</Button>
        </div>
      </Card>
    </div>
  )
}
