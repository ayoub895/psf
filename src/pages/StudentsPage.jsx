import React, { useMemo, useState } from 'react'
import {
  Archive,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Upload,
  UserRound,
  Users
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  formatScore
} from '../lib/calc.js'
import {
  addStudent,
  archiveStudent,
  importStudents,
  listStudents,
  restoreStudent,
  sectionName,
  studentName,
  studentSummary,
  updateStudent
} from '../lib/db.js'
import {
  STUDENT_IMPORT_HEADERS,
  buildStudentImport,
  importableStudentRows
} from '../lib/student-import.js'
import {
  readXlsx
} from '../lib/xlsx.js'
import {
  downloadXlsx
} from '../lib/office.js'
import {
  downloadExport,
  studentsExportDefinition
} from '../lib/export/index.js'
import ExportMenu from '../components/ExportMenu.jsx'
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

const EMPTY_FORM = {
  id: null,
  code: '',
  firstNameAr: '',
  lastNameAr: '',
  firstNameFr: '',
  lastNameFr: '',
  gender: 'male',
  sectionId: '',
  birthDate: ''
}

const IMPORT_ERROR_KEYS = {
  required_code: 'students.import.error.requiredCode',
  required_first_name_ar: 'students.import.error.requiredFirstNameAr',
  required_last_name_ar: 'students.import.error.requiredLastNameAr',
  required_first_name_fr: 'students.import.error.requiredFirstNameFr',
  required_last_name_fr: 'students.import.error.requiredLastNameFr',
  invalid_gender: 'students.import.error.invalidGender',
  unknown_section: 'students.import.error.unknownSection',
  invalid_birth_date: 'students.import.error.invalidBirthDate',
  duplicate_existing: 'students.import.error.duplicateExisting',
  duplicate_in_file: 'students.import.error.duplicateInFile'
}

function importErrorLabel(code, t) {
  return t(IMPORT_ERROR_KEYS[code] || 'students.import.error.unknown')
}

