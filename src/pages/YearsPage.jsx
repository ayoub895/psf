import React, { useMemo, useState } from 'react'
import {
  Archive,
  CalendarCheck,
  CheckCircle2,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  XCircle
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  ALL_TEST_KEYS
} from '../lib/calc.js'
import {
  activateTrainingYear,
  cancelTest,
  closeTrainingYear,
  createTrainingYear,
  listTrainingYears
} from '../lib/db.js'
import {
  isMembershipActive,
  normalizeRole
} from '../lib/permissions.js'
import {
  testLabel
} from '../lib/reports.js'
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  InlineNote,
  Input,
  Modal,
  PageHeader,
  Select,
  Textarea
} from '../components/ui.jsx'

function statusTone(status, archived) {
  if (archived || status === 'archived') return 'neutral'
  if (status === 'active') return 'success'
  if (status === 'closed') return 'info'
  return 'warning'
}

// Every row removed by the archive/delete cleanup. The database returns the
// same aggregate keys and no student identifiers or sports values.
const COUNT_KEYS = [
  'students',
  'results',
  'resultStatusHistory',
  'attendance',
  'sessions',
  'hooper',
  'measurements',
  'notes',
  'rehabHandled',
  'testCancellations',
  'coachNotebook',
  'auditEntries'
]

function countTotal(counts) {
  return COUNT_KEYS.reduce((sum, key) => sum + (Number(counts?.[key]) || 0), 0)
}

