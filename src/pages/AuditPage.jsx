import React, { useEffect, useMemo, useState } from 'react'
import {
  Lock,
  Search,
  ShieldCheck
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  auditFor,
  platformAuditFor
} from '../lib/db.js'
import {
  Badge,
  Card,
  Empty,
  InlineNote,
  Input,
  PageHeader,
  Select
} from '../components/ui.jsx'

function summarize(value) {
  if (value === null || value === undefined) return '—'
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > 1200 ? `${text.slice(0, 1200)}…` : text
}

export default function AuditPage() {
  const { db, user, institutionId, canDo, t, supabaseClient } = useApp()
  const [search, setSearch] = useState('')
  const [entity, setEntity] = useState('')
  const [platformEntries, setPlatformEntries] = useState([])
  const [platformLoading, setPlatformLoading] = useState(false)

  const isPlatformScope = Boolean(user) && user.role === 'platform_owner' && canDo('platform.audit.read')
  useEffect(() => {
    if (!isPlatformScope) {
      setPlatformEntries([])
      setPlatformLoading(false)
      return undefined
    }
    if (!supabaseClient) {
      setPlatformEntries(platformAuditFor(db, institutionId))
      setPlatformLoading(false)
      return undefined
    }

    let cancelled = false
    setPlatformLoading(true)
    supabaseClient.schema('app').rpc('platform_owner_audit', {
      p_institution_id: institutionId || null
    }).then(({ data, error }) => {
      if (cancelled) return
      if (error) throw error
      setPlatformEntries((data || []).map((row, index) => ({
        id: `${row.occurred_at || 'audit'}:${row.action || 'event'}:${row.entity_id || index}`,
        institutionId: institutionId || null,
        actorId: null,
        actorName: null,
        action: row.action,
        entity: row.entity_type,
        entityId: row.entity_id,
        oldValue: null,
        newValue: null,
        at: row.occurred_at
      })))
    }).catch(error => {
      if (!cancelled) {
        console.error('Platform audit load failed:', error)
        setPlatformEntries([])
      }
    }).finally(() => {
      if (!cancelled) setPlatformLoading(false)
    })
    return () => { cancelled = true }
  }, [db, institutionId, isPlatformScope, supabaseClient])

  const sourceEntries = useMemo(
    () => (isPlatformScope
      ? (supabaseClient ? platformEntries : platformAuditFor(db, institutionId))
      : auditFor(db, institutionId)),
    [db, institutionId, isPlatformScope, platformEntries, supabaseClient]
  )

  const entries = useMemo(() => {
    const term = search.trim().toLowerCase()
    return sourceEntries.filter(entry => {
      if (entity && entry.entity !== entity) return false
      if (!term) return true
      return [entry.actorName, entry.action, entry.entity, entry.entityId, summarize(entry.newValue)]
        .some(value => String(value || '').toLowerCase().includes(term))
    })
  }, [sourceEntries, search, entity])

  const entities = useMemo(
    () => Array.from(new Set(sourceEntries.map(entry => entry.entity))).sort(),
    [sourceEntries]
  )

  return (
    <div className="page">
      <PageHeader title={t('audit.title')} subtitle={t('audit.subtitle')} />

      <InlineNote tone="info"><ShieldCheck size={16} /> {t('audit.appendOnly')} <Lock size={14} /></InlineNote>
      {isPlatformScope ? <InlineNote tone="warning">{t('audit.platformScope')}</InlineNote> : null}

      <Card>
        <div className="toolbar">
          <div className="search-box">
            <Search size={16} />
            <input className="input" aria-label={t('common.search')} placeholder={t('common.search')} value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <Select aria-label={t('audit.entity')} value={entity} onChange={e => setEntity(e.target.value)}>
            <option value="">{t('common.all')}</option>
            {entities.map(item => <option key={item} value={item}>{item}</option>)}
          </Select>
        </div>

        {platformLoading ? <Empty text={t('common.loading')} /> : entries.length === 0 ? <Empty text={t('audit.noEntries')} /> : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{t('audit.timestamp')}</th>
                  <th>{t('audit.actor')}</th>
                  <th>{t('audit.action')}</th>
                  <th>{t('audit.entity')}</th>
                  <th>{t('audit.oldValue')}</th>
                  <th>{t('audit.newValue')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map(entry => (
                  <tr key={entry.id}>
                    <td><small>{entry.at?.slice(0, 19).replace('T', ' ')}</small></td>
                    <td>{entry.actorName || t('audit.redacted')}</td>
                    <td><Badge tone="info">{entry.action}</Badge></td>
                    <td>{entry.entity}{entry.entityId ? <><br /><small>{String(entry.entityId).slice(0, 12)}</small></> : null}</td>
                    <td><small className="mono">{summarize(entry.oldValue)}</small></td>
                    <td><small className="mono">{summarize(entry.newValue)}</small></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
