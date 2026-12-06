import React from 'react'
import {
  Clock3,
  ShieldX
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  Button
} from '../components/ui.jsx'

export default function AwaitingApprovalPage() {
  const { t, user, logout, isRejectedMember, isSuspendedAccount, isDeletedAccount } = useApp()
  const statusKey = isDeletedAccount ? 'accounts.deletedTitle' : isSuspendedAccount ? 'accounts.suspendedTitle' : isRejectedMember ? 'pending.rejectedTitle' : 'pending.title'
  const bodyKey = isDeletedAccount ? 'accounts.deletedBody' : isSuspendedAccount ? 'accounts.suspendedBody' : isRejectedMember ? 'pending.rejectedBody' : 'pending.body'
  return (
    <div className="auth-shell">
      <div className="auth-card waiting-card">
        <span className="brand-mark"><span>{isRejectedMember || isSuspendedAccount || isDeletedAccount ? <ShieldX size={24} /> : <Clock3 size={24} />}</span></span>
        <h1>{t(statusKey)}</h1>
        <p>{t(bodyKey)}</p>
        <div className="muted" dir="auto">{user?.email}</div>
        <Button type="button" variant="ghost" onClick={logout}>{t('common.logout')}</Button>
      </div>
    </div>
  )
}