export default function YearsPage() {
  const { db, institutionId, lang, t, mutate, toast, canDo, user, manageYear } = useApp()
  const years = useMemo(
    () => listTrainingYears(db, institutionId, { includeArchived: true }),
    [db, institutionId]
  )
  const cancellations = useMemo(
    () => (db.testCancellations || [])
      .filter(entry => entry.institutionId === institutionId)
      .sort((a, b) => String(b.at).localeCompare(String(a.at))),
    [db, institutionId]
  )
  const [label, setLabel] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [cancelYearId, setCancelYearId] = useState('')
  const [cancelTestKey, setCancelTestKey] = useState('hold')
  const [cancelReason, setCancelReason] = useState('')
  const [archiveTarget, setArchiveTarget] = useState(null)
  const [archiveReason, setArchiveReason] = useState('')
  const [archiveCounts, setArchiveCounts] = useState(null)
  const [archiveError, setArchiveError] = useState('')
  const [archiveBusy, setArchiveBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleteReason, setDeleteReason] = useState('')
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [deleteCounts, setDeleteCounts] = useState(null)
  const [deleteError, setDeleteError] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [lastResult, setLastResult] = useState(null)
  const editable = canDo('years.write')
  const canCancel = canDo('tests.cancel')
  // Archive and permanent deletion are restricted to the institution Director.
  // The Platform Owner is read-only over institutional data; the database RPC
  // and RLS enforce the same rule.
  const isDirector = normalizeRole(user?.role) === 'director'
  const canManageYears = isMembershipActive(user) && isDirector

  const run = async (mutator, successKey) => {
    const result = await mutate(mutator)
    if (result.ok) toast(t(successKey))
    else toast(t('errors.forbidden'), 'error')
    return result
  }

  const create = async event => {
    event.preventDefault()
    const result = await run((draft, actor) => createTrainingYear(draft, actor, {
      institutionId, label, startDate, endDate
    }), 'common.saved')
    if (result.ok) {
      setLabel('')
      setStartDate('')
      setEndDate('')
    }
  }

  const cancel = async event => {
    event.preventDefault()
    const result = await run((draft, actor) => cancelTest(draft, actor, {
      institutionId,
      trainingYearId: cancelYearId,
      testKey: cancelTestKey,
      reason: cancelReason
    }), 'common.saved')
    if (result.ok) setCancelReason('')
  }

  const loadCounts = async year => {
    const stored = year.archiveCounts && Object.keys(year.archiveCounts).length
      ? year.archiveCounts
      : null
    if (stored) return stored
    const result = await manageYear('counts', year.id)
    return result.ok ? (result.counts || {}) : null
  }

  const openArchive = async year => {
    setArchiveTarget(year)
    setArchiveReason('')
    setArchiveError('')
    setArchiveCounts(null)
    const counts = await loadCounts(year)
    setArchiveCounts(counts || {})
  }

  const closeArchive = () => {
    setArchiveTarget(null)
    setArchiveReason('')
    setArchiveCounts(null)
    setArchiveError('')
  }

  const archiveYear = async event => {
    event.preventDefault()
    if (!archiveTarget || archiveBusy) return
    setArchiveBusy(true)
    const result = await manageYear('archive', archiveTarget.id, { reason: archiveReason })
    setArchiveBusy(false)
    if (!result.ok) {
      setArchiveError(result.error === 'active_year'
        ? t('years.activeYearBlocked')
        : t('errors.forbidden'))
      return
    }
    setLastResult({
      action: 'archive',
      label: archiveTarget.label,
      counts: result.counts || archiveCounts || {}
    })
    closeArchive()
    toast(result.refreshFailed ? t('errors.refreshFailed') : t('years.archiveDone'), result.refreshFailed ? 'warning' : 'success')
  }

  const requestDeletion = async year => {
    if (!window.confirm(t('years.requestDeletionConfirm'))) return
    const result = await manageYear('requestDeletion', year.id)
    if (result.ok) {
      toast(result.refreshFailed ? t('errors.refreshFailed') : t('years.deletionRequested'), result.refreshFailed ? 'warning' : 'success')
    } else {
      toast(t('errors.forbidden'), 'error')
    }
  }

  const openPermanentDelete = async year => {
    setDeleteTarget(year)
    setDeleteReason('')
    setDeleteConfirmation('')
    setDeleteError('')
    setDeleteCounts(null)
    const counts = await loadCounts(year)
    setDeleteCounts(counts || {})
  }

  const closePermanentDelete = () => {
    setDeleteTarget(null)
    setDeleteReason('')
    setDeleteConfirmation('')
    setDeleteCounts(null)
    setDeleteError('')
  }

  const permanentlyDelete = async event => {
    event.preventDefault()
    if (!deleteTarget || !canManageYears || deleteBusy) return
    if (deleteConfirmation !== 'PERMANENT_DELETE') {
      setDeleteError(t('years.confirmMismatch'))
      return
    }
    setDeleteBusy(true)
    const result = await manageYear('permanentlyDelete', deleteTarget.id, {
      confirmation: 'PERMANENT_DELETE',
      reason: deleteReason
    })
    setDeleteBusy(false)
    if (!result.ok) {
      if (result.error === 'active_year') setDeleteError(t('years.activeYearBlocked'))
      else if (result.error === 'deletion_not_requested') setDeleteError(t('years.deletionNotRequested'))
      else setDeleteError(t('errors.forbidden'))
      return
    }
    setLastResult({
      action: 'permanentlyDelete',
      label: deleteTarget.label,
      counts: result.counts || deleteCounts || {}
    })
    closePermanentDelete()
    toast(result.refreshFailed ? t('errors.refreshFailed') : t('years.permanentDone'), result.refreshFailed ? 'warning' : 'success')
  }

  return (
    <div className="page">
      <PageHeader title={t('years.title')} subtitle={t('years.subtitle')} />

      {!editable && !canManageYears ? (
        <InlineNote tone="warning"><ShieldCheck size={16} /> {t('years.viewOnly')}</InlineNote>
      ) : null}
      {canManageYears ? (
        <InlineNote tone="warning"><ShieldCheck size={16} /> {t('years.archiveScope')}</InlineNote>
      ) : null}
      {canManageYears ? (
        <InlineNote tone="info"><Lock size={16} /> {t('years.deletionNote')}</InlineNote>
      ) : null}

      <div className="grid-2">
        <Card title={t('years.listTitle')} subtitle={t('years.listSubtitle')}>
          {years.length === 0 ? <Empty text={t('years.noYears')} icon={CalendarCheck} /> : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{t('years.label')}</th>
                    <th>{t('common.dateRange')}</th>
                    <th>{t('common.status')}</th>
                    <th>{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {years.map(year => {
                    const hasRowActions = (editable && !year.archived) || (canManageYears && !year.archived) ||
                      (canManageYears && year.archived)
                    return (
                      <tr key={year.id}>
                        <td>
                          <strong>{year.label}</strong>
                          {year.archived ? <><br /><small>{t('years.archivedAt', { date: String(year.archivedAt || '').slice(0, 10) })}</small></> : null}
                          {year.archived && year.archiveCounts ? (
                            <><br /><small>{t('years.archivedCounts', { count: countTotal(year.archiveCounts) })}</small></>
                          ) : null}
                        </td>
                        <td><small>{year.startDate || '—'} — {year.endDate || '—'}</small></td>
                        <td>
                          <Badge tone={statusTone(year.status, year.archived)}>{t(`years.${year.archived ? 'archived' : year.status}`)}</Badge>
                          {year.deletionPending ? <><br /><Badge tone="warning">{t('years.deletionPending')}</Badge></> : null}
                        </td>
                        <td>
                          {hasRowActions ? (
                            <div className="row-actions">
                              {editable && !year.archived && year.status !== 'active' ? (
                                <Button size="sm" variant="ghost" icon={CheckCircle2} onClick={() => run((draft, actor) => activateTrainingYear(draft, actor, year.id), 'common.saved')}>
                                  {t('years.activate')}
                                </Button>
                              ) : null}
                              {editable && !year.archived && year.status === 'active' ? (
                                <Button size="sm" variant="ghost" icon={XCircle} onClick={() => run((draft, actor) => closeTrainingYear(draft, actor, year.id), 'common.saved')}>
                                  {t('years.close')}
                                </Button>
                              ) : null}
                              {canManageYears && !year.archived ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  icon={Archive}
                                  disabled={year.status === 'active'}
                                  title={year.status === 'active' ? t('years.closeFirst') : undefined}
                                  onClick={() => openArchive(year)}
                                >
                                  {t('years.archive')}
                                </Button>
                              ) : null}
                              {canManageYears && year.archived && !year.deletionPending ? (
                                <Button size="sm" variant="danger" icon={Lock} onClick={() => requestDeletion(year)}>
                                  {t('years.requestDeletion')}
                                </Button>
                              ) : null}
                              {canManageYears && year.archived && year.deletionPending ? (
                                <Button size="sm" variant="danger" icon={Trash2} onClick={() => openPermanentDelete(year)}>
                                  {t('years.permanentDelete')}
                                </Button>
                              ) : null}
                            </div>
                          ) : <span className="muted">—</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {editable ? (
          <Card title={t('years.create')} subtitle={t('years.createSubtitle')}>
            <form className="form-stack" onSubmit={create}>
              <Field label={t('years.label')} required>
                <Input value={label} onChange={event => setLabel(event.target.value)} placeholder="2026-2027" required />
              </Field>
              <div className="form-grid">
                <Field label={t('years.startDate')}>
                  <Input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} />
                </Field>
                <Field label={t('years.endDate')}>
                  <Input type="date" value={endDate} onChange={event => setEndDate(event.target.value)} />
                </Field>
              </div>
              <Button type="submit" icon={Plus}>{t('years.create')}</Button>
            </form>
          </Card>
        ) : null}
      </div>

      {lastResult ? (
        <Card
          title={lastResult.action === 'archive' ? t('years.archiveTitle') : t('years.permanentDelete')}
          subtitle={lastResult.label}
        >
          <InlineNote tone="info">
            <Lock size={16} /> {lastResult.action === 'archive' ? t('years.archiveDone') : t('years.permanentDone')}
          </InlineNote>
          <p className="muted small">{t('years.affectedRecords', { count: countTotal(lastResult.counts) })}</p>
          <div className="inline-summary">
            {COUNT_KEYS.map(key => (
              <span key={key}>{t(`years.related.${key}`, { count: Number(lastResult.counts?.[key]) || 0 })}</span>
            ))}
          </div>
        </Card>
      ) : null}

      <Card title={t('years.cancelTitle')} subtitle={t('years.cancelSubtitle')}>
        {canCancel ? (
          <form className="form-stack" onSubmit={cancel}>
            <div className="form-grid">
              <Field label={t('years.label')} required>
                <Select value={cancelYearId} onChange={event => setCancelYearId(event.target.value)} required>
                  <option value="">{t('common.select')}</option>
                  {years.filter(year => !year.archived).map(year => <option key={year.id} value={year.id}>{year.label}</option>)}
                </Select>
              </Field>
              <Field label={t('years.test')} required>
                <Select value={cancelTestKey} onChange={event => setCancelTestKey(event.target.value)} required>
                  {ALL_TEST_KEYS.map(key => <option key={key} value={key}>{testLabel(key, lang)}</option>)}
                </Select>
              </Field>
            </div>
            <Field label={t('years.reason')}>
              <Textarea value={cancelReason} onChange={event => setCancelReason(event.target.value)} rows={2} />
            </Field>
            <Button type="submit" variant="warning" icon={XCircle}>{t('years.cancelTest')}</Button>
          </form>
        ) : <InlineNote tone="warning">{t('years.viewOnly')}</InlineNote>}
      </Card>

      <Card title={t('years.cancelledTitle')} subtitle={t('years.cancelledSubtitle')}>
        {cancellations.length === 0 ? <Empty text={t('years.noCancellations')} icon={Archive} /> : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{t('years.label')}</th>
                  <th>{t('years.test')}</th>
                  <th>{t('years.reason')}</th>
                  <th>{t('common.by')}</th>
                  <th>{t('audit.timestamp')}</th>
                </tr>
              </thead>
              <tbody>
                {cancellations.map(entry => {
                  const year = years.find(item => item.id === entry.trainingYearId)
                  return (
                    <tr key={entry.id}>
                      <td>{year?.label || '—'}</td>
                      <td>{testLabel(entry.testKey, lang)}</td>
                      <td>{entry.reason || '—'}</td>
                      <td>{entry.cancelledByName || '—'}</td>
                      <td><small>{entry.at}</small></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(archiveTarget)}
        title={t('years.archiveTitle')}
        onClose={closeArchive}
        footer={(
          <>
            <Button variant="ghost" onClick={closeArchive}>{t('common.cancel')}</Button>
            <Button type="submit" form="year-archive-form" variant="danger" icon={Archive} disabled={archiveBusy}>
              {t('years.archive')}
            </Button>
          </>
        )}
      >
        {archiveTarget ? (
          <form id="year-archive-form" className="form-stack" onSubmit={archiveYear}>
            <InlineNote tone="warning"><ShieldCheck size={16} /> {t('years.archiveWarning')}</InlineNote>
            <p className="muted small"><strong>{archiveTarget.label}</strong></p>
            {archiveCounts ? (
              <>
                <p className="muted small">{t('years.affectedRecords', { count: countTotal(archiveCounts) })}</p>
                <div className="inline-summary">
                  {COUNT_KEYS.map(key => (
                    <span key={key}>{t(`years.related.${key}`, { count: Number(archiveCounts[key]) || 0 })}</span>
                  ))}
                </div>
              </>
            ) : <p className="muted small">{t('years.countsLoading')}</p>}
            <Field label={t('years.reason')}>
              <Textarea rows={2} value={archiveReason} onChange={event => setArchiveReason(event.target.value)} />
            </Field>
            {archiveError ? <div className="form-error">{archiveError}</div> : null}
          </form>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        title={t('years.permanentDelete')}
        onClose={closePermanentDelete}
        footer={(
          <>
            <Button variant="ghost" onClick={closePermanentDelete}>{t('common.cancel')}</Button>
            <Button type="submit" form="year-permanent-delete-form" variant="danger" icon={Trash2} disabled={deleteBusy || deleteConfirmation !== 'PERMANENT_DELETE'}>
              {t('years.permanentDelete')}
            </Button>
          </>
        )}
      >
        {deleteTarget ? (
          <form id="year-permanent-delete-form" className="form-stack" onSubmit={permanentlyDelete}>
            <InlineNote tone="warning"><ShieldCheck size={16} /> {t('years.permanentConfirm')}</InlineNote>
            <p className="muted small"><strong>{deleteTarget.label}</strong></p>
            {deleteCounts ? (
              <>
                <p className="muted small">{t('years.affectedRecords', { count: countTotal(deleteCounts) })}</p>
                <div className="inline-summary">
                  {COUNT_KEYS.map(key => (
                    <span key={key}>{t(`years.related.${key}`, { count: Number(deleteCounts[key]) || 0 })}</span>
                  ))}
                </div>
              </>
            ) : <p className="muted small">{t('years.countsLoading')}</p>}
            <p className="muted small">{t('years.permanentNoArchive')}</p>
            <Field label={t('years.reason')}>
              <Textarea rows={2} value={deleteReason} onChange={event => setDeleteReason(event.target.value)} />
            </Field>
            <Field label={t('years.confirmPhrase')} required>
              <Input value={deleteConfirmation} onChange={event => { setDeleteConfirmation(event.target.value); setDeleteError('') }} placeholder="PERMANENT_DELETE" required />
            </Field>
            {deleteError ? <div className="form-error">{deleteError}</div> : null}
          </form>
        ) : null}
      </Modal>
    </div>
  )
}
