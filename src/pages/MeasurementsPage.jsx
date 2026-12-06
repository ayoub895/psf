import React, { useMemo, useState } from 'react'
import {
  Plus,
  Ruler
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  ageFromBirthDate,
  bmiClassification,
  compareBmiMeasurements,
  computeBmi,
  todayISO
} from '../lib/calc.js'
import {
  addMeasurement,
  listStudents,
  studentName,
  studentSummary
} from '../lib/db.js'
import {
  downloadExport,
  measurementsExportDefinition
} from '../lib/export/index.js'
import ExportMenu from '../components/ExportMenu.jsx'
import {
  LineChart
} from '../components/charts.jsx'
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  InlineNote,
  Input,
  PageHeader,
  Select,
  Stat
} from '../components/ui.jsx'

function bmiLabel(bmi, student, t) {
  if (bmi === null || bmi === undefined || bmi === '') return null
  const age = student?.birthDate ? ageFromBirthDate(student.birthDate) : null
  // Minors and unknown ages never receive an adult BMI category.
  if (age === null) return { text: t('bmi.ageUnknown'), tone: 'neutral' }
  if (age < 18) return { text: t('bmi.minor'), tone: 'neutral' }
  const classification = bmiClassification(bmi, age)
  if (!classification) return { text: t('bmi.noClassification'), tone: 'neutral' }
  const tone = classification === 'normal' ? 'success'
    : ['underweight', 'overweight'].includes(classification) ? 'warning' : 'danger'
  return { text: t(`bmi.${classification}`), tone }
}

