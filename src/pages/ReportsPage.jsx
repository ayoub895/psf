import React, { useMemo, useState } from 'react'
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  FileText,
  Users
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  formatScore
} from '../lib/calc.js'
import {
  listStudents,
  listTrainingYears,
  sectionName,
  studentName
} from '../lib/db.js'
import {
  buildGroupReport,
  buildInstitutionReport,
  buildStudentReport,
  exportGroupCsv,
  exportGroupDocx,
  exportGroupPdf,
  exportGroupXlsx,
  exportInstitutionCsv,
  exportInstitutionDocx,
  exportInstitutionPdf,
  exportInstitutionXlsx,
  exportStudentCsv,
  exportStudentDocx,
  exportStudentPdf,
  exportStudentXlsx,
  testLabel
} from '../lib/reports.js'
import {
  BarChart,
  Donut,
  LineChart,
  PALETTE
} from '../components/charts.jsx'
import ExportMenu from '../components/ExportMenu.jsx'
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  PageHeader,
  Select,
  Stat,
  Tabs
} from '../components/ui.jsx'

function scoreSeriesArray(report, lang) {
  return ['hold', 'forearm', 'abs', 'navette']
    .map((key, index) => ({
      name: testLabel(key, lang),
      color: PALETTE[index % PALETTE.length],
      points: report.scoreSeries[key] || []
    }))
    .filter(series => series.points.length > 0)
}

function measurementSeriesArray(points, t) {
  return [
    { key: 'weightKg', label: t('measurements.weight'), color: PALETTE[0] },
    { key: 'heightCm', label: t('measurements.height'), color: PALETTE[2] },
    { key: 'bmi', label: t('measurements.bmi'), color: PALETTE[1] }
  ]
    .map(series => ({ name: series.label, color: series.color, points: points[series.key] || [] }))
    .filter(series => series.points.length > 0)
}

function hooperSeriesArray(points, t) {
  return points && points.length
    ? [{ name: t('hooper.total'), color: PALETTE[4], points }]
    : []
}

function absenceLineSeries(points, t) {
  return points && points.length
    ? [{ name: t('attendance.absentCount'), color: '#a8425a', points }]
    : []
}

function attendanceBarData(report, t) {
  const counts = report.attendanceCounts || {}
  return [
    { label: t('attendance.presentCount'), value: counts.present || 0, color: '#1f7a5c' },
    { label: t('attendance.absentCount'), value: counts.absent || 0, color: '#a8425a' },
    { label: t('attendance.lateCount'), value: counts.late || 0, color: '#c2703d' }
  ]
}

function testBarData(card, lang) {
  return ['hold', 'forearm', 'abs', 'navette'].map(key => ({
    label: testLabel(key, lang),
    value: card.performance?.scores?.[key]
  }))
}

