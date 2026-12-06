import React, { useMemo, useState } from 'react'
import {
  HeartPulse,
  Plus
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  hooperTotal,
  todayISO
} from '../lib/calc.js'
import {
  addHooper,
  listStudents,
  studentName,
  studentSummary
} from '../lib/db.js'
import {
  classificationLabel
} from '../lib/reports.js'
import {
  downloadExport,
  hooperExportDefinition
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
  Select
} from '../components/ui.jsx'

const INDICATORS = [
  ['sleep', 'hooper.sleep', 'hooper.sleepDesc'],
  ['fatigue', 'hooper.fatigue', 'hooper.fatigueDesc'],
  ['pain', 'hooper.pain', 'hooper.painDesc'],
  ['stress', 'hooper.stress', 'hooper.stressDesc']
]

const LEVELS = [1, 2, 3, 4, 5, 6, 7]

function levelDescription(indicator, value, t) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 7) return ''
  return t(`hooper.${indicator}.${n}`)
}

export default function HooperPage() {
  const { db, institutionId, lang, t, mutate, toast, canDo, selectedYearId } = useApp()
  const canWrite = canDo('hooper.write')
  const students = listStudents(db, institutionId)
  const [studentId, setStudentId] = useState(students[0]?.id || '')
  const [form, setForm] = useState({ date: todayISO(), sleep: '1', fatigue: '1', pain: '1', stress: '1' })
  const student = students.find(s => s.id === studentId)
  const summary = student ? studentSummary(db, student) : null

  const preview = useMemo(() => hooperTotal({
    sleep: Number(form.sleep),
    fatigue: Number(form.fatigue),
    pain: Number(form.pain),
    stress: Number(form.stress)
  }), [form])

  const trend = useMemo(() => {
    if (!summary) return []
    const points = [...summary.hooper]
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .map(record => ({ date: record.date, value: record.total }))
    return points.length ? [{ name: t('hooper.total'), color: '#a8425a', points }] : []
  }, [summary, t])

  const save = async event => {
    event.preventDefault()
    if (!student) return
    const result = await mutate((draft, actor) => addHooper(draft, actor, {
      studentId: student.id,
      date: form.date,
      sleep: Number(form.sleep),
      fatigue: Number(form.fatigue),
      pain: Number(form.pain),
      stress: Number(form.stress)
    }))
    if (result.ok) toast(t('hooper.saved'))
    else toast(t('hooper.invalid'), 'error')
  }

  const exportHooper = async format => {
    const institution = (db.institutions || []).find(i => i.id === institutionId)
    const year = (db.trainingYears || []).find(y => y.id === selectedYearId)
    const section = student ? (db.sections || []).find(s => s.id === student.sectionId) : null
    const def = hooperExportDefinition({
      db,
      lang,
      institutionId,
      institution: institution ? (lang === 'ar' ? institution.nameAr : institution.nameFr) : '',
      year: year?.label || year?.name || '',
      sectionId: section?.id || null,
      studentId: student?.id || null,
      trainingYearId: selectedYearId || null,
      filters: student ? [`${t('common.student')}: ${studentName(student, lang)}`] : []
    })
    await downloadExport(def, format)
  }

  return (
    <div className="page">
      <PageHeader
        title={t('hooper.title')}
        subtitle={t('hooper.subtitle')}
        actions={canDo('reports.export') ? (
          <ExportMenu
            formats={['xlsx', 'csv', 'pdf', 'docx']}
            onExport={exportHooper}
            disabled={(db.hooper || []).length === 0}
            disabledReason={(db.hooper || []).length === 0 ? t('common.noData') : ''}
          />
        ) : null}
      />

      <Card title={t('hooper.guideTitle')} subtitle={t('hooper.guideSubtitle')}>
        <details>
          <summary><strong>{t('hooper.definitionTitle')}</strong></summary>
          <div className="form-stack" style={{ marginTop: 12 }}>
            <p>{t('hooper.definitionBody')}</p>
            <p><strong>{t('hooper.definitionIndicators')}</strong></p>
            <ul>
              {INDICATORS.map(([key, label, descKey]) => (
                <li key={key}><strong>{t(label)}:</strong> {t(descKey)}</li>
              ))}
            </ul>
            <p>{t('hooper.selectPrompt')}</p>

            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{t('hooper.scoreLabel')}</th>
                    {INDICATORS.map(([key, label]) => <th key={key}>{t(label)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {LEVELS.map(level => (
                    <tr key={level}>
                      <td><strong>{level}</strong></td>
                      {INDICATORS.map(([key]) => <td key={key}>{t(`hooper.${key}.${level}`)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <p><strong>{t('hooper.totalTitle')}</strong></p>
              <p>{t('hooper.totalExplain')}</p>
              <ul>
                <li>{t('hooper.totalIndicators')}</li>
                <li>{t('hooper.totalMin')}</li>
                <li>{t('hooper.totalMax')}</li>
                <li>{t('hooper.totalMinAll')}</li>
                <li>{t('hooper.totalMaxAll')}</li>
              </ul>
              <div className="table-wrap">
                <table className="data-table compact">
                  <thead>
                    <tr><th>{t('hooper.total')}</th><th>{t('hooper.classification')}</th></tr>
                  </thead>
                  <tbody>
                    <tr><td>4 – 7.9</td><td>{t('hooper.excellent')}</td></tr>
                    <tr><td>8 – 15.9</td><td>{t('hooper.good')}</td></tr>
                    <tr><td>16 – 19.9</td><td>{t('hooper.moderate')}</td></tr>
                    <tr><td>20 – 23.9</td><td>{t('hooper.poor')}</td></tr>
                    <tr><td>24 – 28</td><td>{t('hooper.very_poor')}</td></tr>
                  </tbody>
                </table>
              </div>
              <InlineNote tone="warning">{t('hooper.interpretationNote')}</InlineNote>
            </div>
          </div>
        </details>
      </Card>

      <InlineNote>{t('hooper.scaleNote')} — {t('hooper.indicatorHelp')}</InlineNote>

      <div className="grid-2">
        {canWrite ? <Card title={t('hooper.addAssessment')}>
          <form className="form-stack" onSubmit={save}>
            <Field label={t('hooper.selectStudent')} required>
              <Select value={studentId} onChange={e => setStudentId(e.target.value)}>
                {students.map(item => <option key={item.id} value={item.id}>{studentName(item, lang)} — {item.code}</option>)}
              </Select>
            </Field>
            <Field label={t('hooper.date')} required>
              <Input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} />
            </Field>
            {INDICATORS.map(([key, label]) => (
              <Field key={key} label={t(label)} hint={`${form[key]} — ${levelDescription(key, form[key], t)}`}>
                <Select value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })}>
                  {LEVELS.map(level => (
                    <option key={level} value={level}>{level} — {t(`hooper.${key}.${level}`)}</option>
                  ))}
                </Select>
              </Field>
            ))}
            <div className="inline-summary">
              <span>{t('hooper.total')}: <strong>{preview.total ?? '—'}</strong></span>
              <span>{t('hooper.classification')}: <strong>{classificationLabel(preview.classification, lang)}</strong></span>
              <span>{t('hooper.totalRange')}</span>
            </div>
            <Button type="submit" icon={Plus}>{t('hooper.saveAssessment')}</Button>
          </form>
          <p className="muted small">{t('hooper.notMedical')}</p>
        </Card> : null}

        <Card title={t('hooper.trend')}>
          <LineChart series={trend} emptyLabel={t('reports.noCharts')} />
          <p className="muted small">{t('hooper.totalRange')}</p>
        </Card>
      </div>

      <Card title={t('hooper.history')} subtitle={student ? studentName(student, lang) : ''}>
        {!summary || summary.hooper.length === 0 ? <Empty text={t('hooper.noAssessments')} icon={HeartPulse} /> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('common.date')}</th>
                  <th>{t('hooper.sleep')}</th>
                  <th>{t('hooper.fatigue')}</th>
                  <th>{t('hooper.pain')}</th>
                  <th>{t('hooper.stress')}</th>
                  <th>{t('hooper.total')}</th>
                  <th>{t('hooper.classification')}</th>
                </tr>
              </thead>
              <tbody>
                {summary.hooper.map(record => (
                  <tr key={record.id}>
                    <td>{record.date}</td>
                    {[
                      ['sleep', record.sleep],
                      ['fatigue', record.fatigue],
                      ['pain', record.pain],
                      ['stress', record.stress]
                    ].map(([key, value]) => (
                      <td key={key}>
                        {value}<br /><small>{levelDescription(key, value, t)}</small>
                      </td>
                    ))}
                    <td><strong>{record.total}</strong></td>
                    <td>
                      <Badge tone={['excellent', 'good'].includes(record.classification) ? 'success' : record.classification === 'moderate' ? 'warning' : 'danger'}>
                        {classificationLabel(record.classification, lang)}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
