import React, { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  CalendarCheck,
  CheckCircle2,
  Clock3,
  Save,
  Search,
  Trash2,
  UserCheck,
  XCircle
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  todayISO
} from '../lib/calc.js'
import {
  deleteAttendance,
  listStudents,
  markRehabHandled,
  saveAttendance,
  sectionName,
  studentName,
  studentSummary
} from '../lib/db.js'
import {
  downloadExport,
  attendanceExportDefinition
} from '../lib/export/index.js'
import ExportMenu from '../components/ExportMenu.jsx'
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Input,
  PageHeader,
  Select,
  Stat
} from '../components/ui.jsx'

const STATUS_OPTIONS = ['present', 'absent', 'late']
// Exactly four selectable reasons. An empty value means an ordinary absence:
// the student is absent without an additional reason.
const ABSENCE_REASONS = ['permission', 'duty', 'maladie', 'exempt']
const LEGACY_ABSENCE_REASONS = ['ordinary']
const ALL_ABSENCE_REASONS = [...ABSENCE_REASONS, ...LEGACY_ABSENCE_REASONS]

function normalizeCode(value) {
  return String(value || '').trim().toLowerCase()
}

function isPositiveInt(value) {
  if (value === '' || value === null || value === undefined) return false
  const number = Number(value)
  return Number.isInteger(number) && number > 0
}

