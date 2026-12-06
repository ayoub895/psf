import React, { useMemo, useState } from 'react'
import {
  CalendarPlus,
  ClipboardCheck,
  Clock3,
  Pencil,
  Trash2
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  todayISO
} from '../lib/calc.js'
import {
  addSession,
  canManageSession,
  deleteSession,
  sectionName,
  updateSession
} from '../lib/db.js'
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Input,
  Modal,
  PageHeader,
  Select
} from '../components/ui.jsx'

function durationBetween(start, end) {
  if (!start || !end) return null
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  return eh * 60 + em - (sh * 60 + sm)
}

function emptyForm(sections) {
  return {
    sectionId: sections[0]?.id || '',
    date: todayISO(),
    start: '09:00',
    end: '10:00',
    topic: '',
    trainingType: '',
    note: ''
  }
}

export default function SessionsPage() {
  const { db, user, institutionId, lang, t, mutate, toast, canDo, navigate } = useApp()
  const sections = (db.sections || []).filter(s => s.institutionId === institutionId)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(() => emptyForm(sections))
  const [error, setError] = useState('')

  const sessions = useMemo(
    () => (db.sessions || [])
      .filter(s => s.institutionId === institutionId)
      .sort((a, b) => `${b.date}${b.start}`.localeCompare(`${a.date}${a.start}`)),
    [db, institutionId]
  )

  const preview = durationBetween(form.start, form.end)

  const openAdd = () => {
    setEditing(null)
    setForm(emptyForm(sections))
    setError('')
    setOpen(true)
  }

  const openEdit = session => {
    setEditing(session)
    setForm({
      sectionId: session.sectionId || sections[0]?.id || '',
      date: session.date,
      start: session.start,
      end: session.end,
      topic: session.topic || '',
      trainingType: session.trainingType || '',
      note: session.note || ''
    })
    setError('')
    setOpen(true)
  }

  const closeModal = () => {
    setOpen(false)
    setEditing(null)
    setError('')
  }

  const save = async event => {
    event.preventDefault()
    setError('')
    if (!preview || preview <= 0) {
      setError(t('sessions.invalidTime'))
      return
    }
    const result = await mutate((draft, actor) => (
      editing
        ? updateSession(draft, actor, editing.id, form)
        : addSession(draft, actor, form)
    ))
    if (result.ok) {
      toast(t('common.saved'))
      closeModal()
    } else if (result.error === 'time') {
      setError(t('sessions.invalidTime'))
    } else if (result.error === 'forbidden') {
      setError(t('errors.forbidden'))
    } else if (result.error === 'note_too_long') {
      setError(t('errors.noteTooLong'))
    } else {
      setError(t('errors.requiredFields'))
    }
  }

  const remove = async session => {
    if (!window.confirm(t('sessions.deleteConfirm'))) return
    const result = await mutate((draft, actor) => deleteSession(draft, actor, session.id))
    if (result.ok) toast(t('common.deleted'))
    else toast(t('errors.forbidden'), 'error')
  }

  return (
    <div className="page">
      <PageHeader
        title={t('sessions.title')}
        subtitle={t('sessions.subtitle')}
        actions={canDo('sessions.write') ? <Button icon={CalendarPlus} onClick={openAdd}>{t('sessions.addSession')}</Button> : null}
      />

      <Card>
        {sessions.length === 0 ? <Empty text={t('sessions.noSessions')} icon={Clock3} /> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('sessions.date')}</th>
                  <th>{t('common.section')}</th>
                  <th>{t('sessions.coachName')}</th>
                  <th>{t('sessions.startTime')}</th>
                  <th>{t('sessions.endTime')}</th>
                  <th>{t('sessions.durationMin')}</th>
                  <th>{t('sessions.topic')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map(session => {
                  const manageable = canManageSession(user, session)
                  return (
                    <tr key={session.id}>
                      <td>{session.date}</td>
                      <td>{sectionName((db.sections || []).find(s => s.id === session.sectionId), lang)}</td>
                      <td>
                        {session.coachName}
                        {session.coachId === user.id ? <small className="muted"> ({t('sessions.you')})</small> : null}
                      </td>
                      <td>{session.start}</td>
                      <td>{session.end}</td>
                      <td><Badge tone="info">{session.durationMin} {t('common.minutes')}</Badge></td>
                      <td>
                        {session.topic || '—'}
                        {session.trainingType ? <><br /><small className="muted">{session.trainingType}</small></> : null}
                        {session.note ? <><br /><small className="muted">{session.note}</small></> : null}
                      </td>
                      <td>
                        <div className="row-actions">
                          {canDo('attendance.write') ? (
                            <button className="icon-btn" title={t('sessions.attendance')} aria-label={t('sessions.attendance')} onClick={() => navigate('attendance', session.id)}>
                              <ClipboardCheck size={15} />
                            </button>
                          ) : null}
                          {manageable ? (
                            <>
                              <button className="icon-btn" title={t('common.edit')} onClick={() => openEdit(session)}>
                                <Pencil size={15} />
                              </button>
                              <button className="icon-btn danger" title={t('common.delete')} onClick={() => remove(session)}>
                                <Trash2 size={15} />
                              </button>
                            </>
                          ) : null}
                          {!manageable && !canDo('attendance.write') ? <span className="muted">—</span> : null}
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

      <Modal
        open={open}
        title={editing ? t('sessions.editSession') : t('sessions.addSession')}
        onClose={closeModal}
        footer={(
          <>
            <Button variant="ghost" onClick={closeModal}>{t('common.cancel')}</Button>
            <Button type="submit" form="session-form">{t('common.save')}</Button>
          </>
        )}
      >
        <form id="session-form" className="form-stack" onSubmit={save}>
          <Field label={t('common.section')} required>
            <Select value={form.sectionId} onChange={e => setForm({ ...form, sectionId: e.target.value })} required>
              {sections.map(section => <option key={section.id} value={section.id}>{sectionName(section, lang)}</option>)}
            </Select>
          </Field>
          <Field label={t('sessions.date')} required>
            <Input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} required />
          </Field>
          <div className="form-grid">
            <Field label={t('sessions.startTime')} required>
              <Input type="time" value={form.start} onChange={e => setForm({ ...form, start: e.target.value })} required />
            </Field>
            <Field label={t('sessions.endTime')} required>
              <Input type="time" value={form.end} onChange={e => setForm({ ...form, end: e.target.value })} required />
            </Field>
          </div>
          <Field label={t('sessions.topic')}>
            <Input value={form.topic || ''} onChange={e => setForm({ ...form, topic: e.target.value })} maxLength={500} />
          </Field>
          <Field label={t('sessions.trainingType')}>
            <Input value={form.trainingType || ''} onChange={e => setForm({ ...form, trainingType: e.target.value })} maxLength={500} />
          </Field>
          <Field label={t('sessions.note')}>
            <textarea className="input textarea" rows={3} value={form.note || ''} onChange={e => setForm({ ...form, note: e.target.value })} maxLength={2000} />
          </Field>
          <Field label={t('sessions.coachName')}>
            <Input value={editing ? editing.coachName : user.name} readOnly />
          </Field>
          <div className="inline-summary">
            <span>{t('sessions.durationMin')}: <strong>{preview && preview > 0 ? preview : '—'}</strong></span>
          </div>
          {error ? <div className="form-error">{error}</div> : null}
        </form>
      </Modal>
    </div>
  )
}
