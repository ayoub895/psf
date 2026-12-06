import React, { useMemo, useState } from 'react'
import {
  Archive,
  Download,
  Eye,
  FileText,
  Lock,
  Trash2,
  Upload
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  addProgram,
  archiveProgram,
  permanentlyDeleteProgram,
  replaceProgram
} from '../lib/db.js'
import {
  normalizeRole
} from '../lib/permissions.js'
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
  Textarea
} from '../components/ui.jsx'

const ACCEPTED = ['.pdf', '.doc', '.docx']
const MAX_SIZE = 8 * 1024 * 1024

function mimeFor(file) {
  if (file.type) return file.type
  const name = file.name.toLowerCase()
  if (name.endsWith('.pdf')) return 'application/pdf'
  if (name.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  if (name.endsWith('.doc')) return 'application/msword'
  return ''
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

function validateProgramFile(file) {
  if (!file) return 'errors.requiredFields'
  if (!ACCEPTED.some(ext => file.name.toLowerCase().endsWith(ext))) return 'programs.invalidType'
  if (file.size > MAX_SIZE) return 'programs.tooLarge'
  return null
}

function humanSize(bytes) {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function errorKey(error) {
  if (error === 'size') return 'programs.tooLarge'
  if (error === 'type') return 'programs.invalidType'
  if (error === 'forbidden') return 'errors.forbidden'
  if (error === 'confirmation') return 'programs.confirmMismatch'
  if (error === 'training_year') return 'programs.yearUnavailable'
  return 'errors.generic'
}

export default function ProgramsPage() {
  const { db, institutionId, institution, selectedYearId, lang, t, mutate, toast, canDo, user, supabaseClient } = useApp()
  const canManage = canDo('programs.write')
  const canPermanentlyDelete = canManage && ['director', 'admin'].includes(normalizeRole(user?.role))
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [replaceTarget, setReplaceTarget] = useState(null)
  const [replaceFile, setReplaceFile] = useState(null)
  const [replaceError, setReplaceError] = useState('')
  const [replaceBusy, setReplaceBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleteReason, setDeleteReason] = useState('')
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [deleteResult, setDeleteResult] = useState(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const programs = useMemo(
    () => (db.programs || [])
      .filter(p => p.institutionId === institutionId && (!p.trainingYearId || p.trainingYearId === selectedYearId))
      .sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt))),
    [db, institutionId]
  )

  const upload = async event => {
    event.preventDefault()
    setError('')
    if (!title.trim()) {
      setError(t('errors.requiredFields'))
      return
    }
    const invalid = validateProgramFile(file)
    if (invalid) {
      setError(t(invalid))
      return
    }
    setBusy(true)
    try {
      const dataUrl = await readAsDataUrl(file)
      const result = await mutate((draft, actor) => addProgram(draft, actor, {
        title,
        description,
        trainingYearId: selectedYearId || null,
        fileName: file.name,
        mimeType: mimeFor(file),
        size: file.size,
        dataUrl
      }))
      if (result.ok) {
        toast(t('programs.uploaded'))
        setOpen(false)
        setTitle('')
        setDescription('')
        setFile(null)
      } else {
        setError(t(errorKey(result.error)))
      }
    } catch (err) {
      console.error(err)
      setError(t('errors.generic'))
    }
    setBusy(false)
  }

  const openReplace = program => {
    setReplaceError('')
    setReplaceFile(null)
    setReplaceTarget(program)
  }

  const replace = async event => {
    event.preventDefault()
    setReplaceError('')
    const invalid = validateProgramFile(replaceFile)
    if (invalid || !replaceTarget) {
      setReplaceError(t(invalid || 'errors.generic'))
      return
    }
    setReplaceBusy(true)
    try {
      const dataUrl = await readAsDataUrl(replaceFile)
      const result = await mutate((draft, actor) => replaceProgram(draft, actor, replaceTarget.id, {
        title: replaceTarget.title,
        description: replaceTarget.description,
        fileName: replaceFile.name,
        mimeType: mimeFor(replaceFile),
        size: replaceFile.size,
        dataUrl
      }))
      if (result.ok) {
        toast(t('programs.uploaded'))
        setReplaceTarget(null)
        setReplaceFile(null)
      } else {
        setReplaceError(t(errorKey(result.error)))
      }
    } catch (err) {
      console.error(err)
      setReplaceError(t('errors.generic'))
    }
    setReplaceBusy(false)
  }

  const archive = async program => {
    if (!window.confirm(t('programs.archiveConfirm'))) return
    const result = await mutate((draft, actor) => archiveProgram(draft, actor, program.id))
    if (result.ok) toast(t('common.saved'))
    else toast(t(errorKey(result.error)), 'error')
  }

  const openPermanentDelete = program => {
    setDeleteTarget(program)
    setDeleteReason('')
    setDeleteConfirmation('')
    setDeleteError('')
  }

  const closePermanentDelete = () => {
    setDeleteTarget(null)
    setDeleteReason('')
    setDeleteConfirmation('')
    setDeleteError('')
  }

  // Mint a fresh signed URL at click time: snapshot URLs expire after
  // 10 minutes and must never be reused as long-lived links.
  const openProgram = async (program, download = false) => {
    let url = typeof program.dataUrl === 'string' && program.dataUrl.startsWith('data:')
      ? program.dataUrl
      : null
    if (!url && supabaseClient && program.storagePath) {
      const { data, error } = await supabaseClient.storage
        .from('training-programs')
        .createSignedUrl(program.storagePath, 600)
      if (error || !data?.signedUrl) {
        toast(t('errors.generic'), 'error')
        return
      }
      url = data.signedUrl
    }
    if (!url) {
      toast(t('errors.generic'), 'error')
      return
    }
    const anchor = document.createElement('a')
    anchor.href = url
    if (download) anchor.download = program.fileName || ''
    anchor.target = '_blank'
    anchor.rel = 'noreferrer'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  }

  const permanentlyDelete = async event => {
    event.preventDefault()
    if (!deleteTarget || !canPermanentlyDelete) return
    if (deleteConfirmation !== 'PERMANENT_DELETE') {
      setDeleteError(t('programs.confirmMismatch'))
      return
    }
    setDeleteBusy(true)
    const result = await mutate((draft, actor) => permanentlyDeleteProgram(draft, actor, deleteTarget.id, {
      confirmation: 'PERMANENT_DELETE',
      reason: deleteReason
    }))
    setDeleteBusy(false)
    if (!result.ok) {
      setDeleteError(t(errorKey(result.error)))
      return
    }
    setDeleteResult({ title: deleteTarget.title, affectedFiles: result.affectedFiles || [] })
    closePermanentDelete()
    toast(t('programs.permanentDone'))
  }

  return (
    <div className="page">
      <PageHeader
        title={t('programs.title')}
        subtitle={t('programs.subtitle')}
        actions={canManage ? <Button icon={Upload} onClick={() => setOpen(true)}>{t('programs.upload')}</Button> : null}
      />

      {!canManage ? (
        <InlineNote tone="warning"><Lock size={16} /> {t('programs.coachReadOnly')}</InlineNote>
      ) : null}

      <Card title={t('programs.institutionProgram')} subtitle={institution ? (lang === 'ar' ? institution.nameAr : lang === 'fr' ? institution.nameFr : institution.nameEn) : ''}>
        {programs.length === 0 ? <Empty text={t('programs.noPrograms')} icon={FileText} /> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('programs.programTitle')}</th>
                  <th>{t('programs.fileType')}</th>
                  <th>{t('programs.size')}</th>
                  <th>{t('programs.uploadedBy')}</th>
                  <th>{t('programs.uploadedAt')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {programs.map(program => (
                  <tr key={program.id}>
                    <td>
                      <strong>{program.title}</strong>
                      {program.description ? <><br /><small>{program.description}</small></> : null}
                      <br /><small>{program.fileName}</small>
                      {program.archived ? <><br /><Badge tone="neutral">{t('programs.archived')}</Badge></> : null}
                    </td>
                    <td><Badge tone="info">{program.mimeType.includes('pdf') ? 'PDF' : 'Word'}</Badge></td>
                    <td>{humanSize(program.size)}</td>
                    <td>{program.uploadedByName}</td>
                    <td>{program.uploadedAt?.slice(0, 10)}</td>
                    <td>
                      <div className="row-actions">
                        <Button size="sm" variant="ghost" icon={Eye} onClick={() => openProgram(program, false)}>{t('common.view')}</Button>
                        <Button size="sm" variant="ghost" icon={Download} onClick={() => openProgram(program, true)}>{t('common.download')}</Button>
                        {canManage && !program.archived ? (
                          <>
                            <Button size="sm" variant="ghost" icon={Upload} onClick={() => openReplace(program)}>{t('programs.replace')}</Button>
                            <Button size="sm" variant="ghost" icon={Archive} onClick={() => archive(program)}>{t('programs.archive')}</Button>
                          </>
                        ) : null}
                        {canPermanentlyDelete ? (
                          <Button size="sm" variant="danger" icon={Trash2} onClick={() => openPermanentDelete(program)}>
                            {t('programs.permanentDelete')}
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">{t('programs.historyNote')}</p>
        {deleteResult ? (
          <InlineNote tone="info">
            <strong>{deleteResult.title}</strong><br />
            {t('programs.affectedFiles', { files: deleteResult.affectedFiles.join(', ') || t('common.none') })}<br />
            {t('programs.auditPreserved')}
          </InlineNote>
        ) : null}
      </Card>

      <Modal
        open={open}
        title={t('programs.upload')}
        onClose={() => setOpen(false)}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            <Button type="submit" form="program-form" icon={Upload} disabled={busy}>{t('programs.uploadProgram')}</Button>
          </>
        )}
      >
        <form id="program-form" className="form-stack" onSubmit={upload}>
          <Field label={t('programs.programTitle')} required>
            <Input value={title} onChange={e => setTitle(e.target.value)} required />
          </Field>
          <Field label={t('programs.description')}>
            <textarea className="input textarea" rows={3} value={description} onChange={e => setDescription(e.target.value)} />
          </Field>
          <Field label={t('programs.file')} required hint="PDF, DOC, DOCX — max 8 MB">
            <input
              className="input"
              type="file"
              accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={e => setFile(e.target.files?.[0] || null)}
              required
            />
          </Field>
          {error ? <div className="form-error">{error}</div> : null}
          <p className="muted small">{t('programs.historyNote')}</p>
        </form>
      </Modal>

      <Modal
        open={Boolean(replaceTarget)}
        title={t('programs.replaceTitle')}
        onClose={() => setReplaceTarget(null)}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setReplaceTarget(null)}>{t('common.cancel')}</Button>
            <Button type="submit" form="program-replace-form" icon={Upload} disabled={replaceBusy}>{t('programs.replace')}</Button>
          </>
        )}
      >
        {replaceTarget ? (
          <form id="program-replace-form" className="form-stack" onSubmit={replace}>
            <p className="muted small">{replaceTarget.fileName}</p>
            <Field label={t('programs.file')} required hint="PDF, DOC, DOCX — max 8 MB">
              <input
                className="input"
                type="file"
                accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={e => setReplaceFile(e.target.files?.[0] || null)}
                required
              />
            </Field>
            {replaceError ? <div className="form-error">{replaceError}</div> : null}
            <p className="muted small">{t('programs.historyNote')}</p>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        title={t('programs.permanentDelete')}
        onClose={closePermanentDelete}
        footer={(
          <>
            <Button variant="ghost" onClick={closePermanentDelete}>{t('common.cancel')}</Button>
            <Button type="submit" form="program-permanent-delete-form" variant="danger" icon={Trash2} disabled={deleteBusy || deleteConfirmation !== 'PERMANENT_DELETE'}>
              {t('programs.permanentDelete')}
            </Button>
          </>
        )}
      >
        {deleteTarget ? (
          <form id="program-permanent-delete-form" className="form-stack" onSubmit={permanentlyDelete}>
            <InlineNote tone="warning"><Lock size={16} /> {t('programs.permanentConfirm')}</InlineNote>
            <p className="muted small"><strong>{deleteTarget.title}</strong><br />{deleteTarget.fileName}</p>
            <p className="muted small">{t('programs.auditPreserved')}</p>
            <Field label={t('programs.reason')}>
              <Textarea rows={2} value={deleteReason} onChange={event => setDeleteReason(event.target.value)} />
            </Field>
            <Field label={t('programs.confirmPhrase')} required>
              <Input value={deleteConfirmation} onChange={event => { setDeleteConfirmation(event.target.value); setDeleteError('') }} placeholder="PERMANENT_DELETE" required />
            </Field>
            {deleteError ? <div className="form-error">{deleteError}</div> : null}
          </form>
        ) : null}
      </Modal>
    </div>
  )
}
