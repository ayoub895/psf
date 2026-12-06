import React, { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ClipboardPaste,
  FileSpreadsheet,
  Lock,
  Save,
  ShieldCheck,
  Table2
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  activeSur20BarmeFor,
  formatScore,
  parseNumber,
  scoreFromSur20,
  sur20Unit,
  todayISO
} from '../lib/calc.js'
import {
  bulkSaveResults,
  listStudents,
  listTrainingYears,
  RESULT_STATUSES,
  sectionName,
  setStudentTestStatus,
  studentName
} from '../lib/db.js'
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
  Select
} from '../components/ui.jsx'

function splitLine(line) {
  if (line.includes('\t')) return line.split('\t')
  if (line.includes(';')) return line.split(';')
  return line.split(',')
}

function errorLabel(key, t) {
  const map = {
    barme_missing: 'bulk.barmeMissing',
    incomplete_barme: 'bulk.incompleteBarme',
    invalid_raw: 'errors.invalidNumber',
    invalid_number: 'errors.invalidNumber',
    invalid_time: 'errors.invalidNumber',
    non_integer: 'errors.invalidNumber',
    student_not_eligible: 'bulk.notEligible',
    status: 'errors.invalidStatus',
    test_cancelled: 'errors.testCancelled'
  }
  return t(map[key] || 'errors.generic')
}

const STATUS_LABEL_KEYS = {
  pending: 'results.markPending',
  performed: 'results.markPerformed',
  exempt: 'results.markExempt'
}

