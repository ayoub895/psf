import React, { useMemo, useState } from 'react'
import {
  Lock
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  formatScore
} from '../lib/calc.js'
import {
  listStudents,
  sectionName,
  setResultStatus,
  statusHistoryFor,
  studentName
} from '../lib/db.js'
import {
  exportResultsCsv,
  exportResultsDocx,
  exportResultsPdf,
  exportResultsXlsx,
  testLabel
} from '../lib/reports.js'
import ExportMenu from '../components/ExportMenu.jsx'
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  PageHeader,
  Select
} from '../components/ui.jsx'

export default function ResultsPage() {
  const { db, user, institutionId, lang, t, mutate, toast, canDo, selectedYearId } = useApp()
  const students = listStudents(db, institutionId)
  const sections = (db.sections || []).filter(s => s.institutionId === institutionId)
  const [sectionFilter, setSectionFilter] = useState('')
  const [studentFilter, setStudentFilter] = useState('')
  const [testFilter, setTestFilter] = useState('')

  const rows = useMemo(() => {
    const scopedStudents = students.filter(student => {
      if (sectionFilter && student.sectionId !== sectionFilter) return false
      if (studentFilter && student.id !== studentFilter) return false
      return true
    })
    const ids = new Set(scopedStudents.map(s => s.id))
    return (db.results || [])
      .filter(r => r.institutionId === institutionId && ids.has(r.studentId))
      .filter(r => !testFilter || r.testKey === testFilter)
      .sort((a, b) => `${b.date}${b.recordedAt}`.localeCompare(`${a.date}${a.recordedAt}`))
      .map(result => ({ result, student: scopedStudents.find(s => s.id === result.studentId) }))
      .filter(row => row.student)
  }, [db, institutionId, students, sectionFilter, studentFilter, testFilter])

  const exportRows = async kind => {
    const options = {
      actor: user,
      institutionId,
      lang,
      sectionId: sectionFilter || null,
      studentId: studentFilter || null,
      testKey: testFilter || null,
      trainingYearId: selectedYearId || null
    }
    if (kind === 'csv') exportResultsCsv(db, options)
    else if (kind === 'xlsx') await exportResultsXlsx(db, options)
    else if (kind === 'pdf') await exportResultsPdf(db, options)
    else if (kind === 'docx') await exportResultsDocx(db, options)
  }

  const changeStatus = async (result, status) => {
    const reason = window.prompt(t('results.statusReason'))
    // Cancel (null) aborts entirely: no mutation, no empty reason, no write.
    if (reason === null) return
    if (!reason.trim()) {
      toast(t('errors.requiredFields'), 'error')
      return
    }
    const res = await mutate((draft, actor) => setResultStatus(draft, actor, result.id, status, reason.trim()))
    if (res.ok) toast(t('common.saved'))
    else toast(t('errors.forbidden'), 'error')
  }

  return (
    <div className="page">
      <PageHeader
        title={t('results.title')}
        subtitle={t('results.subtitle')}
        actions={canDo('reports.export') ? (
          <ExportMenu
            formats={['xlsx', 'csv', 'pdf', 'docx']}
            onExport={exportRows}
            disabled={rows.length === 0}
            disabledReason={rows.length === 0 ? t('results.noResults') : ''}
          />
        ) : null}
      />

      <Card>
        <div className="toolbar">
          <Field label={t('common.section')}>
            <Select value={sectionFilter} onChange={e => setSectionFilter(e.target.value)}>
              <option value="">{t('common.allSections')}</option>
              {sections.map(section => <option key={section.id} value={section.id}>{sectionName(section, lang)}</option>)}
            </Select>
          </Field>
          <Field label={t('tests.selectStudent')}>
            <Select value={studentFilter} onChange={e => setStudentFilter(e.target.value)}>
              <option value="">{t('results.allStudents')}</option>
              {students.map(student => <option key={student.id} value={student.id}>{studentName(student, lang)} — {student.code}</option>)}
            </Select>
          </Field>
          <Field label={t('tests.selectTest')}>
            <Select value={testFilter} onChange={e => setTestFilter(e.target.value)}>
              <option value="">{t('results.allTests')}</option>
              {['hold', 'forearm', 'abs', 'navette'].map(key => <option key={key} value={key}>{testLabel(key, lang)}</option>)}
            </Select>
          </Field>
        </div>

        {!canDo('results.write') ? (
          <p className="muted small"><Lock size={14} /> {t('tests.viewOnly')}</p>
        ) : null}

        {rows.length === 0 ? <Empty text={t('results.noResults')} /> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('common.date')}</th>
                  <th>{t('common.name')}</th>
                  <th>{t('nav.tests')}</th>
                  <th>{t('students.rawResult')}</th>
                  <th>{t('students.assignedScore')}</th>
                  <th>{t('results.mark')}</th>
                  <th>{t('results.warning')}</th>
                  <th>{t('results.barmeVersion')}</th>
                  <th>{t('results.status')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ result, student }) => (
                  <tr key={result.id}>
                    <td>{result.date}</td>
                    <td>{studentName(student, lang)}<br /><small>{student.code}</small></td>
                    <td>
                      {testLabel(result.testKey, lang)}
                      {result.testKey === 'navette' && result.navette ? (
                        <><br /><small>{formatScore(result.navette.speedKmh)} km/h · {formatScore(result.navette.speedMs, 3)} m/s</small></>
                      ) : null}
                    </td>
                    <td>{result.raw}</td>
                    <td>
                      {result.score === null
                        ? <Badge tone="warning">{t('tests.unscored')}</Badge>
                        : <strong>{formatScore(result.score)}</strong>}
                      {result.excluded ? <Badge tone="warning">{t('students.excluded')}</Badge> : null}
                    </td>
                    <td>{result.mark ?? '—'}</td>
                    <td><small>{result.warning || '—'}</small></td>
                    <td>
                      {result.barmeVersion
                        ? <Badge tone="info">SUR20 v{result.barmeVersion} · {result.barmeGender || '—'}</Badge>
                        : <Badge tone="warning">{t('results.versionMissing')}</Badge>}
                    </td>
                    <td>
                      <Badge tone={result.status === 'performed' ? 'success' : result.status === 'pending' ? 'warning' : 'neutral'}>
                        {t(result.status === 'exempt' ? 'results.markExempt' : result.status === 'pending' ? 'results.markPending' : 'results.markPerformed')}
                      </Badge>
                      {statusHistoryFor(db, result.id).length > 0 ? (
                        <details>
                          <summary className="muted small">{t('results.statusHistory')}</summary>
                          {statusHistoryFor(db, result.id).map(entry => (
                            <small key={entry.id} dir="auto">
                              {entry.at} · {entry.previousStatus} → {entry.newStatus}
                              {entry.reason ? ` · ${entry.reason}` : ''}
                            </small>
                          ))}
                        </details>
                      ) : null}
                    </td>
                    <td>
                      {canDo('results.write') ? (
                        <div className="row-actions">
                          <Button size="sm" variant="ghost" onClick={() => changeStatus(result, 'performed')}>{t('results.markPerformed')}</Button>
                          <Button size="sm" variant="ghost" onClick={() => changeStatus(result, 'pending')}>{t('results.markPending')}</Button>
                          <Button size="sm" variant="ghost" onClick={() => changeStatus(result, 'exempt')}>{t('results.markExempt')}</Button>
                        </div>
                      ) : <span className="muted">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">{t('results.historical')} · {t('results.unscoredNotice')}</p>
      </Card>
    </div>
  )
}