export default function AttendancePage() {
  const { db, institutionId, lang, t, mutate, toast, canDo, selectedYearId, setSelectedYearId, route } = useApp()
  const sections = useMemo(
    () => (db.sections || []).filter(s => s.institutionId === institutionId),
    [db.sections, institutionId]
  )
  const sessions = useMemo(
    () => (db.sessions || [])
      .filter(session => session.institutionId === institutionId)
      .sort((a, b) => `${b.date}${b.start}`.localeCompare(`${a.date}${a.start}`)),
    [db.sessions, institutionId]
  )
  const trainingYears = useMemo(
    () => (db.trainingYears || [])
      .filter(year => year.institutionId === institutionId)
      .sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || ''))),
    [db.trainingYears, institutionId]
  )
  const [date, setDate] = useState(todayISO())
  const [sectionId, setSectionId] = useState(sections[0]?.id || '')
  const [draft, setDraft] = useState({})
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [quickCode, setQuickCode] = useState('')
  const [quickStatus, setQuickStatus] = useState('present')
  // Optional explicit session link (one attendance record per student/day).
  const [sessionId, setSessionId] = useState(route?.id || '')
  const effectiveSession = sessions.find(session => session.id === sessionId) || null
  const changeSession = nextId => {
    setSessionId(nextId || '')
    const found = sessions.find(session => session.id === nextId)
    if (found) {
      setDate(found.date)
      setSectionId(found.sectionId || '')
      if (found.trainingYearId) setSelectedYearId(found.trainingYearId)
    }
  }

  useEffect(() => {
    if (!sections.some(section => section.id === sectionId)) setSectionId(sections[0]?.id || '')
  }, [sections, sectionId])

  useEffect(() => {
    if (!selectedYearId && trainingYears[0]?.id) setSelectedYearId(trainingYears[0].id)
  }, [selectedYearId, trainingYears, setSelectedYearId])

  const students = useMemo(
    () => listStudents(db, institutionId).filter(s => s.sectionId === sectionId),
    [db, institutionId, sectionId]
  )

  const filteredStudents = useMemo(() => {
    const needle = normalizeCode(search)
    if (!needle) return students
    return students.filter(student => {
      const name = studentName(student, lang).toLowerCase()
      return normalizeCode(student.code).includes(needle) || name.includes(needle)
    })
  }, [students, search, lang])

  useEffect(() => {
    const next = {}
    for (const student of students) {
      const existing = (db.attendance || []).find(a =>
        a.studentId === student.id
        && a.date === date
        && (!selectedYearId || a.trainingYearId === selectedYearId)
      )
      next[student.id] = existing
        ? {
            status: existing.status,
            minutesLate: existing.minutesLate ?? '',
            absenceReason: existing.absenceReason || '',
            note: existing.note || ''
          }
        : { status: 'present', minutesLate: '', absenceReason: '', note: '' }
    }
    setDraft(next)
  }, [students, date, db.attendance, selectedYearId])

  const setStudent = (id, patch) => setDraft(current => ({
    ...current,
    [id]: { ...current[id], ...patch }
  }))

  const applyQuickCode = event => {
    event.preventDefault()
    const code = normalizeCode(quickCode)
    if (!code) return
    const student = students.find(item => normalizeCode(item.code) === code)
    if (!student) {
      toast(t('errors.studentNotFound'), 'error')
      return
    }
    setStudent(student.id, {
      status: quickStatus,
      minutesLate: quickStatus === 'late' ? (draft[student.id]?.minutesLate || 1) : '',
      absenceReason: quickStatus === 'absent' ? (draft[student.id]?.absenceReason || '') : ''
    })
    setQuickCode('')
  }

  const bulk = status => {
    const next = { ...draft }
    for (const student of students) {
      next[student.id] = {
        ...(next[student.id] || { status: 'present', minutesLate: '', absenceReason: '', note: '' }),
        status,
        minutesLate: status === 'late' ? (next[student.id]?.minutesLate || 1) : '',
        absenceReason: status === 'absent' ? (next[student.id]?.absenceReason || '') : ''
      }
    }
    setDraft(next)
  }

  const invalidLateIds = useMemo(() => new Set(
    students
      .filter(student => draft[student.id]?.status === 'late' && !isPositiveInt(draft[student.id]?.minutesLate))
      .map(student => student.id)
  ), [students, draft])

  const stats = useMemo(() => {
    let present = 0; let absent = 0; let late = 0
    for (const student of students) {
      const status = draft[student.id]?.status || 'present'
      if (status === 'present') present += 1
      if (status === 'absent') absent += 1
      if (status === 'late') late += 1
    }
    return { present, absent, late }
  }, [students, draft])

  const save = async () => {
    if (invalidLateIds.size > 0) {
      toast(t('errors.lateMinutesPositive'), 'error')
      return
    }
    setBusy(true)
    const result = await mutate((current, actor) => saveAttendance(current, actor, {
      date,
      sectionId,
      trainingYearId: selectedYearId,
      sessionId: effectiveSession?.id || null,
      records: students.map(student => ({
        studentId: student.id,
        ...(draft[student.id] || { status: 'present', absenceReason: '' })
      }))
    }))
    setBusy(false)
    if (result.ok) toast(t('common.saved'))
    else if (result.error === 'minutes_late') toast(t('errors.lateMinutesPositive'), 'error')
    else if (result.error === 'training_year' || result.error === 'no_training_year') toast(t('errors.trainingYearRequired'), 'error')
    else if (result.error === 'note_too_long') toast(t('errors.noteTooLong'), 'error')
    else if (result.error === 'student_scope') toast(t('errors.studentScope'), 'error')
    else if (result.error === 'session_scope') toast(t('errors.sessionScope'), 'error')
    else if (result.error === 'absence_reason') toast(t('errors.absenceReason'), 'error')
    else toast(t('errors.generic'), 'error')
  }

  const removeAttendance = async record => {
    if (!record || !window.confirm(t('attendance.deleteConfirm'))) return
    const result = await mutate((current, actor) => deleteAttendance(current, actor, record.id))
    if (result.ok) toast(t('common.deleted'))
    else toast(t('errors.forbidden'), 'error')
  }

  const resolveRehab = async studentId => {
    const summary = studentSummary(db, db.students.find(s => s.id === studentId), { trainingYearId: selectedYearId })
    if (!summary.rehab.triggeredAt) return
    const result = await mutate((current, actor) => markRehabHandled(current, actor, studentId, summary.rehab.triggeredAt))
    if (result.ok) toast(t('attendance.rehabHandled'))
  }

  const rehabHistoryFor = studentId => (db.rehabHandled || [])
    .filter(item => item.studentId === studentId)
    .sort((a, b) => String(b.triggeredAt || '').localeCompare(String(a.triggeredAt || '')))

  const exportAttendance = async format => {
    const institution = (db.institutions || []).find(i => i.id === institutionId)
    const year = (db.trainingYears || []).find(y => y.id === selectedYearId)
    const section = (db.sections || []).find(s => s.id === sectionId)
    const def = attendanceExportDefinition({
      db,
      lang,
      institutionId,
      institution: institution ? (lang === 'ar' ? institution.nameAr : institution.nameFr) : '',
      year: year?.label || year?.name || '',
      sectionId: sectionId || null,
      trainingYearId: selectedYearId || null,
      dateFrom: date || '',
      dateTo: date || '',
      filters: [
        section ? `${t('common.section')}: ${sectionName(section, lang)}` : '',
        date ? `${t('common.date')}: ${date}` : ''
      ].filter(Boolean)
    })
    await downloadExport(def, format)
  }

  return (
    <div className="page">
      <PageHeader
        icon={CalendarCheck}
        title={t('attendance.title')}
        subtitle={t('attendance.subtitle')}
        actions={(
          <div className="row-actions">
            {canDo('reports.export') ? (
              <ExportMenu
                formats={['xlsx', 'csv', 'pdf', 'docx']}
                onExport={exportAttendance}
                disabled={(db.attendance || []).length === 0}
                disabledReason={(db.attendance || []).length === 0 ? t('common.noData') : ''}
              />
            ) : null}
            <Button icon={Save} onClick={save} disabled={busy || !canDo('attendance.write') || students.length === 0}>{t('common.save')}</Button>
          </div>
        )}
      />

      <div className="stats-grid stats-grid-4">
        <Stat icon={UserCheck} label={t('common.present')} value={stats.present} tone="success" />
        <Stat icon={XCircle} label={t('common.absent')} value={stats.absent} tone="danger" />
        <Stat icon={Clock3} label={t('common.late')} value={stats.late} tone="warning" />
        <Stat icon={Activity} label={t('students.title')} value={students.length} tone="info" />
      </div>

      <Card>
        <div className="toolbar wrap">
          <Field label={t('attendance.session')}>
            <Select value={effectiveSession?.id || ''} onChange={event => changeSession(event.target.value)}>
              <option value="">{t('attendance.noSession')}</option>
              {sessions.map(session => (
                <option key={session.id} value={session.id}>
                  {session.date} {session.start} — {sectionName(sections.find(s => s.id === session.sectionId), lang)} — {session.coachName}{session.topic ? ` — ${session.topic}` : ''}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('attendance.trainingYear')}>
            <Select value={selectedYearId || ''} onChange={e => setSelectedYearId(e.target.value || null)}>
              <option value="">{t('common.select')}</option>
              {trainingYears.map(year => <option key={year.id} value={year.id}>{year.label || year.name}</option>)}
            </Select>
          </Field>
          <Field label={t('common.date')}><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
          <Field label={t('students.section')}>
            <Select value={sectionId} onChange={e => setSectionId(e.target.value)}>
              <option value="">{t('common.select')}</option>
              {sections.map(section => <option key={section.id} value={section.id}>{sectionName(section, lang)}</option>)}
            </Select>
          </Field>
          <Field label={t('common.search')}>
            <Input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('attendance.searchPlaceholder')} />
          </Field>
          <div className="toolbar-actions">
            <Button variant="ghost" size="sm" onClick={() => bulk('present')}>{t('attendance.markAllPresent')}</Button>
            <Button variant="ghost" size="sm" onClick={() => bulk('absent')}>{t('common.absent')}</Button>
            <Button variant="ghost" size="sm" onClick={() => bulk('late')}>{t('common.late')}</Button>
          </div>
        </div>

        <form className="toolbar wrap" onSubmit={applyQuickCode}>
          <Field label={t('attendance.quickCode')}>
            <Input value={quickCode} onChange={e => setQuickCode(e.target.value)} placeholder={t('students.code')} dir="ltr" />
          </Field>
          <Field label={t('common.status')}>
            <Select value={quickStatus} onChange={e => setQuickStatus(e.target.value)}>
              {STATUS_OPTIONS.map(status => <option key={status} value={status}>{t(`common.${status}`)}</option>)}
            </Select>
          </Field>
          <div className="toolbar-actions">
            <Button type="submit" variant="secondary" size="sm" icon={Search}>{t('attendance.applyCode')}</Button>
          </div>
        </form>

        {!sectionId ? <Empty text={t('students.section')} icon={CalendarCheck} /> : filteredStudents.length === 0 ? <Empty text={t('common.noData')} icon={CalendarCheck} /> : (
          <div className="table-wrap">
            <table className="data-table attendance-table compact">
              <thead>
                <tr>
                  <th>{t('students.code')}</th>
                  <th>{t('students.name')}</th>
                  <th>{t('common.status')}</th>
                  <th>{t('attendance.minutesLate')}</th>
                  <th>{t('attendance.absenceReason')}</th>
                  <th>{t('common.note')}</th>
                  <th>{t('attendance.rehab')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map(student => {
                  const row = draft[student.id] || { status: 'present', minutesLate: '', absenceReason: '', note: '' }
                  const summary = studentSummary(db, student, { trainingYearId: selectedYearId })
                  const rehab = summary.rehab
                  const history = rehabHistoryFor(student.id)
                  const lateInvalid = row.status === 'late' && !isPositiveInt(row.minutesLate)
                  const existingRecord = (db.attendance || []).find(record =>
                    record.studentId === student.id
                    && record.date === date
                    && (!selectedYearId || record.trainingYearId === selectedYearId)
                  )
                  return (
                    <tr key={student.id}>
                      <td><code dir="ltr">{student.code}</code></td>
                      <td>
                        <div className="student-cell">
                          <span>{studentName(student, lang)}</span>
                          <small className="muted">{summary.counts.present}/{summary.counts.total}</small>
                        </div>
                      </td>
                      <td>
                        <div className="status-pill-group">
                          {STATUS_OPTIONS.map(status => (
                            <button
                              key={status}
                              type="button"
                              className={`status-pill status-${status} ${row.status === status ? 'active' : ''}`}
                              onClick={() => setStudent(student.id, {
                                status,
                                minutesLate: status === 'late' ? (row.minutesLate || 1) : '',
                                absenceReason: status === 'absent' ? (row.absenceReason || '') : ''
                              })}
                            >
                              {t(`common.${status}`)}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td>
                        <Input
                          type="number"
                          min="1"
                          step="1"
                          value={row.minutesLate}
                          disabled={row.status !== 'late'}
                          onChange={e => setStudent(student.id, { minutesLate: e.target.value })}
                          placeholder="—"
                        />
                        {lateInvalid ? <small className="form-error">{t('errors.lateMinutesPositive')}</small> : null}
                      </td>
                      <td>
                        <Select
                          aria-label={`${t('attendance.absenceReason')} — ${studentName(student, lang)}`}
                          value={row.absenceReason || ''}
                          disabled={row.status !== 'absent'}
                          onChange={e => setStudent(student.id, { absenceReason: e.target.value })}
                        >
                          <option value="">{t('attendance.absenceNone')}</option>
                          {LEGACY_ABSENCE_REASONS.includes(row.absenceReason) && !ABSENCE_REASONS.includes(row.absenceReason)
                            ? <option key={row.absenceReason} value={row.absenceReason}>{t(`attendance.absence${row.absenceReason.charAt(0).toUpperCase() + row.absenceReason.slice(1)}`)}</option>
                            : null}
                          {ABSENCE_REASONS.map(reason => <option key={reason} value={reason}>{t(`attendance.absence${reason.charAt(0).toUpperCase() + reason.slice(1)}`)}</option>)}
                        </Select>
                      </td>
                      <td><Input value={row.note} onChange={e => setStudent(student.id, { note: e.target.value })} placeholder={t('common.note')} maxLength={2000} /></td>
                      <td>
                        {summary.rehab.triggeredAt ? (
                          <div className="rehab-cell">
                            <Badge tone={summary.rehab.markerSessionsLeft > 0 ? 'warning' : 'success'}>
                              {summary.rehab.handled ? t('attendance.rehabHandled') : t('attendance.rehabAlert', { count: summary.rehab.markerSessionsLeft })}
                            </Badge>
                            <small className="muted">{t('attendance.rehabTriggeredAt')}: {summary.rehab.triggeredAt}</small>
                            {history.length > 0 ? (
                              <small className="muted">{t('attendance.rehabHistory')}: {history.map(item => item.triggeredAt).join(', ')}</small>
                            ) : null}
                            {!summary.rehab.handled ? (
                              <Button size="sm" variant="ghost" onClick={() => resolveRehab(student.id)}>
                                {t('attendance.markHandled')}
                              </Button>
                            ) : null}
                          </div>
                        ) : history.length > 0 ? (
                          <div className="rehab-cell">
                            <Badge tone="neutral">{t('attendance.rehabHandled')}</Badge>
                            <small className="muted">{t('attendance.rehabHistory')}: {history.map(item => item.triggeredAt).join(', ')}</small>
                          </div>
                        ) : <span className="muted">—</span>}
                      </td>
                      <td>
                        {existingRecord && canDo('attendance.write') ? (
                          <button className="icon-btn danger" title={t('common.delete')} onClick={() => removeAttendance(existingRecord)}>
                            <Trash2 size={15} />
                          </button>
                        ) : <span className="muted">—</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {invalidLateIds.size > 0 ? <div className="form-error" role="alert">{t('errors.lateMinutesPositive')}</div> : null}
      </Card>
    </div>
  )
}