export default function MeasurementsPage() {
  const { db, institutionId, lang, t, mutate, toast, canDo, user, institutionOverride, selectedYearId } = useApp()
  const students = listStudents(db, institutionId)
  const [studentId, setStudentId] = useState(students[0]?.id || '')
  const [form, setForm] = useState({ date: todayISO(), weightKg: '', heightCm: '' })
  const student = students.find(s => s.id === studentId)
  const summary = student ? studentSummary(db, student) : null
  const preview = computeBmi(form.weightKg, form.heightCm)

  const series = useMemo(() => {
    if (!summary) return { weight: [], bmi: [] }
    return {
      weight: summary.measurements.length
        ? [{ name: t('measurements.weight'), color: '#1f7a5c', points: summary.measurements.map(m => ({ date: m.date, value: m.weightKg })) }]
        : [],
      bmi: summary.measurements.filter(m => m.bmi !== null).length
        ? [{ name: t('measurements.bmi'), color: '#c2703d', points: summary.measurements.filter(m => m.bmi !== null).map(m => ({ date: m.date, value: m.bmi })) }]
        : []
    }
  }, [summary, t])

  const latest = summary && summary.measurements.length ? summary.measurements[0] : null
  const previous = summary && summary.measurements.length > 1 ? summary.measurements[1] : null
  const bmiComparison = latest ? compareBmiMeasurements(latest, previous) : { status: 'insufficient' }

  const save = async event => {
    event.preventDefault()
    if (!student) return
    const result = await mutate((draft, actor) => addMeasurement(draft, actor, {
      studentId: student.id,
      date: form.date,
      weightKg: form.weightKg,
      heightCm: form.heightCm
    }))
    if (result.ok) {
      setForm({ date: todayISO(), weightKg: '', heightCm: '' })
      toast(t('measurements.saved'))
    } else {
      toast(t('measurements.invalid'), 'error')
    }
  }

  const exportMeasurements = async (format) => {
    const institution = (db.institutions || []).find(i => i.id === institutionId)
    const year = (db.trainingYears || []).find(y => y.id === selectedYearId)
    const section = (db.sections || []).find(s => s.id === (student?.sectionId || ''))
    const def = measurementsExportDefinition({
      db,
      students: student ? [student] : students,
      lang,
      institution: institution ? (lang === 'ar' ? institution.nameAr : institution.nameFr) : '',
      year: year?.label || '',
      sectionId: student?.sectionId || null,
      trainingYearId: selectedYearId || null,
      filters: student ? [`${t('common.student')}: ${studentName(student, lang)}`] : []
    })
    await downloadExport(def, format)
  }

  return (
    <div className="page">
      <PageHeader title={t('measurements.title')} subtitle={t('measurements.bmiNote')} />

      <InlineNote>{t('measurements.bmiNote')}</InlineNote>

      <div className="stats-grid">
        <Stat icon={Ruler} label={t('measurements.weight')} value={latest ? latest.weightKg : '—'} hint={latest?.date} />
        <Stat icon={Ruler} label={t('measurements.height')} value={latest ? latest.heightCm : '—'} hint={latest?.date} />
        <Stat
          icon={Ruler}
          label={t('measurements.bmi')}
          value={latest ? latest.bmi : '—'}
          hint={latest && student ? bmiLabel(latest.bmi, student, t)?.text : undefined}
          tone="accent"
        />
      </div>

      <div className="grid-2">
        <Card title={t('measurements.addMeasurement')}>
          {canDo('measurements.write') ? (
            <form className="form-stack" onSubmit={save}>
              <Field label={t('hooper.selectStudent')} required>
                <Select value={studentId} onChange={e => setStudentId(e.target.value)}>
                  {students.map(item => <option key={item.id} value={item.id}>{studentName(item, lang)} — {item.code}</option>)}
                </Select>
              </Field>
              <Field label={t('measurements.date')} required>
                <Input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} />
              </Field>
              <Field label={t('measurements.weight')} required>
                <Input type="number" step="0.1" min="1" value={form.weightKg} onChange={e => setForm({ ...form, weightKg: e.target.value })} required />
              </Field>
              <Field label={t('measurements.height')} required>
                <Input type="number" step="0.1" min="30" value={form.heightCm} onChange={e => setForm({ ...form, heightCm: e.target.value })} required />
              </Field>
              <div className="inline-summary">
                <span>{t('measurements.bmi')}: <strong>{preview ?? '—'}</strong></span>
                {preview !== null && student ? (
                  <span>{t('measurements.bmiClassification')}: {bmiLabel(preview, student, t)?.text || t('bmi.noClassification')}</span>
                ) : null}
              </div>
              <Button type="submit" icon={Plus}>{t('common.save')}</Button>
            </form>
          ) : <p className="muted small">{t('tests.viewOnly')}</p>}
        </Card>

        <Card title={t('measurements.history')} subtitle={student ? studentName(student, lang) : ''}>
          {!summary || summary.measurements.length === 0 ? <Empty text={t('measurements.noMeasurements')} icon={Ruler} /> : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{t('common.date')}</th>
                    <th>{t('measurements.weight')}</th>
                    <th>{t('measurements.height')}</th>
                    <th>{t('measurements.bmi')}</th>
                    <th>{t('measurements.bmiClassification')}</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.measurements.map(record => (
                    <tr key={record.id}>
                      <td>{record.date}</td>
                      <td>{record.weightKg}</td>
                      <td>{record.heightCm}</td>
                      <td><strong>{record.bmi}</strong></td>
                      <td>
                        {(() => {
                          const label = bmiLabel(record.bmi, student, t)
                          return label ? <Badge tone={label.tone}>{label.text}</Badge> : <span className="muted">—</span>
                        })()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Card title={t('measurements.bmiComparison')}>
        {!latest ? <Empty text={t('measurements.insufficientData')} icon={Ruler} /> : bmiComparison.status === 'first' ? (
          <div className="inline-summary">
            <Badge tone="neutral">{t('measurements.firstMeasure')}</Badge>
            <span>{t('measurements.currentBmi')}: <strong>{latest.bmi ?? '—'}</strong></span>
            <span>{t('common.date')}: {latest.date}</span>
          </div>
        ) : (
          <div className="bmi-comparison-grid">
            <div className="bmi-comparison-col">
              <div className="muted small">{t('measurements.previousMeasure')}</div>
              <div><strong>{t('common.date')}:</strong> {previous?.date || '—'}</div>
              <div><strong>{t('measurements.weight')}:</strong> {previous?.weightKg ?? '—'}</div>
              <div><strong>{t('measurements.height')}:</strong> {previous?.heightCm ?? '—'}</div>
              <div><strong>{t('measurements.previousBmi')}:</strong> {bmiComparison.previousBmi ?? '—'}</div>
            </div>
            <div className="bmi-comparison-col">
              <div className="muted small">{t('measurements.lastMeasure')}</div>
              <div><strong>{t('common.date')}:</strong> {latest?.date || '—'}</div>
              <div><strong>{t('measurements.weight')}:</strong> {latest?.weightKg ?? '—'}</div>
              <div><strong>{t('measurements.height')}:</strong> {latest?.heightCm ?? '—'}</div>
              <div><strong>{t('measurements.currentBmi')}:</strong> {bmiComparison.currentBmi ?? '—'}</div>
            </div>
            <div className="bmi-comparison-col">
              <div className="muted small">{t('measurements.variation')}</div>
              <div><strong>{t('measurements.absoluteDiff')}:</strong> {bmiComparison.diff > 0 ? '+' : ''}{bmiComparison.diff ?? '—'}</div>
              <div><strong>{t('measurements.percentChange')}:</strong> {bmiComparison.percent === null ? t('measurements.notAvailable') : `${bmiComparison.percent > 0 ? '+' : ''}${bmiComparison.percent}%`}</div>
              <div>
                <Badge tone={bmiComparison.variation === 'stable' ? 'neutral' : 'info'}>
                  {t(`measurements.${bmiComparison.variation}`)}
                </Badge>
              </div>
            </div>
          </div>
        )}
      </Card>

      <div className="grid-2">
        <Card title={t('measurements.trend')}><LineChart series={series.weight} emptyLabel={t('reports.noCharts')} /></Card>
        <Card title={t('measurements.bmi')}><LineChart series={series.bmi} emptyLabel={t('reports.noCharts')} /></Card>
      </div>

      <Card title={t('export.measurements')} subtitle={t('export.hint.measurements')}>
        {canDo('reports.export') ? (
          <ExportMenu
            formats={['xlsx', 'csv', 'pdf', 'docx']}
            onExport={exportMeasurements}
            disabled={!student && students.length === 0}
            disabledReason={!student && students.length === 0 ? t('common.noData') : ''}
          />
        ) : <p className="muted small">{t('tests.viewOnly')}</p>}
      </Card>
    </div>
  )
}