export default function BulkEntryPage() {
  const {
    db, institutionId, lang, t, mutate, toast, canDo,
    selectedYearId, setSelectedYearId
  } = useApp()

  const years = useMemo(
    () => listTrainingYears(db, institutionId, { includeArchived: false }),
    [db, institutionId]
  )
  const sections = useMemo(
    () => (db.sections || []).filter(section => section.institutionId === institutionId),
    [db, institutionId]
  )
  const allStudents = useMemo(() => listStudents(db, institutionId), [db, institutionId])

  const [yearId, setYearId] = useState(selectedYearId || years.find(y => y.status === 'active')?.id || '')
  const [sectionId, setSectionId] = useState('')
  const [testKey, setTestKey] = useState('hold')
  const [date, setDate] = useState(todayISO())
  const [values, setValues] = useState({})
  const [statuses, setStatuses] = useState({})
  const [statusReason, setStatusReason] = useState('')
  const [report, setReport] = useState(null)
  const [statusReport, setStatusReport] = useState(null)
  const [saving, setSaving] = useState(false)
  const [conflicts, setConflicts] = useState(null)
  const inputs = useRef({})

  const effectiveYearId = years.some(year => year.id === yearId)
    ? yearId
    : (years.find(year => year.status === 'active')?.id || '')

  const eligible = useMemo(() => allStudents.filter(student => {
    if (sectionId && student.sectionId !== sectionId) return false
    if (student.status === 'archived') return false
    if (student.trainingYearId && effectiveYearId && student.trainingYearId !== effectiveYearId) return false
    return true
  }), [allStudents, sectionId, effectiveYearId])

  const barmes = useMemo(() => ({
    male: activeSur20BarmeFor(db, institutionId, 'male'),
    female: activeSur20BarmeFor(db, institutionId, 'female')
  }), [db, institutionId])

  const preview = useMemo(() => {
    const result = {}
    for (const student of eligible) {
      // A row with an explicit status is saved through the status-only path;
      // pending/exempt must never be scored as a numeric result.
      if (statuses[student.id]) continue
      const text = String(values[student.id] ?? '').trim()
      if (text === '') continue
      const barme = barmes[student.gender]
      if (!barme) {
        result[student.id] = { error: t('bulk.barmeMissing') }
        continue
      }
      const raw = parseNumber(text)
      if (raw === null || raw < 0) {
        result[student.id] = { error: t('errors.invalidNumber') }
        continue
      }
      const scored = scoreFromSur20(raw, testKey, student.gender, barme)
      if (scored.score === null) {
        result[student.id] = { error: errorLabel(scored.warning, t), raw }
        continue
      }
      result[student.id] = {
        mark: scored.score,
        raw,
        unit: sur20Unit(testKey, student.gender),
        version: barme.version
      }
    }
    return result
  }, [eligible, values, statuses, barmes, testKey, t])

  const selectedStatusRows = useMemo(
    () => eligible
      .filter(student => Boolean(statuses[student.id]))
      .map(student => ({ student, status: statuses[student.id] })),
    [eligible, statuses]
  )
  const needsReason = selectedStatusRows.some(row => row.status !== 'performed')

  const filledCount = Object.keys(preview).length
  const validCount = Object.values(preview).filter(item => item.mark !== undefined).length
  const canEdit = canDo('bulk.write')

  const focusRow = (index) => {
    const student = eligible[index]
    if (student && inputs.current[student.id]) inputs.current[student.id].focus()
  }

  const onCellKeyDown = (event, index) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      focusRow(index + 1)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusRow(index + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusRow(Math.max(0, index - 1))
    }
  }

  const applyText = (text, startIndex = 0) => {
    const lines = String(text || '').replace(/\r/g, '').split('\n').filter(line => line.trim() !== '')
    if (lines.length === 0) return
    const next = { ...values }
    lines.forEach((line, offset) => {
      const cells = splitLine(line).map(cell => cell.trim())
      const student = cells.length >= 2
        ? eligible.find(item => item.code.toLowerCase() === cells[0].toLowerCase()) ||
          eligible.find(item => studentName(item, lang).toLowerCase().includes(cells[0].toLowerCase()))
        : eligible[startIndex + offset]
      if (!student || statuses[student.id]) return
      const value = cells.length >= 2 ? (cells[1] ?? '') : cells[0]
      next[student.id] = value
    })
    setValues(next)
    setReport(null)
  }

  const onGridPaste = (event) => {
    const text = event.clipboardData?.getData('text/plain') || ''
    if (!text) return
    event.preventDefault()
    applyText(text, 0)
    toast(t('bulk.pasteApplied'))
  }

  const onCellPaste = (event, index) => {
    const text = event.clipboardData?.getData('text/plain') || ''
    if (!text || !text.includes('\n')) return
    event.preventDefault()
    applyText(text, index)
    toast(t('bulk.pasteApplied'))
  }

  const save = async (overwrite = false) => {
    if (!canEdit || validCount === 0) return
    setSaving(true)
    const rows = eligible
      .filter(student => !statuses[student.id])
      .map(student => {
        const raw = String(values[student.id] ?? '').trim()
        const existing = (db.results || []).find(result => (
          result.studentId === student.id && result.testKey === testKey && result.date === date
        ))
        return {
          studentId: student.id,
          raw,
          // The bulk grid has no shuttles field; carry the existing navette
          // shuttles and exclusion flag through so re-entry never drops them.
          shuttles: existing?.shuttles ?? existing?.navette?.shuttles ?? null,
          excluded: Boolean(existing?.excluded)
        }
      })
      .filter(row => row.raw !== '')
    const result = await mutate((draft, actor) => bulkSaveResults(draft, actor, {
      institutionId,
      trainingYearId: effectiveYearId,
      sectionId: sectionId || null,
      testKey,
      date,
      rows,
      overwrite
    }))
    setSaving(false)
    if (!result.ok) {
      if (result.error === 'conflicts') {
        setConflicts(result)
        return
      }
      toast(errorLabel(result.error, t), 'error')
      return
    }
    setConflicts(null)
    setReport(result)
    setStatusReport(null)
    toast(
      result.overwrites?.length
        ? t('bulk.overwriteDone', { count: result.overwrites.length })
        : t('bulk.savedCount', { count: result.saved }),
      result.failed ? 'info' : 'success'
    )
  }

  const saveStatuses = async () => {
    if (!canEdit || !effectiveYearId || selectedStatusRows.length === 0) return
    const reason = needsReason ? statusReason.trim() : ''
    setSaving(true)
    let saved = 0
    let failed = 0
    for (const { student, status } of selectedStatusRows) {
      // Status-only path: no raw value, mark, score or BARÈME data is sent.
      const result = await mutate((draft, actor) => setStudentTestStatus(draft, actor, {
        institutionId,
        trainingYearId: effectiveYearId,
        studentId: student.id,
        testKey,
        date,
        status,
        reason
      }))
      if (result.ok) saved += 1
      else failed += 1
    }
    setSaving(false)
    setStatusReport({ saved, failed })
    toast(t('bulk.statusSavedCount', { count: saved }), failed ? 'info' : 'success')
  }

  const auditRows = (db.audit || [])
    .filter(entry => entry.institutionId === institutionId && entry.action === 'bulk_results_save')
    .slice(-6)
    .reverse()

  const clearGrid = () => {
    setValues({})
    setStatuses({})
    setStatusReason('')
    setReport(null)
    setStatusReport(null)
    setConflicts(null)
  }

  if (!canEdit) {
    return (
      <div className="page">
        <PageHeader title={t('bulk.title')} subtitle={t('bulk.subtitle')} />
        <InlineNote tone="warning"><ShieldCheck size={16} /> {t('bulk.readOnly')}</InlineNote>
      </div>
    )
  }

  return (
    <div className="page">
      <PageHeader
        title={t('bulk.title')}
        subtitle={t('bulk.subtitle')}
        actions={<Badge tone="info"><ClipboardPaste size={14} /> {t('bulk.keyboardHint')}</Badge>}
      />

      <Card>
        <div className="toolbar">
          <Field label={t('years.label')}>
            <Select value={effectiveYearId} onChange={event => {
              setYearId(event.target.value)
              setSelectedYearId(event.target.value)
              clearGrid()
            }}>
              <option value="">{t('common.select')}</option>
              {years.map(year => <option key={year.id} value={year.id}>{year.label}</option>)}
            </Select>
          </Field>
          <Field label={t('common.section')}>
            <Select value={sectionId} onChange={event => { setSectionId(event.target.value); clearGrid() }}>
              <option value="">{t('common.allSections')}</option>
              {sections.map(section => <option key={section.id} value={section.id}>{sectionName(section, lang)}</option>)}
            </Select>
          </Field>
          <Field label={t('tests.selectTest')}>
            <Select value={testKey} onChange={event => { setTestKey(event.target.value); clearGrid() }}>
              {['hold', 'forearm', 'abs', 'navette'].map(key => <option key={key} value={key}>{testLabel(key, lang)}</option>)}
            </Select>
          </Field>
          <Field label={t('common.date')}>
            <Input type="date" value={date} onChange={event => setDate(event.target.value)} />
          </Field>
        </div>

        {!effectiveYearId ? <InlineNote tone="warning">{t('bulk.noYear')}</InlineNote> : null}
        {!barmes.male || !barmes.female ? (
          <InlineNote tone="warning">{t('bulk.barmeMissing')}</InlineNote>
        ) : null}
      </Card>

      <Card
        title={t('bulk.gridTitle')}
        subtitle={t('bulk.pasteHint')}
        actions={
          <div className="row-actions">
            <Button icon={Save} onClick={() => save(false)} disabled={!canEdit || !effectiveYearId || validCount === 0 || saving}>
              {t('bulk.save', { count: validCount })}
            </Button>
            <Button variant="soft" icon={ShieldCheck} onClick={saveStatuses} disabled={!canEdit || !effectiveYearId || selectedStatusRows.length === 0 || saving}>
              {t('bulk.saveStatuses', { count: selectedStatusRows.length })}
            </Button>
          </div>
        }
      >
        <InlineNote tone="info"><ShieldCheck size={16} /> {t('bulk.statusOnlyHint')}</InlineNote>
        {needsReason ? (
          <Field label={t('results.statusReason')}>
            <Input
              value={statusReason}
              onChange={event => setStatusReason(event.target.value)}
              placeholder={t('results.statusReason')}
              disabled={!canEdit}
            />
          </Field>
        ) : null}
        {statusReport ? (
          <InlineNote tone={statusReport.failed ? 'warning' : 'success'}>
            {t('bulk.statusSavedCount', { count: statusReport.saved })}
            {statusReport.failed ? ` · ${t('bulk.statusFailedCount', { count: statusReport.failed })}` : ''}
          </InlineNote>
        ) : null}
        {eligible.length === 0 ? <Empty text={t('bulk.noEligible')} icon={Table2} /> : (
          <div className="table-wrap" onPaste={onGridPaste}>
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{t('common.code')}</th>
                  <th>{t('common.name')}</th>
                  <th>{t('common.gender')}</th>
                  <th>{t('results.status')}</th>
                  <th>{t('students.rawResult')}</th>
                  <th>{t('bulk.markPreview')}</th>
                </tr>
              </thead>
              <tbody>
                {eligible.map((student, index) => {
                  const cell = preview[student.id]
                  return (
                    <tr key={student.id}>
                      <td><small>{student.code}</small></td>
                      <td>{studentName(student, lang)}<br /><small>{sectionName((db.sections || []).find(s => s.id === student.sectionId), lang)}</small></td>
                      <td>{student.gender === 'male' ? t('common.male') : t('common.female')}</td>
                      <td>
                        <Select
                          value={statuses[student.id] || ''}
                          disabled={!canEdit}
                          onChange={event => {
                            const nextStatus = event.target.value
                            setStatuses(current => {
                              const updated = { ...current }
                              if (nextStatus) updated[student.id] = nextStatus
                              else delete updated[student.id]
                              return updated
                            })
                            setValues(current => {
                              const updated = { ...current }
                              delete updated[student.id]
                              return updated
                            })
                            setReport(null)
                            setStatusReport(null)
                          }}
                          aria-label={`${studentName(student, lang)} ${t('results.status')}`}
                        >
                          <option value="">{t('common.none')}</option>
                          {RESULT_STATUSES.map(status => (
                            <option key={status} value={status}>{t(STATUS_LABEL_KEYS[status])}</option>
                          ))}
                        </Select>
                      </td>
                      <td>
                        <input
                          ref={element => { inputs.current[student.id] = element }}
                          disabled={!canEdit || Boolean(statuses[student.id])}
                          className="input input-cell"
                          inputMode="decimal"
                          value={values[student.id] ?? ''}
                          onChange={event => {
                            setValues(current => ({ ...current, [student.id]: event.target.value }))
                            setReport(null)
                          }}
                          onKeyDown={event => onCellKeyDown(event, index)}
                          onPaste={event => onCellPaste(event, index)}
                          aria-label={`${studentName(student, lang)} ${t('students.rawResult')}`}
                        />
                      </td>
                      <td>
                        {statuses[student.id]
                          ? <Badge tone={statuses[student.id] === 'performed' ? 'success' : statuses[student.id] === 'pending' ? 'warning' : 'neutral'}>
                              {t(STATUS_LABEL_KEYS[statuses[student.id]])}
                            </Badge>
                          : cell?.mark !== undefined
                            ? <Badge tone="success">{cell.mark}/20 <small>{cell.unit}</small></Badge>
                            : cell?.error ? <Badge tone="warning">{cell.error}</Badge> : <span className="muted">—</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          {t('bulk.filledRows', { count: filledCount })} · {t('bulk.validRows', { count: validCount })}
        </p>
      </Card>

      {report ? (
        <Card title={t('bulk.reportTitle')} subtitle={t('bulk.reportSubtitle')}>
          <div className="inline-summary">
            <span>{t('bulk.savedRows')}: <strong>{report.saved}</strong></span>
            <span>{t('bulk.failedRows')}: <strong>{report.failed}</strong></span>
            <span>{t('bulk.overwrites')}: <strong>{report.overwrites?.length || 0}</strong></span>
          </div>
          {report.overwrites?.length ? (
            <InlineNote tone="warning">{t('bulk.overwriteDone', { count: report.overwrites.length })}</InlineNote>
          ) : null}
          {report.failures.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead><tr><th>{t('common.name')}</th><th>{t('students.rawResult')}</th><th>{t('common.error')}</th></tr></thead>
                <tbody>
                  {report.failures.map((failure, index) => {
                    const student = allStudents.find(item => item.id === failure.studentId)
                    return (
                      <tr key={`${failure.studentId}-${index}`}>
                        <td>{student ? studentName(student, lang) : failure.studentId}</td>
                        <td>{failure.raw ?? '—'}</td>
                        <td>{errorLabel(failure.error, t)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card title={t('bulk.auditTitle')} subtitle={t('bulk.auditSubtitle')}>
        {auditRows.length === 0 ? <Empty text={t('audit.noEntries')} icon={FileSpreadsheet} /> : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead><tr><th>{t('audit.timestamp')}</th><th>{t('audit.actor')}</th><th>{t('nav.tests')}</th><th>{t('common.count')}</th></tr></thead>
              <tbody>
                {auditRows.map(entry => {
                  const actor = (db.users || []).find(user => user.id === entry.actorId)
                  return (
                    <tr key={entry.id}>
                      <td><small>{entry.at}</small></td>
                      <td>{actor?.name || '—'}</td>
                      <td>{entry.oldValue?.testKey ? testLabel(entry.oldValue.testKey, lang) : '—'}</td>
                      <td>{entry.newValue?.saved ?? '—'} / {entry.oldValue?.attempted ?? '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(conflicts)}
        title={t('bulk.conflictsTitle')}
        onClose={() => setConflicts(null)}
        wide
        footer={(
          <>
            <Button variant="ghost" onClick={() => setConflicts(null)}>{t('common.cancel')}</Button>
            <Button variant="warning" icon={AlertTriangle} onClick={() => save(true)} disabled={saving}>
              {t('bulk.conflictsConfirm', { count: conflicts?.conflicts?.length || 0 })}
            </Button>
          </>
        )}
      >
        {conflicts ? (
          <div className="form-stack">
            <InlineNote tone="warning"><AlertTriangle size={16} /> {t('bulk.conflictsBody')}</InlineNote>
            <div className="inline-summary">
              <span>{t('bulk.conflictsCount')}: <strong>{conflicts.conflicts.length}</strong></span>
              <span>{t('bulk.savedRows')}: <strong>{conflicts.prepared - conflicts.conflicts.length}</strong></span>
              <span>{t('bulk.failedRows')}: <strong>{conflicts.failures?.length || 0}</strong></span>
            </div>
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{t('common.name')}</th>
                    <th>{t('tests.overwriteExisting')}</th>
                    <th>{t('tests.overwriteIncoming')}</th>
                  </tr>
                </thead>
                <tbody>
                  {conflicts.conflicts.map((conflict, index) => {
                    const student = allStudents.find(item => item.id === conflict.studentId)
                    return (
                      <tr key={`${conflict.studentId}-${index}`}>
                        <td>{student ? studentName(student, lang) : conflict.studentName}</td>
                        <td>
                          {conflict.existing?.raw ?? '—'} → {formatScore(conflict.existing?.score)} /20
                        </td>
                        <td>
                          {conflict.incoming?.raw ?? '—'} → {formatScore(conflict.incoming?.score)} /20
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}
