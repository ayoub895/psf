import React, { useMemo, useState } from 'react'
import {
  LockKeyhole,
  NotebookPen,
  Trash2
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  addNotebookEntry,
  deleteNotebookEntry,
  notebookEntriesFor,
  updateNotebookEntry
} from '../lib/db.js'
import {
  Button,
  Card,
  Empty,
  Field,
  Input,
  Modal,
  PageHeader,
  Textarea
} from '../components/ui.jsx'

export default function NotebookPage() {
  const { t, db, user, mutate, toast } = useApp()
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form, setForm] = useState({ title: '', text: '' })
  const entries = useMemo(() => notebookEntriesFor(db, user), [db, user])

  const close = () => {
    setOpen(false)
    setEditingId(null)
    setForm({ title: '', text: '' })
  }

  const save = async event => {
    event.preventDefault()
    const result = await mutate((draft, actor) => editingId
      ? updateNotebookEntry(draft, actor, editingId, form)
      : addNotebookEntry(draft, actor, form)
    )
    if (!result?.ok) {
      toast(t('errors.generic'), 'error')
      return
    }
    toast(t('common.saved'))
    close()
  }

  const remove = async id => {
    const result = await mutate((draft, actor) => deleteNotebookEntry(draft, actor, id))
    if (!result?.ok) toast(t('errors.generic'), 'error')
    else toast(t('common.deleted'))
  }

  return (
    <div className="page-stack">
      <PageHeader
        title={t('notebook.title')}
        subtitle={t('notebook.subtitle')}
        actions={<Button icon={NotebookPen} onClick={() => setOpen(true)}>{t('notebook.add')}</Button>}
      />
      <Card title={t('notebook.title')} subtitle={t('notebook.ownerOnly')}>
        {entries.length === 0 ? <Empty text={t('notebook.noEntries')} icon={LockKeyhole} /> : (
          <div className="stack-list">
            {entries.map(entry => (
              <article key={entry.id} className="list-row">
                <div className="row-main">
                  <strong>{entry.title || t('common.note')}</strong>
                  <p>{entry.text}</p>
                  <small>{new Date(entry.updatedAt || entry.createdAt).toLocaleString()}</small>
                </div>
                <div className="row-actions">
                  <Button variant="ghost" onClick={() => {
                    setEditingId(entry.id)
                    setForm({ title: entry.title || '', text: entry.text })
                    setOpen(true)
                  }}>{t('common.edit')}</Button>
                  <Button variant="danger" icon={Trash2} onClick={() => remove(entry.id)}>{t('common.delete')}</Button>
                </div>
              </article>
            ))}
          </div>
        )}
      </Card>

      <Modal open={open} title={t(editingId ? 'common.edit' : 'notebook.add')} onClose={close}>
        <form onSubmit={save} className="form-grid">
          <Field label={t('notebook.titleField')}>
            <Input value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} />
          </Field>
          <Field label={t('notebook.textField')} required>
            <Textarea rows={6} value={form.text} onChange={event => setForm({ ...form, text: event.target.value })} />
          </Field>
          <div className="form-actions">
            <Button type="button" variant="ghost" onClick={close}>{t('common.cancel')}</Button>
            <Button type="submit">{t('common.save')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