export default function ReportsPage() {
  const {
    db, institutionId, institution, lang, t, toast, user, institutionOverride,
    canDo, selectedYearId, setSelectedYearId
  } = useApp()
  const [tab, setTab] = useState('individual')
  const students = listStudents(db, institutionId)
  const sections = (db.sections || []).filter(section => section.institutionId === institutionId)
  const years = useMemo(
    () => listTrainingYears(db, institutionId, { includeArchived: true })
      .sort((a, b) => String(b.label).localeCompare(String(a.label))),
    [db, institutionId]
  )
  const [studentId, setStudentId] = useState(students[0]?.id || '')
  const [sectionId, setSectionId] = useState(sections[0]?.id || '')
  const [reportYearId, setReportYearId] = useState(
    selectedYearId || years.find(year => year.status === 'active')?.id || years[0]?.id || ''
  )

  const student = students.find(item => item.id === studentId)
  const sectionStudents = students.filter(item => item.sectionId === sectionId)
  const canView = canDo('reports.view')
  const canExport = canDo('reports.export')
  const reportOptions = useMemo(
    () => ({
      trainingYearId: reportYearId || null,
      actor: user,
      override: institutionOverride,
      generatedAt: new Date().toISOString(),
      logoDataUrl: institution?.logo?.dataUrl || institution?.logoDataUrl || institution?.logoUrl || null
    }),
    [reportYearId, user, institutionOverride, institution]
  )

  const changeYear = value => {
    setReportYearId(value)
    setSelectedYearId(value || null)
  }

  const individual = useMemo(
    () => (student && institutionId ? buildStudentReport(db, student, lang, reportOptions) : null),
    [db, student, institutionId, lang, reportOptions]
  )
  const group = useMemo(
    () => (institutionId ? buildGroupReport(db, sectionStudents, lang, { ...reportOptions, institutionId }) : null),
    [db, sectionStudents, institutionId, lang, reportOptions]
  )
  const institutionReport = useMemo(
    () => (tab === 'institution' && institutionId ? buildInstitutionReport(db, institutionId, lang, reportOptions) : null),
    [tab, db, institutionId, lang, reportOptions]
  )

  const run = async fn => {
    try {
      await fn()
      toast(t('reports.exported'))
    } catch (error) {
      console.error(error)
      toast(t('reports.exportError'), 'error')
    }
  }

  if (!db || !canView || !institutionId) {
    return (
      <div className="page">
        <PageHeader title={t('reports.title')} subtitle={t('reports.subtitle')} />
        <Card title={t('common.error')}><Empty text={t('reports.noData')} /></Card>
      </div>
    )
  }

  return (
    <div className="page">
      <PageHeader title={t('reports.title')} subtitle={t('reports.subtitle')} />

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'individual', label: t('reports.individual') },
          { value: 'group', label: t('reports.group') },
          { value: 'institution', label: t('reports.institutionWide') }
        ]}
      />

      {tab === 'individual' ? (
        <>
          <Card>
            <div className="toolbar">
              <Field label={t('reports.selectYear')}>
                <Select value={reportYearId} onChange={event => changeYear(event.target.value)}>
                  <option value="">{t('common.all')}</option>
                  {years.map(year => (
                    <option key={year.id} value={year.id}>
                      {year.label}{year.archived ? ` (${t('years.archived')})` : ''}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('reports.selectStudent')}>
                <Select value={studentId} onChange={event => setStudentId(event.target.value)}>
                  {students.map(item => <option key={item.id} value={item.id}>{studentName(item, lang)} — {item.code}</option>)}
                </Select>
              </Field>
              {canExport ? (
                <ExportMenu
                  formats={['xlsx', 'csv', 'pdf', 'docx']}
                  disabled={!student}
                  disabledReason={!student ? t('reports.noData') : ''}
                  onExport={async format => {
                    if (format === 'xlsx') await exportStudentXlsx(db, student, lang, reportOptions)
                    else if (format === 'docx') await exportStudentDocx(db, student, lang, reportOptions)
                    else if (format === 'pdf') await exportStudentPdf(db, student, lang, reportOptions)
                    else exportStudentCsv(db, student, lang, reportOptions)
                  }}
                />
              ) : null}
            </div>
          </Card>

          {!individual ? <Empty text={t('reports.noData')} /> : (
            <>
              <div className="stats-grid">
                <Stat icon={Users} label={t('students.strengthAvg')} value={formatScore(individual.performance.strengthAverage)} hint={`${individual.performance.strengthCount}/${individual.performance.activeStrengthCount}`} />
                <Stat icon={BarChart3} label={t('students.navetteAvg')} value={formatScore(individual.performance.navetteAverage)} />
                <Stat icon={BarChart3} label={t('students.generalAvg')} value={individual.performance.generalAverage === null ? t('students.incomplete') : formatScore(individual.performance.generalAverage)} tone="accent" />
                <Stat icon={Users} label={t('reports.attendanceRate')} value={`${individual.summary.attendanceRate ?? '—'}%`} />
                <Stat icon={BarChart3} label={t('reports.legacyUnknownYear')} value={individual.legacyUnknownYearCount} tone="warning" />
              </div>

              <Card title={t('students.identity')} subtitle={`${t('reports.generatedAt')}: ${individual.generatedAt.slice(0, 10)}`}>
                <div className="identity-grid">
                  <div><span>{t('common.name')}</span><strong>{individual.student.name}</strong></div>
                  <div><span>{t('students.studentCode')}</span><strong>{individual.student.code}</strong></div>
                  <div><span>{t('common.section')}</span><strong>{individual.student.section}</strong></div>
                  <div><span>{t('common.gender')}</span><strong>{individual.student.gender}</strong></div>
                  <div><span>{t('students.birthDate')}</span><strong>{individual.student.birthDate}</strong></div>
                  <div><span>{t('common.institution')}</span><strong>{individual.institution}</strong></div>
                </div>
              </Card>

              <div className="grid-2">
                <Card title={t('reports.progress')}>
                  <LineChart series={scoreSeriesArray(individual, lang)} emptyLabel={t('reports.noCharts')} />
                </Card>
                <Card title={t('reports.strengthVsNavette')}>
                  <BarChart
                    data={[
                      { label: t('students.strengthAvg'), value: individual.performance.strengthAverage, color: '#1f7a5c' },
                      { label: t('students.navetteAvg'), value: individual.performance.navetteAverage, color: '#8b5cb8' },
                      { label: t('students.generalAvg'), value: individual.performance.generalAverage, color: '#c2703d' }
                    ]}
                    emptyLabel={t('reports.noCharts')}
                  />
                </Card>
              </div>

              <div className="grid-2">
                <Card title={t('reports.measurementCharts')}>
                  <LineChart series={measurementSeriesArray(individual.measurementSeries, t)} emptyLabel={t('reports.noCharts')} />
                </Card>
                <Card title={t('reports.hooperChart')}>
                  <LineChart series={hooperSeriesArray(individual.hooperSeries, t)} emptyLabel={t('reports.noCharts')} />
                </Card>
              </div>

              <div className="grid-2">
                <Card title={t('reports.absenceChart')}>
                  <Donut segments={individual.absenceSegments} emptyLabel={t('reports.noCharts')} totalLabel={t('common.total')} />
                </Card>
                <Card title={t('reports.attendanceHistory')}>
                  <BarChart data={attendanceBarData(individual, t)} emptyLabel={t('reports.noCharts')} />
                </Card>
              </div>

              <Card title={t('reports.development')}>
                <LineChart series={absenceLineSeries(individual.absenceSeries, t)} emptyLabel={t('reports.noCharts')} />
              </Card>

              <Card title={t('reports.testScores')}>
                {individual.results.length === 0 ? <Empty text={t('tests.noResults')} /> : (
                  <div className="table-wrap">
                    <table className="data-table compact">
                      <thead>
                        <tr>
                          <th>{t('common.date')}</th>
                          <th>{t('nav.tests')}</th>
                          <th>{t('students.rawResult')}</th>
                          <th>{t('students.assignedScore')}</th>
                          <th>{t('results.mark')}</th>
                          <th>{t('results.barmeVersion')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {individual.results.map((result, index) => (
                          <tr key={index}>
                            <td>{result.date}</td>
                            <td>{result.test}</td>
                            <td>{result.raw}</td>
                            <td>{result.excluded ? <Badge tone="warning">{t('students.excluded')}</Badge> : result.score === null ? <Badge tone="warning">{t('tests.unscored')}</Badge> : <strong>{formatScore(result.score)}</strong>}</td>
                            <td>{result.mark ?? '—'}</td>
                            <td>{result.barmeLabel}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <div className="grid-2">
                <Card title={t('reports.hooperHistory')}>
                  {individual.hooper.length === 0 ? <Empty text={t('hooper.noAssessments')} /> : (
                    <table className="data-table compact">
                      <thead><tr><th>{t('common.date')}</th><th>{t('hooper.total')}</th><th>{t('hooper.classification')}</th></tr></thead>
                      <tbody>
                        {individual.hooper.map((row, index) => (
                          <tr key={index}><td>{row.date}</td><td>{row.total}</td><td>{row.classification}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </Card>
                <Card title={t('reports.measurementHistory')}>
                  {individual.measurements.length === 0 ? <Empty text={t('measurements.noMeasurements')} /> : (
                    <table className="data-table compact">
                      <thead><tr><th>{t('common.date')}</th><th>{t('measurements.weight')}</th><th>{t('measurements.height')}</th><th>{t('measurements.bmi')}</th></tr></thead>
                      <tbody>
                        {individual.measurements.map((row, index) => (
                          <tr key={index}><td>{row.date}</td><td>{row.weightKg}</td><td>{row.heightCm}</td><td>{row.bmi}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </Card>
              </div>

              <Card title={t('reports.attendanceHistory')}>
                {individual.attendance.length === 0 ? <Empty text={t('attendance.noRecords')} /> : (
                  <table className="data-table compact">
                    <thead><tr><th>{t('common.date')}</th><th>{t('attendance.status')}</th><th>{t('attendance.reason')}</th><th>{t('attendance.minutesLate')}</th></tr></thead>
                    <tbody>
                      {individual.attendance.map((row, index) => (
                        <tr key={index}><td>{row.date}</td><td>{row.status}</td><td>{row.reason}</td><td>{row.minutesLate}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>

              <Card title={t('students.notesHistory')}>
                {individual.notes.length === 0 ? <Empty text={t('common.noData')} /> : (
                  <ul className="timeline">
                    {individual.notes.map((note, index) => (
                      <li key={index}>
                        <strong>{note.author}</strong>
                        <small>{note.at.slice(0, 10)}</small>
                        <p>{note.text}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </>
          )}
        </>
      ) : tab === 'group' ? (
        <>
          <Card>
            <div className="toolbar">
              <Field label={t('reports.selectYear')}>
                <Select value={reportYearId} onChange={event => changeYear(event.target.value)}>
                  <option value="">{t('common.all')}</option>
                  {years.map(year => (
                    <option key={year.id} value={year.id}>
                      {year.label}{year.archived ? ` (${t('years.archived')})` : ''}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('reports.selectSection')}>
                <Select value={sectionId} onChange={event => setSectionId(event.target.value)}>
                  {sections.map(section => <option key={section.id} value={section.id}>{sectionName(section, lang)}</option>)}
                </Select>
              </Field>
              {canExport ? (
                <ExportMenu
                  formats={['xlsx', 'csv', 'pdf', 'docx']}
                  disabled={!sectionStudents.length}
                  disabledReason={!sectionStudents.length ? t('reports.noData') : ''}
                  onExport={async format => {
                    const opts = { ...reportOptions, institutionId }
                    if (format === 'xlsx') await exportGroupXlsx(db, sectionStudents, lang, opts)
                    else if (format === 'docx') await exportGroupDocx(db, sectionStudents, lang, opts)
                    else if (format === 'pdf') await exportGroupPdf(db, sectionStudents, lang, opts)
                    else exportGroupCsv(db, sectionStudents, lang, opts)
                  }}
                />
              ) : null}
            </div>
          </Card>

          {!group || group.students.length === 0 ? <Empty text={t('reports.noData')} /> : (
            <>
              <div className="stats-grid">
                <Stat icon={Users} label={t('reports.studentsIncluded')} value={group.students.length} />
                <Stat icon={Users} label={t('reports.incompleteStudents')} value={group.group.incompleteCount} tone="warning" />
                <Stat icon={BarChart3} label={t('students.strengthAvg')} value={formatScore(group.group.strengthAverage)} />
                <Stat icon={BarChart3} label={t('students.navetteAvg')} value={formatScore(group.group.navetteAverage)} />
                <Stat icon={BarChart3} label={t('reports.groupAverage')} value={formatScore(group.group.generalAverage)} tone="accent" />
                <Stat icon={BarChart3} label={t('reports.legacyUnknownYear')} value={group.legacyUnknownYearCount} />
              </div>

              <div className="grid-2">
                <Card title={t('reports.groupComparison')}>
                  <BarChart
                    data={group.students.map((card, index) => ({
                      label: card.student.code,
                      value: card.performance.generalAverage,
                      color: PALETTE[index % PALETTE.length]
                    }))}
                    emptyLabel={t('reports.noCharts')}
                  />
                </Card>
                <Card title={t('reports.strengthVsNavette')}>
                  <BarChart
                    data={[
                      { label: t('students.strengthAvg'), value: group.group.strengthAverage, color: '#1f7a5c' },
                      { label: t('students.navetteAvg'), value: group.group.navetteAverage, color: '#8b5cb8' },
                      { label: t('reports.groupAverage'), value: group.group.generalAverage, color: '#c2703d' }
                    ]}
                    emptyLabel={t('reports.noCharts')}
                  />
                </Card>
              </div>

              <Card title={t('reports.studentCards')} subtitle={`${t('reports.generatedAt')}: ${group.generatedAt.slice(0, 10)} — completeCount: ${group.group.completeCount} / incompleteCount: ${group.group.incompleteCount} / denominator: ${group.group.denominator}`}>
                <div className="student-cards">
                  {group.students.map(card => (
                    <article key={card.student.id} className="student-report-card">
                      <header>
                        <div>
                          <strong>{card.student.name}</strong>
                          <small>{card.student.code} · {card.student.section}</small>
                        </div>
                        {card.performance.complete !== true
                          ? <Badge tone="warning">{t('students.incomplete')}</Badge>
                          : <Badge tone="success">{formatScore(card.performance.generalAverage)}</Badge>}
                      </header>
                      <div className="mini-stats">
                        <span>{t('students.strengthAvg')}: <strong>{formatScore(card.performance.strengthAverage)}</strong></span>
                        <span>{t('students.navetteAvg')}: <strong>{formatScore(card.performance.navetteAverage)}</strong></span>
                      </div>
                      <BarChart height={170} data={testBarData(card, lang)} emptyLabel={t('reports.noCharts')} />
                    </article>
                  ))}
                </div>
              </Card>
            </>
          )}
        </>
      ) : (
        <>
          <Card>
            <div className="toolbar">
              <Field label={t('reports.selectYear')}>
                <Select value={reportYearId} onChange={event => changeYear(event.target.value)}>
                  <option value="">{t('common.all')}</option>
                  {years.map(year => (
                    <option key={year.id} value={year.id}>
                      {year.label}{year.archived ? ` (${t('years.archived')})` : ''}
                    </option>
                  ))}
                </Select>
              </Field>
              {canExport ? (
                <ExportMenu
                  formats={['xlsx', 'csv', 'pdf', 'docx']}
                  disabled={!institutionReport || institutionReport.students.length === 0}
                  disabledReason={!institutionReport || institutionReport.students.length === 0 ? t('reports.noData') : ''}
                  onExport={async format => {
                    if (format === 'xlsx') await exportInstitutionXlsx(db, institutionId, lang, reportOptions)
                    else if (format === 'docx') await exportInstitutionDocx(db, institutionId, lang, reportOptions)
                    else if (format === 'pdf') await exportInstitutionPdf(db, institutionId, lang, reportOptions)
                    else exportInstitutionCsv(db, institutionId, lang, reportOptions)
                  }}
                />
              ) : null}
            </div>
          </Card>

          {!institutionReport || institutionReport.students.length === 0 ? <Empty text={t('reports.noData')} /> : (
            <>
              <div className="stats-grid">
                <Stat icon={Users} label={t('reports.studentsIncluded')} value={institutionReport.counts.studentsIncluded} />
                <Stat icon={Users} label={t('reports.incompleteStudents')} value={institutionReport.counts.incompleteCount} tone="warning" />
                <Stat icon={BarChart3} label={t('students.strengthAvg')} value={formatScore(institutionReport.group.strengthAverage)} />
                <Stat icon={BarChart3} label={t('students.navetteAvg')} value={formatScore(institutionReport.group.navetteAverage)} />
                <Stat icon={BarChart3} label={t('reports.groupAverage')} value={formatScore(institutionReport.group.generalAverage)} tone="accent" />
                <Stat icon={BarChart3} label={t('reports.legacyUnknownYear')} value={institutionReport.legacyUnknownYearCount} />
              </div>

              <Card title={t('reports.institutionSummary')} subtitle={`${t('reports.generatedAt')}: ${institutionReport.generatedAt.slice(0, 10)}`}>
                <div className="identity-grid">
                  <div><span>{t('common.institution')}</span><strong>{institutionReport.institution}</strong></div>
                  <div><span>{t('reports.allInstitutionStudents')}</span><strong>{institutionReport.counts.studentsIncluded}</strong></div>
                  <div><span>{t('reports.studentsExcluded')}</span><strong>{institutionReport.counts.studentsExcluded}</strong></div>
                  <div><span>{t('reports.sections')}</span><strong>{institutionReport.counts.sectionCount}</strong></div>
                  <div><span>completeCount</span><strong>{institutionReport.group.completeCount}</strong></div>
                  <div><span>incompleteCount</span><strong>{institutionReport.group.incompleteCount}</strong></div>
                  <div><span>denominator</span><strong>{institutionReport.group.denominator}</strong></div>
                  <div><span>{t('reports.legacyUnknownYear')}</span><strong>{institutionReport.legacyUnknownYearCount}</strong></div>
                </div>
              </Card>

              <div className="grid-2">
                <Card title={t('reports.sections')}>
                  <BarChart
                    data={institutionReport.chartData.sections.map((section, index) => ({
                      label: section.label,
                      value: section.value,
                      color: PALETTE[index % PALETTE.length]
                    }))}
                    emptyLabel={t('reports.noCharts')}
                  />
                </Card>
                <Card title={t('reports.strengthVsNavette')}>
                  <BarChart
                    data={[
                      { label: t('students.strengthAvg'), value: institutionReport.group.strengthAverage, color: '#1f7a5c' },
                      { label: t('students.navetteAvg'), value: institutionReport.group.navetteAverage, color: '#8b5cb8' },
                      { label: t('reports.groupAverage'), value: institutionReport.group.generalAverage, color: '#c2703d' }
                    ]}
                    emptyLabel={t('reports.noCharts')}
                  />
                </Card>
              </div>

              <div className="grid-2">
                <Card title={t('reports.measurementCharts')}>
                  <LineChart series={measurementSeriesArray(institutionReport.chartData.measurements, t)} emptyLabel={t('reports.noCharts')} />
                </Card>
                <Card title={t('reports.hooperChart')}>
                  <LineChart series={hooperSeriesArray(institutionReport.chartData.hooper, t)} emptyLabel={t('reports.noCharts')} />
                </Card>
              </div>

              <div className="grid-2">
                <Card title={t('reports.absenceChart')}>
                  <Donut segments={institutionReport.summaries.absence.segments} emptyLabel={t('reports.noCharts')} totalLabel={t('common.total')} />
                </Card>
                <Card title={t('reports.attendanceHistory')}>
                  <BarChart
                    data={[
                      { label: t('attendance.presentCount'), value: institutionReport.summaries.absence.counts.present, color: '#1f7a5c' },
                      { label: t('attendance.absentCount'), value: institutionReport.summaries.absence.counts.absent, color: '#a8425a' },
                      { label: t('attendance.lateCount'), value: institutionReport.summaries.absence.counts.late, color: '#c2703d' }
                    ]}
                    emptyLabel={t('reports.noCharts')}
                  />
                </Card>
              </div>

              <Card title={t('reports.allInstitutionStudents')}>
                <div className="student-cards">
                  {institutionReport.students.map(card => (
                    <article key={card.student.id} className="student-report-card">
                      <header>
                        <div>
                          <strong>{card.student.name}</strong>
                          <small>{card.student.code} · {card.student.section}</small>
                        </div>
                        {card.performance.complete !== true
                          ? <Badge tone="warning">{t('students.incomplete')}</Badge>
                          : <Badge tone="success">{formatScore(card.performance.generalAverage)}</Badge>}
                      </header>
                      <div className="mini-stats">
                        <span>{t('students.strengthAvg')}: <strong>{formatScore(card.performance.strengthAverage)}</strong></span>
                        <span>{t('students.navetteAvg')}: <strong>{formatScore(card.performance.navetteAverage)}</strong></span>
                      </div>
                      <BarChart height={170} data={testBarData(card, lang)} emptyLabel={t('reports.noCharts')} />
                      <LineChart height={160} series={hooperSeriesArray(card.hooperSeries, t)} emptyLabel={t('reports.noCharts')} />
                    </article>
                  ))}
                </div>
              </Card>
            </>
          )}
        </>
      )}
    </div>
  )
}