export default function StudentsPage() {
  const { db, user, institutionId, lang, t, navigate, mutate, toast, canDo, selectedYearId } = useApp()
  const [search, setSearch] = useState('')
  const [sectionFilter, setSectionFilter] = useState('')
  const [genderFilter, setGenderFilter] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [form, setForm] = useState(null)
  const [error, setError] = useState('')

  const [importOpen, setImportOpen] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  const [importError, setImportError] = useState('')
  const [importFile, setImportFile] = useState(null)
  const [sheetIndex, setSheetIndex] = useState(0)
  const [importReport, setImportReport] = useState(null)

  const sections = (db.sections || []).filter(s => s.institutionId === institutionId)

  const rows = useMemo(() => {
    const all = listStudents(db, institutionId, { includeArchived: showArchived })
      .filter(student => (showArchived ? student.status === 'archived' : student.status !== 'archived'))
    const term = search.trim().toLowerCase()
    return all
      .filter(student => {
        if (sectionFilter && student.sectionId !== sectionFilter) return false
        if (genderFilter && student.gender !== genderFilter) return false
        if (!term) return true
        return [student.code, studentName(student, lang), studentName(student, 'fr'), studentName(student, 'ar')]
          .some(value => String(value || '').toLowerCase().includes(term))
      })
      .map(student => ({ student, summary: studentSummary(db, student) }))
      .sort((a, b) => a.student.code.localeCompare(b.student.code))
  }, [db, institutionId, search, sectionFilter, genderFilter, lang, showArchived])

  const archivedCount = useMemo(
    () => listStudents(db, institutionId, { includeArchived: true })
      .filter(student => student.status === 'archived').length,
    [db, institutionId]
  )
  // The read-only Platform Owner never receives institutional delete actions.
  const canArchiveOrRestore = canDo('students.delete')

  const importPreview = useMemo(() => {
    if (!importFile) return null
    const sheet = importFile.sheets[sheetIndex]
    if (!sheet) return null
    return buildStudentImport(sheet.rows, {
      sections,
      existingStudents: listStudents(db, institutionId),
      defaultSectionId: sections[0]?.id || ''
    })
  }, [importFile, sheetIndex, sections, db, institutionId])

  const openImport = () => {
    setImportOpen(true)
    setImportError('')
    setImportFile(null)
    setSheetIndex(0)
    setImportReport(null)
  }

  const closeImport = () => {
    if (importBusy) return
    setImportOpen(false)
    setImportFile(null)
    setImportReport(null)
    setImportError('')
  }

  const onImportFile = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setImportBusy(true)
    setImportError('')
    setImportReport(null)
    try {
      const buffer = await file.arrayBuffer()
      const workbook = await readXlsx(buffer)
      setImportFile({ name: file.name, sheets: workbook.sheets, truncated: workbook.truncated })
      setSheetIndex(0)
    } catch (readError) {
      console.error(readError)
      setImportFile(null)
      setImportError(t('students.import.fileError'))
    } finally {
      setImportBusy(false)
    }
  }

  const confirmImport = async () => {
    if (!importPreview || !importPreview.ok || importPreview.validCount === 0) return
    setImportBusy(true)
    setImportError('')
    const payload = importableStudentRows(importPreview)
    const result = await mutate((draft, actor) => importStudents(draft, actor, {
      institutionId,
      rows: payload
    }))
    setImportBusy(false)
    if (!result.ok) {
      setImportError(result.error === 'forbidden' ? t('errors.forbidden') : t('students.import.failed'))
      return
    }
    setImportReport(result)
    setImportFile(null)
    toast(t('students.import.done', { count: result.imported }))
  }

  const downloadImportTemplate = () => {
    const headers = STUDENT_IMPORT_HEADERS.map(header => header.label)
    downloadXlsx([{
      name: 'students',
      rows: [headers],
      headerRows: 1,
      widths: headers.map(() => 18)
    }], 'students-import-template.xlsx')
  }

  const exportStudents = async format => {
    const institution = (db.institutions || []).find(i => i.id === institutionId)
    const year = (db.trainingYears || []).find(y => y.id === selectedYearId)
    const section = sections.find(s => s.id === sectionFilter)
    const def = studentsExportDefinition({
      students: rows.map(r => r.student),
      sections,
      lang,
      institution: institution ? (lang === 'ar' ? institution.nameAr : institution.nameFr) : '',
      year: year?.label || year?.name || '',
      filters: [
        section ? `${t('common.section')}: ${sectionName(section, lang)}` : '',
        search ? `${t('common.search')}: ${search}` : ''
      ].filter(Boolean)
    })
    await downloadExport(def, format)
  }

  const openAdd = () => {
    setError('')
    setForm({ ...EMPTY_FORM, sectionId: sections[0]?.id || '' })
  }

  const openEdit = student => {
    setError('')
    setForm({
      id: student.id,
      code: student.code,
      firstNameAr: student.firstNameAr,
      lastNameAr: student.lastNameAr,
      firstNameFr: student.firstNameFr,
      lastNameFr: student.lastNameFr,
      gender: student.gender,
      sectionId: student.sectionId,
      birthDate: student.birthDate || ''
    })
  }

  const save = async event => {
    event.preventDefault()
    setError('')
    const payload = {
      code: form.code,
      firstNameAr: form.firstNameAr,
      lastNameAr: form.lastNameAr,
      firstNameFr: form.firstNameFr,
      lastNameFr: form.lastNameFr,
      gender: form.gender,
      sectionId: form.sectionId,
      birthDate: form.birthDate || null
    }
    const result = await mutate((draft, actor) => (
      form.id
        ? updateStudent(draft, actor, form.id, payload)
        : addStudent(draft, actor, { ...payload, institutionId })
    ))
    if (!result.ok) {
      if (result.error === 'duplicate') setError(t('students.duplicateCode'))
      else if (result.error === 'forbidden') setError(t('errors.forbidden'))
      else setError(t('errors.requiredFields'))
      return
    }
    toast(t('common.saved'))
    setForm(null)
  }

  const archive = async student => {
    if (!window.confirm(t('students.deleteConfirm'))) return
    const result = await mutate((draft, actor) => archiveStudent(draft, actor, student.id))
    if (result.ok) toast(t('common.saved'))
    else toast(t('errors.forbidden'), 'error')
  }

  const restore = async student => {
    if (!window.confirm(t('students.restoreConfirm'))) return
    const result = await mutate((draft, actor) => restoreStudent(draft, actor, student.id))
    if (result.ok) toast(t('common.saved'))
    else if (result.error === 'duplicate') toast(t('students.restoreDuplicate'), 'error')
    else toast(t('errors.forbidden'), 'error')
  }

  const importRows = importPreview?.rows || []
  const previewRows = importRows.slice(0, 100)

  return (
    <div className="page">
      <PageHeader
        title={t('students.title')}
        subtitle={t('students.subtitle')}
        actions={(
          <div className="row-actions">
            {canDo('reports.export') ? (
              <ExportMenu
                formats={['xlsx', 'csv']}
                onExport={exportStudents}
                disabled={rows.length === 0}
                disabledReason={rows.length === 0 ? t('common.noData') : ''}
              />
            ) : null}
            {canDo('students.write') ? (
              <>
                <Button variant="soft" icon={Upload} onClick={openImport}>{t('students.import.button')}</Button>
                <Button icon={Plus} onClick={openAdd}>{t('students.addStudent')}</Button>
              </>
            ) : null}
          </div>
        )}
      />

      <Card>
        <div className="toolbar">
          <div className="search-box">
            <Search size={16} />
            <input
              className="input"
              placeholder={t('students.searchPlaceholder')}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <Select aria-label={t('students.section')} value={sectionFilter} onChange={e => setSectionFilter(e.target.value)}>
            <option value="">{t('common.allSections')}</option>
            {sections.map(section => (
              <option key={section.id} value={section.id}>{sectionName(section, lang)}</option>
            ))}
          </Select>
          <Select aria-label={t('common.gender')} value={genderFilter} onChange={e => setGenderFilter(e.target.value)}>
            <option value="">{t('students.allGenders')}</option>
            <option value="male">{t('common.male')}</option>
            <option value="female">{t('common.female')}</option>
          </Select>
          {canArchiveOrRestore ? (
            <Button
              size="sm"
              variant={showArchived ? 'soft' : 'ghost'}
              icon={Archive}
              onClick={() => setShowArchived(value => !value)}
            >
              {t(showArchived ? 'students.showActive' : 'students.showArchived')}
              {!showArchived && archivedCount > 0 ? ` (${archivedCount})` : ''}
            </Button>
          ) : null}
        </div>

        {rows.length === 0 ? <Empty text={t(showArchived ? 'students.noArchived' : 'students.noStudents')} icon={Users} /> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('students.studentCode')}</th>
                  <th>{t('common.name')}</th>
                  <th>{t('common.section')}</th>
                  <th>{t('common.gender')}</th>
                  <th>{t('students.strengthAvg')}</th>
                  <th>{t('students.navetteAvg')}</th>
                  <th>{t('students.generalAvg')}</th>
                  <th>{t('measurements.bmi')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ student, summary }) => {
                  // studentSummary sorts measurements newest-first, so index 0 is the latest BMI.
                  const latestMeasurement = summary.measurements[0]
                  return (
                    <tr key={student.id} className="clickable" onClick={() => navigate('student', student.id)}>
                      <td><code>{student.code}</code></td>
                      <td>
                        <div className="cell-person">
                          <UserRound size={16} />
                          <span>{studentName(student, lang)}</span>
                          {showArchived ? <Badge tone="neutral">{t('students.archivedBadge')}</Badge> : null}
                          {summary.notes.length > 0 ? <span className="dot" title={t('common.notes')} /> : null}
                        </div>
                      </td>
                      <td>{sectionName((db.sections || []).find(s => s.id === student.sectionId), lang)}</td>
                      <td>{student.gender === 'male' ? t('common.male') : t('common.female')}</td>
                      <td>{formatScore(summary.performance.strengthAverage)}</td>
                      <td>{formatScore(summary.performance.navetteAverage)}</td>
                      <td>
                        {summary.performance.generalAverage === null
                          ? <Badge tone="warning">{t('students.incomplete')}</Badge>
                          : <strong>{formatScore(summary.performance.generalAverage)}</strong>}
                      </td>
                      <td>{latestMeasurement ? latestMeasurement.bmi : '—'}</td>
                      <td onClick={e => e.stopPropagation()}>
                        <div className="row-actions">
                          <Button size="sm" variant="ghost" icon={ClipboardList} onClick={() => navigate('student', student.id)}>{t('students.viewCard')}</Button>
                          {showArchived ? (
                            canArchiveOrRestore ? (
                              <Button size="sm" variant="soft" icon={RotateCcw} onClick={() => restore(student)}>{t('students.restore')}</Button>
                            ) : null
                          ) : (
                            <>
                              {canDo('students.write') ? (
                                <button className="icon-btn" title={t('common.edit')} onClick={() => openEdit(student)}><Pencil size={15} /></button>
                              ) : null}
                              {canArchiveOrRestore ? (
                                <button className="icon-btn danger" title={t('common.delete')} onClick={() => archive(student)}><Archive size={15} /></button>
                              ) : null}
                            </>
                          )}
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
        open={Boolean(form)}
        title={form?.id ? t('students.editStudent') : t('students.addStudent')}
        onClose={() => setForm(null)}
        wide
        footer={(
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>{t('common.cancel')}</Button>
            <Button type="submit" form="student-form">{t('common.save')}</Button>
          </>
        )}
      >
        {form ? (
          <form id="student-form" onSubmit={save} className="form-grid">
            <Field label={t('students.studentCode')} required>
              <Input value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} required />
            </Field>
            <Field label={t('common.section')} required>
              <Select value={form.sectionId} onChange={e => setForm({ ...form, sectionId: e.target.value })} required>
                <option value="">{t('common.select')}</option>
                {sections.map(section => <option key={section.id} value={section.id}>{sectionName(section, lang)}</option>)}
              </Select>
            </Field>
            <Field label={`${t('students.firstName')} (AR)`} required>
              <Input value={form.firstNameAr} onChange={e => setForm({ ...form, firstNameAr: e.target.value })} required />
            </Field>
            <Field label={`${t('students.lastName')} (AR)`} required>
              <Input value={form.lastNameAr} onChange={e => setForm({ ...form, lastNameAr: e.target.value })} required />
            </Field>
            <Field label={`${t('students.firstName')} (FR)`} required>
              <Input value={form.firstNameFr} onChange={e => setForm({ ...form, firstNameFr: e.target.value })} required />
            </Field>
            <Field label={`${t('students.lastName')} (FR)`} required>
              <Input value={form.lastNameFr} onChange={e => setForm({ ...form, lastNameFr: e.target.value })} required />
            </Field>
            <Field label={t('common.gender')} required>
              <Select value={form.gender} onChange={e => setForm({ ...form, gender: e.target.value })}>
                <option value="male">{t('common.male')}</option>
                <option value="female">{t('common.female')}</option>
              </Select>
            </Field>
            <Field label={t('students.birthDate')}>
              <Input type="date" value={form.birthDate} onChange={e => setForm({ ...form, birthDate: e.target.value })} />
            </Field>
            {error ? <div className="form-error span-2">{error}</div> : null}
          </form>
        ) : null}
      </Modal>

      <Modal
        open={importOpen}
        title={t('students.import.title')}
        onClose={closeImport}
        wide
        footer={(
          <>
            <Button variant="ghost" icon={Download} onClick={downloadImportTemplate}>{t('students.import.template')}</Button>
            <span className="spacer" />
            <Button variant="ghost" onClick={closeImport} disabled={importBusy}>{t('common.close')}</Button>
            {!importReport ? (
              <Button
                icon={CheckCircle2}
                onClick={confirmImport}
                disabled={importBusy || !importPreview?.ok || importPreview.validCount === 0}
              >
                {t('students.import.confirm', { count: importPreview?.validCount || 0 })}
              </Button>
            ) : null}
          </>
        )}
      >
        {importReport ? (
          <div className="form-stack">
            <InlineNote tone={importReport.imported > 0 ? 'success' : 'info'}>
              {t('students.import.done', { count: importReport.imported })}
            </InlineNote>
            <div className="inline-summary">
              <span>{t('students.import.imported')}: <strong>{importReport.imported}</strong></span>
              <span>{t('students.import.rejected')}: <strong>{importReport.rejected}</strong></span>
              <span>{t('students.import.duplicates')}: <strong>{importReport.duplicates}</strong></span>
            </div>
            <p className="muted small">{t('students.import.doneHint')}</p>
          </div>
        ) : (
          <div className="form-stack">
            <p className="muted small">{t('students.import.help')}</p>
            <Field label={t('students.import.file')}>
              <Input type="file" accept=".xlsx" onChange={onImportFile} disabled={importBusy} />
            </Field>
            {importBusy ? <InlineNote tone="info">{t('students.import.busy')}</InlineNote> : null}
            {importError ? <InlineNote tone="warning">{importError}</InlineNote> : null}
            {importFile ? (
              <>
                <div className="inline-summary">
                  <span><FileSpreadsheet size={14} /> {importFile.name}</span>
                  {importFile.truncated ? <Badge tone="warning">{t('students.import.truncated')}</Badge> : null}
                </div>
                {importFile.sheets.length > 1 ? (
                  <Field label={t('students.import.sheet')}>
                    <Select value={sheetIndex} onChange={event => setSheetIndex(Number(event.target.value))}>
                      {importFile.sheets.map((sheet, index) => (
                        <option key={`${sheet.name}-${index}`} value={index}>{sheet.name}</option>
                      ))}
                    </Select>
                  </Field>
                ) : null}
                {!importPreview?.ok ? (
                  <InlineNote tone="warning">{t('students.import.missingHeader')}</InlineNote>
                ) : (
                  <>
                    <div className="inline-summary">
                      <span>{t('students.import.headerRow')}: <strong>{importPreview.headerRow}</strong></span>
                      <span>{t('students.import.total')}: <strong>{importPreview.total}</strong></span>
                      <span>{t('students.import.valid')}: <strong>{importPreview.validCount}</strong></span>
                      <span>{t('students.import.rejected')}: <strong>{importPreview.rejectedCount}</strong></span>
                      <span>{t('students.import.duplicates')}: <strong>{importPreview.duplicateCount}</strong></span>
                    </div>
                    {importPreview.duplicateHeaders?.length > 0 ? (
                      <InlineNote tone="warning">
                        {t('students.import.duplicateHeaders')}: {importPreview.duplicateHeaders.join(', ')}
                      </InlineNote>
                    ) : null}
                    <InlineNote tone="info">{t('students.import.noOverwrite')}</InlineNote>
                    {importPreview.rows.length === 0 ? <Empty text={t('students.import.noRows')} icon={Users} /> : (
                      <div className="table-wrap">
                        <table className="data-table compact">
                          <thead>
                            <tr>
                              <th>{t('students.import.row')}</th>
                              <th>{t('common.code')}</th>
                              <th>{t('common.name')}</th>
                              <th>{t('common.section')}</th>
                              <th>{t('common.gender')}</th>
                              <th>{t('students.birthDate')}</th>
                              <th>{t('common.status')}</th>
                              <th>{t('students.import.errors')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {previewRows.map(row => {
                              const section = sections.find(item => item.id === row.data.sectionId)
                              return (
                                <tr key={row.rowNumber}>
                                  <td>{row.rowNumber}</td>
                                  <td><code>{row.data.code || '—'}</code></td>
                                  <td>
                                    {row.data.firstNameAr || row.data.lastNameAr
                                      ? `${row.data.firstNameAr} ${row.data.lastNameAr}`.trim()
                                      : `${row.data.firstNameFr} ${row.data.lastNameFr}`.trim() || '—'}
                                  </td>
                                  <td>{section ? sectionName(section, lang) : (row.data.sectionId || '—')}</td>
                                  <td>{row.data.gender === 'male' ? t('common.male') : row.data.gender === 'female' ? t('common.female') : '—'}</td>
                                  <td>{row.data.birthDate || '—'}</td>
                                  <td>
                                    <Badge tone={row.status === 'valid' ? 'success' : row.status === 'duplicate' ? 'warning' : 'danger'}>
                                      {t(row.status === 'valid' ? 'students.import.statusValid' : row.status === 'duplicate' ? 'students.import.statusDuplicate' : 'students.import.statusRejected')}
                                    </Badge>
                                  </td>
                                  <td>
                                    {row.errors.length === 0 ? <span className="muted">—</span> : (
                                      <small>{row.errors.map(code => importErrorLabel(code, t)).join(' · ')}</small>
                                    )}
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                        {importPreview.rows.length > previewRows.length ? (
                          <p className="muted small">
                            {t('students.import.moreRows', { count: importPreview.rows.length - previewRows.length })}
                          </p>
                        ) : null}
                      </div>
                    )}
                  </>
                )}
              </>
            ) : null}
          </div>
        )}
      </Modal>
    </div>
  )
}
