import React, { useMemo, useState } from 'react'
import {
  ArrowLeft,
  Activity,
  CalendarDays,
  Download,
  FileSpreadsheet,
  FileText,
  HeartPulse,
  Plus,
  Ruler,
  TrendingUp,
  UserRound
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  compareBmiMeasurements,
  computeBmi,
  formatScore,
  hooperTotal,
  todayISO
} from '../lib/calc.js'
import {
  activeTestsFor,
  addHooper,
  addMeasurement,
  addStudentNote,
  cancelledTestsFor,
  sectionName,
  studentById,
  studentName,
  studentSummary
} from '../lib/db.js'
import {
  classificationLabel,
  exportStudentCsv,
  exportStudentDocx,
  exportStudentPdf,
  exportStudentXlsx,
  reasonLabel,
  statusLabel,
  testLabel
} from '../lib/reports.js'
import ExportMenu from '../components/ExportMenu.jsx'
import {
  BarChart,
  LineChart
} from '../components/charts.jsx'
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Input,
  PageHeader,
  Select,
  Stat,
  Tabs
} from '../components/ui.jsx'

export default function StudentDetailPage() {
  const {
    db, route, lang, t, navigate, mutate, toast, canDo,
    user, institutionOverride, selectedYearId
  } = useApp()
  const [tab, setTab] = useState('performance')
  const [note, setNote] = useState('')
  const [hooperForm, setHooperForm] = useState({ date: todayISO(), sleep: '1', fatigue: '1', pain: '1', stress: '1' })
  const [measureForm, setMeasureForm] = useState({ date: todayISO(), weightKg: '', heightCm: '' })

  const student = studentById(db, route.id, user, institutionOverride)
  const summary = useMemo(
    () => (student ? studentSummary(db, student, { trainingYearId: selectedYearId }) : null),
    [db, student, selectedYearId]
  )

  const series = useMemo(() => {
    if (!student || !summary) return { scores: [], hooper: [], weight: [], bmi: [] }
    const results = summary.results
    const cancelled = new Set(cancelledTestsFor(db, student.institutionId, selectedYearId))
    const active = new Set(activeTestsFor(db, student.institutionId))
    const scoreSeries = ['hold', 'forearm', 'abs', 'navette'].map((key, index) => ({
      name: testLabel(key, lang),
      color: ['#1f7a5c', '#c2703d', '#3b6ea5', '#8b5cb8'][index],
      points: results
        .filter(r => r.testKey === key && r.score !== null && !r.excluded && !cancelled.has(key) && active.has(key))
        .sort((a, b) => String(a.date).localeCompare(String(b.date)))
        .map(r => ({ date: r.date, value: r.score }))
    })).filter(s => s.points.length > 0)

    const hooperSeries = [{
      name: t('hooper.total'),
      color: '#a8425a',
      points: [...summary.hooper]
        .sort((a, b) => String(a.date).localeCompare(String(b.date)))
        .map(h => ({ date: h.date, value: h.total }))
    }].filter(s => s.points.length > 0)

    const weightSeries = [{
      name: t('measurements.weight'),
      color: '#1f7a5c',
      points: summary.measurements.map(m => ({ date: m.date, value: m.weightKg }))
    }].filter(s => s.points.length > 0)

    const bmiSeries = [{
      name: t('measurements.bmi'),
      color: '#c2703d',
      points: summary.measurements.filter(m => m.bmi !== null).map(m => ({ date: m.date, value: m.bmi }))
    }].filter(s => s.points.length > 0)

    return { scores: scoreSeries, hooper: hooperSeries, weight: weightSeries, bmi: bmiSeries }
  }, [db, summary, student, lang, t, selectedYearId])

  if (!student || !summary) {
    return (
      <div className="page">
        <PageHeader title={t('students.studentCard')} actions={<Button variant="ghost" icon={ArrowLeft} onClick={() => navigate('students')}>{t('common.back')}</Button>} />
        <Empty text={t('errors.notFound')} icon={UserRound} />
      </div>
    )
  }

  const perf = summary.performance
  const latestHooper = summary.hooper[0]
  const latestMeasurement = summary.measurements[0]
  const previousMeasurement = summary.measurements[1] || null
  const bmiComparison = latestMeasurement ? compareBmiMeasurements(latestMeasurement, previousMeasurement) : { status: 'insufficient' }
  const hooperPreview = hooperTotal({
    sleep: Number(hooperForm.sleep),
    fatigue: Number(hooperForm.fatigue),
    pain: Number(hooperForm.pain),
    stress: Number(hooperForm.stress)
  })
  const measurePreview = computeBmi(measureForm.weightKg, measureForm.heightCm)

  const saveNote = async event => {
    event.preventDefault()
    const result = await mutate((draft, actor) => addStudentNote(draft, actor, student.id, note))
    if (result.ok) {
      setNote('')
      toast(t('students.noteAdded'))
    } else {
      toast(t('errors.requiredFields'), 'error')
    }
  }

  const saveHooper = async event => {
    event.preventDefault()
    const result = await mutate((draft, actor) => addHooper(draft, actor, {
      institutionId: student.institutionId,
      trainingYearId: selectedYearId,
      studentId: student.id,
      date: hooperForm.date,
      sleep: Number(hooperForm.sleep),
      fatigue: Number(hooperForm.fatigue),
      pain: Number(hooperForm.pain),
      stress: Number(hooperForm.stress)
    }))
    if (result.ok) toast(t('hooper.saved'))
    else toast(t('hooper.invalid'), 'error')
  }

  const saveMeasurement = async event => {
    event.preventDefault()
    const result = await mutate((draft, actor) => addMeasurement(draft, actor, {
      institutionId: student.institutionId,
      trainingYearId: selectedYearId,
      studentId: student.id,
      date: measureForm.date,
      weightKg: measureForm.weightKg,
      heightCm: measureForm.heightCm
    }))
    if (result.ok) {
      setMeasureForm({ date: todayISO(), weightKg: '', heightCm: '' })
      toast(t('measurements.saved'))
    } else {
      toast(t('measurements.invalid'), 'error')
    }
  }

  const runExport = async kind => {
    const options = {
      trainingYearId: selectedYearId,
      actor: user,
      override: institutionOverride,
      institutionId: student.institutionId
    }
    if (kind === 'xlsx') await exportStudentXlsx(db, student, lang, options)
    else if (kind === 'docx') await exportStudentDocx(db, student, lang, options)
    else if (kind === 'pdf') await exportStudentPdf(db, student, lang, options)
    else if (kind === 'csv') exportStudentCsv(db, student, lang, options)
  }

  return (
    <div className="page">
      <PageHeader
        title={studentName(student, lang)}
        subtitle={`${student.code} · ${sectionName((db.sections || []).find(s => s.id === student.sectionId), lang)}`}
        actions={(
          <div className="row-actions">
            <Button variant="ghost" icon={ArrowLeft} onClick={() => navigate('students')}>{t('common.back')}</Button>
            {canDo('reports.export') ? (
              <ExportMenu
                formats={['xlsx', 'csv', 'pdf', 'docx']}
                onExport={runExport}
              />
            ) : null}
          </div>
        )}
      />

      {summary.rehab.markerSessionsLeft > 0 ? (
        <div className="banner banner-warning">
          <Activity size={20} />
          <div>
            <strong>{t('attendance.rehabTitle')}</strong>
            <p>{t('attendance.rehabBody')}</p>
          </div>
          <Badge tone="danger">{t('attendance.markerSessions')}: {summary.rehab.markerSessionsLeft}/2</Badge>
        </div>
      ) : null}

      <div className="stats-grid">
        <Stat icon={TrendingUp} label={t('students.strengthAvg')} value={formatScore(perf.strengthAverage)} hint={`${perf.strengthCount}/${perf.activeStrengthCount}`} />
        <Stat icon={Activity} label={t('students.navetteAvg')} value={formatScore(perf.navetteAverage)} />
        <Stat
          icon={UserRound}
          label={t('students.generalAvg')}
          value={perf.generalAverage === null ? t('students.incomplete') : formatScore(perf.generalAverage)}
          tone={perf.generalAverage === null ? 'warning' : 'accent'}
        />
        <Stat icon={HeartPulse} label={t('hooper.total')} value={latestHooper ? latestHooper.total : '—'} hint={latestHooper ? classificationLabel(latestHooper.classification, lang) : ''} />
        <Stat icon={Ruler} label={t('measurements.bmi')} value={latestMeasurement ? latestMeasurement.bmi : '—'} hint={latestMeasurement ? latestMeasurement.date : ''} />
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'performance', label: t('students.performance') },
          { value: 'hooper', label: t('nav.hooper') },
          { value: 'measurements', label: t('nav.measurements') },
          { value: 'attendance', label: t('nav.attendance') },
          { value: 'notes', label: t('common.notes') }
        ]}
      />

      {tab === 'performance' ? (
        <>
          <Card title={t('reports.testScores')} subtitle={t('results.historical')}>
            {summary.results.length === 0 ? <Empty text={t('students.noTests')} /> : (
              <div className="table-wrap">
                <table className="data-table">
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
                    {summary.results.map(result => (
                      <tr key={result.id}>
                        <td>{result.date}</td>
                        <td>{testLabel(result.testKey, lang)}</td>
                        <td>{result.raw}{result.testKey === 'navette' ? ` (${t('tests.level')})` : ''}</td>
                        <td>
                          {result.excluded
                            ? <Badge tone="warning">{t('students.excluded')}</Badge>
                            : result.score === null
                              ? <Badge tone="warning">{t('tests.unscored')}</Badge>
                              : <strong>{formatScore(result.score)}</strong>}
                        </td>
                        <td>{result.barmeVersion ? `v${result.barmeVersion} · ${result.barmeGender === 'male' ? t('common.male') : t('common.female')}` : '—'}</td>
                        <td>
                          {result.testKey === 'navette' && result.navette ? (
                            <small>
                              {formatScore(result.navette.speedKmh)} km/h · {formatScore(result.navette.speedMs, 3)} m/s
                              {result.navette.distanceM !== null ? ` · ${result.navette.distanceM} m` : ''}
                              {result.navette.timeSec !== null ? ` · ${result.navette.timeSec} s` : ''}
                            </small>
                          ) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <div className="grid-2">
            <Card title={t('reports.progress')}>
              <LineChart series={series.scores} emptyLabel={t('reports.noCharts')} />
            </Card>
            <Card title={t('reports.strengthVsNavette')}>
              <BarChart
                data={[
                  { label: t('students.strengthAvg'), value: perf.strengthAverage, color: '#1f7a5c' },
                  { label: t('students.navetteAvg'), value: perf.navetteAverage, color: '#8b5cb8' },
                  { label: t('students.generalAvg'), value: perf.generalAverage, color: '#c2703d' }
                ]}
                emptyLabel={t('reports.noCharts')}
              />
            </Card>
          </div>
        </>
      ) : null}

      {tab === 'hooper' ? (
        <div className="grid-2">
          <Card title={t('hooper.history')}>
            {summary.hooper.length === 0 ? <Empty text={t('students.noHooper')} icon={HeartPulse} /> : (
              <div className="table-wrap">
                <table className="data-table compact">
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
                        <td>{record.sleep}</td>
                        <td>{record.fatigue}</td>
                        <td>{record.pain}</td>
                        <td>{record.stress}</td>
                        <td><strong>{record.total}</strong></td>
                        <td><Badge tone={record.classification === 'excellent' || record.classification === 'good' ? 'success' : record.classification === 'moderate' ? 'warning' : 'danger'}>{classificationLabel(record.classification, lang)}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title={t('hooper.addAssessment')} subtitle={t('hooper.scaleNote')}>
            {canDo('hooper.write') ? (
              <form className="form-stack" onSubmit={saveHooper}>
                <Field label={t('hooper.date')}><Input type="date" value={hooperForm.date} onChange={e => setHooperForm({ ...hooperForm, date: e.target.value })} /></Field>
                {[
                  ['sleep', 'hooper.sleep'],
                  ['fatigue', 'hooper.fatigue'],
                  ['pain', 'hooper.pain'],
                  ['stress', 'hooper.stress']
                ].map(([key, label]) => (
                  <Field key={key} label={t(label)} hint={t(`hooper.${key}.${hooperForm[key]}`)}>
                    <Select value={hooperForm[key]} onChange={e => setHooperForm({ ...hooperForm, [key]: e.target.value })}>
                      {[1, 2, 3, 4, 5, 6, 7].map(level => <option key={level} value={level}>{level}</option>)}
                    </Select>
                  </Field>
                ))}
                <div className="inline-summary">
                  <span>{t('hooper.total')}: <strong>{hooperPreview.total ?? '—'}</strong></span>
                  <span>{t('hooper.classification')}: <strong>{classificationLabel(hooperPreview.classification, lang)}</strong></span>
                </div>
                <Button type="submit" icon={Plus}>{t('hooper.saveAssessment')}</Button>
              </form>
            ) : <p className="muted">{t('errors.forbidden')}</p>}
            <p className="muted small">{t('hooper.notMedical')}</p>
          </Card>

          <Card title={t('hooper.trend')} className="span-2">
            <LineChart series={series.hooper} emptyLabel={t('reports.noCharts')} />
          </Card>
        </div>
      ) : null}

      {tab === 'measurements' ? (
        <div className="grid-2">
          <Card title={t('measurements.history')}>
            {summary.measurements.length === 0 ? <Empty text={t('students.noMeasurements')} icon={Ruler} /> : (
              <div className="table-wrap">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>{t('common.date')}</th>
                      <th>{t('measurements.weight')}</th>
                      <th>{t('measurements.height')}</th>
                      <th>{t('measurements.bmi')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.measurements.map(record => (
                      <tr key={record.id}>
                        <td>{record.date}</td>
                        <td>{record.weightKg}</td>
                        <td>{record.heightCm}</td>
                        <td><strong>{record.bmi}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted small">{t('measurements.bmiNote')}</p>
          </Card>

          <Card title={t('measurements.addMeasurement')}>
            {canDo('measurements.write') ? (
              <form className="form-stack" onSubmit={saveMeasurement}>
                <Field label={t('measurements.date')}><Input type="date" value={measureForm.date} onChange={e => setMeasureForm({ ...measureForm, date: e.target.value })} /></Field>
                <Field label={t('measurements.weight')} required>
                  <Input type="number" step="0.1" min="1" value={measureForm.weightKg} onChange={e => setMeasureForm({ ...measureForm, weightKg: e.target.value })} required />
                </Field>
                <Field label={t('measurements.height')} required>
                  <Input type="number" step="0.1" min="30" value={measureForm.heightCm} onChange={e => setMeasureForm({ ...measureForm, heightCm: e.target.value })} required />
                </Field>
                <div className="inline-summary"><span>{t('measurements.bmi')}: <strong>{measurePreview ?? '—'}</strong></span></div>
                <Button type="submit" icon={Plus}>{t('common.save')}</Button>
              </form>
            ) : <p className="muted">{t('errors.forbidden')}</p>}
          </Card>

          <Card title={t('measurements.bmiComparison')} className="span-2">
            {!latestMeasurement ? <Empty text={t('measurements.insufficientData')} icon={Ruler} /> : bmiComparison.status === 'first' ? (
              <div className="inline-summary">
                <Badge tone="neutral">{t('measurements.firstMeasure')}</Badge>
                <span>{t('measurements.currentBmi')}: <strong>{latestMeasurement.bmi ?? '—'}</strong></span>
                <span>{t('common.date')}: {latestMeasurement.date}</span>
              </div>
            ) : (
              <div className="bmi-comparison-grid">
                <div className="bmi-comparison-col">
                  <div className="muted small">{t('measurements.previousMeasure')}</div>
                  <div><strong>{t('common.date')}:</strong> {previousMeasurement?.date || '—'}</div>
                  <div><strong>{t('measurements.weight')}:</strong> {previousMeasurement?.weightKg ?? '—'}</div>
                  <div><strong>{t('measurements.height')}:</strong> {previousMeasurement?.heightCm ?? '—'}</div>
                  <div><strong>{t('measurements.previousBmi')}:</strong> {bmiComparison.previousBmi ?? '—'}</div>
                </div>
                <div className="bmi-comparison-col">
                  <div className="muted small">{t('measurements.lastMeasure')}</div>
                  <div><strong>{t('common.date')}:</strong> {latestMeasurement?.date || '—'}</div>
                  <div><strong>{t('measurements.weight')}:</strong> {latestMeasurement?.weightKg ?? '—'}</div>
                  <div><strong>{t('measurements.height')}:</strong> {latestMeasurement?.heightCm ?? '—'}</div>
                  <div><strong>{t('measurements.currentBmi')}:</strong> {bmiComparison.currentBmi ?? '—'}</div>
                </div>
                <div className="bmi-comparison-col">
                  <div className="muted small">{t('measurements.variation')}</div>
                  <div><strong>{t('measurements.absoluteDiff')}:</strong> {bmiComparison.diff > 0 ? '+' : ''}{bmiComparison.diff ?? '—'}</div>
                  <div><strong>{t('measurements.percentChange')}:</strong> {bmiComparison.percent === null ? t('measurements.notAvailable') : `${bmiComparison.percent > 0 ? '+' : ''}${bmiComparison.percent}%`}</div>
                  <div><Badge tone={bmiComparison.variation === 'stable' ? 'neutral' : 'info'}>{t(`measurements.${bmiComparison.variation}`)}</Badge></div>
                </div>
              </div>
            )}
          </Card>

          <Card title={t('measurements.trend')}>
            <LineChart series={series.weight} emptyLabel={t('reports.noCharts')} />
          </Card>
          <Card title={t('measurements.bmi')}>
            <LineChart series={series.bmi} emptyLabel={t('reports.noCharts')} />
          </Card>
        </div>
      ) : null}

      {tab === 'attendance' ? (
        <Card title={t('reports.attendanceHistory')} subtitle={`${t('reports.attendanceRate')}: ${summary.attendanceRate ?? '—'}%`}>
          {summary.attendance.length === 0 ? <Empty text={t('students.noAttendance')} icon={CalendarDays} /> : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{t('common.date')}</th>
                    <th>{t('attendance.status')}</th>
                    <th>{t('attendance.reason')}</th>
                    <th>{t('attendance.minutesLate')}</th>
                    <th>{t('common.note')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...summary.attendance].reverse().map(record => (
                    <tr key={record.id}>
                      <td>{record.date}</td>
                      <td><Badge tone={record.status === 'present' ? 'success' : record.status === 'late' ? 'warning' : 'danger'}>{statusLabel(record.status, lang)}</Badge></td>
                      <td>{reasonLabel(record.absenceReason, lang)}</td>
                      <td>{record.minutesLate || 0}</td>
                      <td>{record.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}

      {tab === 'notes' ? (
        <div className="grid-2">
          <Card title={t('students.notesHistory')}>
            {summary.notes.length === 0 ? <Empty text={t('common.noData')} /> : (
              <ul className="timeline">
                {summary.notes.map(item => (
                  <li key={item.id}>
                    <strong>{item.authorName}</strong>
                    <small>{item.at.slice(0, 16).replace('T', ' ')}</small>
                    <p>{item.text}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={t('students.addNote')}>
            {canDo('notes.write') ? (
              <form className="form-stack" onSubmit={saveNote}>
                <Field label={t('common.note')} required>
                  <textarea className="input textarea" rows={4} value={note} onChange={e => setNote(e.target.value)} placeholder={t('students.notePlaceholder')} required />
                </Field>
                <Button type="submit" icon={Plus}>{t('common.add')}</Button>
              </form>
            ) : <p className="muted">{t('errors.forbidden')}</p>}
          </Card>
        </div>
      ) : null}
    </div>
  )
}
