import React, { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Dumbbell,
  Eye,
  Gauge,
  Save,
  ShieldCheck
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  activeSur20BarmeFor,
  formatScore,
  navetteMetrics,
  scoreFromSur20,
  sur20Unit,
  todayISO
} from '../lib/calc.js'
import {
  addResult,
  listStudents,
  sectionName,
  studentById,
  studentName,
  studentSummary,
  testDefinition,
  updateTestDefinition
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

function definitionName(definition, lang, key) {
  if (!definition) return testLabel(key, lang)
  return lang === 'ar' ? definition.nameAr : lang === 'fr' ? definition.nameFr : definition.nameEn
}

function definitionUnit(definition) {
  if (definition.unitByGender?.male !== definition.unitByGender?.female) {
    return `${definition.unitByGender.male} / ${definition.unitByGender.female}`
  }
  return definition.canonicalUnit || definition.unit
}

export default function TestsPage() {
  const { db, institutionId, lang, t, mutate, toast, canDo, selectedYearId } = useApp()
  const students = listStudents(db, institutionId)
  const definitions = (db.tests || []).filter(t => t.institutionId === institutionId)
  const [studentId, setStudentId] = useState(students[0]?.id || '')
  const [testKey, setTestKey] = useState('hold')
  const [date, setDate] = useState(todayISO())
  const [raw, setRaw] = useState('')
  const [shuttles, setShuttles] = useState('')
  const [excluded, setExcluded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState(null)
  const [pendingPayload, setPendingPayload] = useState(null)

  const student = studentById(db, studentId)
  const definition = testDefinition(db, institutionId, testKey)
  const barme = student ? activeSur20BarmeFor(db, institutionId, student.gender) : null
  const preview = useMemo(() => {
    if (!student || raw === '') return null
    return scoreFromSur20(raw, testKey, student.gender, barme)
  }, [student, raw, testKey, barme])
  const navettePreview = testKey === 'navette' ? navetteMetrics(raw, shuttles) : null
  const summary = student
    ? studentSummary(db, student, { trainingYearId: selectedYearId })
    : null
  const rawStep = student && sur20Unit(testKey, student.gender) === 'seconds' ? '0.01' : '1'

  const submit = async (payload, overwrite = false) => {
    setSaving(true)
    const result = await mutate((draft, actor) => addResult(draft, actor, {
      ...payload,
      overwrite
    }))
    setSaving(false)
    if (result.ok) {
      toast(overwrite ? t('tests.overwriteDone') : t('tests.resultSaved'))
      setRaw('')
      setShuttles('')
      setExcluded(false)
      setConflict(null)
      setPendingPayload(null)
      return
    }
    if (result.error === 'exists') {
      setConflict(result)
      setPendingPayload(payload)
      return
    }
    if (result.error === 'forbidden') {
      toast(t('tests.viewOnly'), 'error')
    } else if (result.error === 'test_disabled') {
      toast(t('errors.forbidden'), 'error')
    } else if (result.error === 'no_training_year' || result.error === 'training_year') {
      toast(t('bulk.noYear'), 'error')
    } else {
      toast(t('tests.invalidRaw'), 'error')
    }
  }

  const save = event => {
    event.preventDefault()
    if (!student) return
    submit({
      studentId: student.id,
      testKey,
      date,
      raw,
      shuttles: shuttles === '' ? null : shuttles,
      excluded,
      trainingYearId: selectedYearId || null
    })
  }

  const confirmOverwrite = () => {
    if (!pendingPayload) return
    submit(pendingPayload, true)
  }

  const toggleDefinition = async definitionRow => {
    const result = await mutate((draft, actor) => updateTestDefinition(draft, actor, definitionRow.id, { enabled: !definitionRow.enabled }))
    if (result.ok) toast(t('common.saved'))
    else toast(t('errors.forbidden'), 'error')
  }

  return (
    <div className="page">
      <PageHeader title={t('tests.title')} subtitle={t('tests.subtitle')} />

      {!canDo('results.write') ? (
        <InlineNote tone="warning">
          <ShieldCheck size={16} /> {t('tests.viewOnly')}
        </InlineNote>
      ) : null}

      <div className="grid-2">
        <Card title={t('tests.definitions')} subtitle={t('tests.testDefinitionsLocked')}>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{t('tests.testName')}</th>
                  <th>{t('tests.duration')}</th>
                  <th>{t('common.status')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {definitions.map(row => (
                  <tr key={row.id}>
                    <td><strong>{definitionName(row, lang, row.key)}</strong><br /><small>{definitionUnit(row)}</small></td>
                    <td>{row.seconds ? `${row.seconds}s` : '—'}</td>
                    <td><Badge tone={row.enabled ? 'success' : 'neutral'}>{row.enabled ? t('common.active') : t('common.inactive')}</Badge></td>
                    <td>
                      {canDo('tests.write') ? (
                        <Button size="sm" variant="ghost" onClick={() => toggleDefinition(row)}>
                          {row.enabled ? t('common.inactive') : t('common.active')}
                        </Button>
                      ) : <span className="muted"><Eye size={14} /></span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">{t('tests.scoringRule')}</p>
        </Card>

        <Card title={t('tests.recordResult')}>
          {!canDo('results.write') ? <Empty text={t('tests.viewOnly')} icon={ShieldCheck} /> : (
            <form className="form-stack" onSubmit={save}>
              <Field label={t('tests.selectStudent')} required>
                <Select value={studentId} onChange={e => setStudentId(e.target.value)} required>
                  {students.map(item => (
                    <option key={item.id} value={item.id}>
                      {studentName(item, lang)} — {item.code}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('tests.selectTest')} required>
                <Select value={testKey} onChange={e => { setTestKey(e.target.value); setRaw(''); setShuttles('') }}>
                  {definitions.filter(d => d.enabled).map(item => (
                    <option key={item.id} value={item.key}>{definitionName(item, lang, item.key)}</option>
                  ))}
                </Select>
              </Field>
              <div className="form-grid">
                <Field label={t('students.testDate')} required>
                  <Input type="date" value={date} onChange={e => setDate(e.target.value)} required />
                </Field>
                <Field label={testKey === 'navette' ? t('tests.navetteLevel') : t('tests.rawValue')} required>
                  <Input type="number" step={rawStep} min="0" value={raw} onChange={e => setRaw(e.target.value)} required />
                </Field>
              </div>
              {testKey === 'navette' ? (
                <Field label={t('tests.shuttles')}>
                  <Input type="number" step="1" min="0" value={shuttles} onChange={e => setShuttles(e.target.value)} />
                </Field>
              ) : null}

              <div className="score-preview">
                <div>
                  <span>{t('tests.previewScore')}</span>
                  <strong>{preview && preview.score !== null ? formatScore(preview.score) : '—'}</strong>
                </div>
                <div>
                  <span>{t('results.mark')}</span>
                  <strong>{preview && preview.mark !== null ? `${preview.mark}/20` : '—'}</strong>
                </div>
                <div>
                  <span>{t('results.warning')}</span>
                  <strong>{preview?.warning || (preview ? '—' : '—')}</strong>
                </div>
                <div>
                  <span>{t('results.barmeVersion')}</span>
                  <strong>{barme ? `SUR20 v${barme.version} (${barme.gender})` : '—'}</strong>
                </div>
              </div>

              {!barme ? (
                <InlineNote tone="warning">{t('tests.noBarme')}. {t('tests.noBarmeHelp')}</InlineNote>
              ) : null}
              {preview && preview.warning && preview.warning !== 'invalid_raw' ? (
                <InlineNote tone="warning">{t('tests.noBarmeHelp')} ({preview.warning})</InlineNote>
              ) : null}

              {navettePreview ? (
                <div className="inline-summary">
                  <span>{t('tests.speedKmh')}: <strong>{formatScore(navettePreview.speedKmh)}</strong></span>
                  <span>{t('tests.speedMs')}: <strong>{formatScore(navettePreview.speedMs, 3)}</strong></span>
                  <span>{t('tests.distanceM')}: <strong>{navettePreview.distanceM ?? '—'}</strong></span>
                  <span>{t('tests.timeSec')}: <strong>{navettePreview.timeSec ?? '—'}</strong></span>
                </div>
              ) : null}

              <label className="check-row">
                <input type="checkbox" checked={excluded} onChange={e => setExcluded(e.target.checked)} />
                <span>{t('tests.excludedFlag')}</span>
              </label>

              <Button type="submit" icon={Save} disabled={saving}>{t('tests.saveResult')}</Button>
            </form>
          )}
        </Card>
      </div>

      {student && summary ? (
        <Card title={`${t('tests.results')} — ${studentName(student, lang)}`} subtitle={sectionName((db.sections || []).find(s => s.id === student.sectionId), lang)}>
          {summary.results.length === 0 ? <Empty text={t('tests.noResults')} icon={Dumbbell} /> : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{t('common.date')}</th>
                    <th>{t('nav.tests')}</th>
                    <th>{t('students.rawResult')}</th>
                    <th>{t('students.assignedScore')}</th>
                    <th>{t('results.barmeVersion')}</th>
                    <th>{t('tests.protocol')}</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.results.slice(0, 8).map(result => (
                    <tr key={result.id}>
                      <td>{result.date}</td>
                      <td>{definitionName(definitions.find(d => d.key === result.testKey), lang, result.testKey)}</td>
                      <td>{result.raw}</td>
                      <td>{result.excluded ? <Badge tone="warning">{t('students.excluded')}</Badge> : result.score === null ? <Badge tone="warning">{t('tests.unscored')}</Badge> : <strong>{formatScore(result.score)}</strong>}</td>
                      <td>{result.barmeVersion ? `v${result.barmeVersion}` : '—'}</td>
                      <td>{result.navette ? `${formatScore(result.navette.speedKmh)} km/h · ${formatScore(result.navette.speedMs, 3)} m/s` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="inline-summary">
            <span>{t('students.strengthAvg')}: <strong>{formatScore(summary.performance.strengthAverage)}</strong></span>
            <span>{t('students.navetteAvg')}: <strong>{formatScore(summary.performance.navetteAverage)}</strong></span>
            <span>{t('students.generalAvg')}: <strong>{summary.performance.generalAverage === null ? t('students.incomplete') : formatScore(summary.performance.generalAverage)}</strong></span>
          </div>
          <p className="muted small"><Gauge size={14} /> {t('tests.scoringRule')}</p>
        </Card>
      ) : null}

      <Modal
        open={Boolean(conflict)}
        title={t('tests.overwriteTitle')}
        onClose={() => { setConflict(null); setPendingPayload(null) }}
        footer={(
          <>
            <Button variant="ghost" onClick={() => { setConflict(null); setPendingPayload(null) }}>
              {t('common.cancel')}
            </Button>
            <Button variant="warning" icon={AlertTriangle} onClick={confirmOverwrite} disabled={saving}>
              {t('tests.overwriteConfirm')}
            </Button>
          </>
        )}
      >
        {conflict ? (
          <div className="form-stack">
            <InlineNote tone="warning"><AlertTriangle size={16} /> {t('tests.overwriteWarning')}</InlineNote>
            <div className="inline-summary">
              <span>{t('tests.selectStudent')}: <strong>{student ? studentName(student, lang) : '—'}</strong></span>
              <span>{t('nav.tests')}: <strong>{testLabel(testKey, lang)}</strong></span>
              <span>{t('common.date')}: <strong>{conflict.incoming?.date || date}</strong></span>
            </div>
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{t('common.status')}</th>
                    <th>{t('students.rawResult')}</th>
                    <th>{t('students.assignedScore')}</th>
                    <th>{t('results.mark')}</th>
                    <th>{t('tests.unit')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><Badge tone="neutral">{t('tests.overwriteExisting')}</Badge></td>
                    <td>{conflict.existing?.raw ?? '—'}</td>
                    <td>{formatScore(conflict.existing?.score)}</td>
                    <td>{conflict.existing?.mark ?? '—'}</td>
                    <td>{conflict.existing?.unit || '—'}</td>
                  </tr>
                  <tr>
                    <td><Badge tone="warning">{t('tests.overwriteIncoming')}</Badge></td>
                    <td>{conflict.incoming?.raw ?? '—'}</td>
                    <td>{formatScore(conflict.incoming?.score)}</td>
                    <td>{conflict.incoming?.mark ?? '—'}</td>
                    <td>{conflict.incoming?.unit || '—'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {conflict.existing?.recordedAt ? (
              <p className="muted small">
                {t('tests.recordedBy')}: {conflict.existing.recordedByName || '—'} · {conflict.existing.recordedAt}
              </p>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  )
}
