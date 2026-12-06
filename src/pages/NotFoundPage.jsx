import React from 'react'
import {
  Compass
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  Button,
  Card,
  PageHeader
} from '../components/ui.jsx'

export default function NotFoundPage() {
  const { t, navigate } = useApp()
  return (
    <div className="page">
      <PageHeader title={t('errors.notFoundTitle')} />
      <Card>
        <div className="empty">
          <Compass size={36} />
          <p>{t('errors.notFoundBody')}</p>
          <Button icon={Compass} onClick={() => navigate('dashboard')}>{t('common.backDashboard')}</Button>
        </div>
      </Card>
    </div>
  )
}
