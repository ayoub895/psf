import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BarChart3,
  Gauge,
  Layers,
  ShieldCheck,
  TrendingUp,
  User,
  Users
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  formatScore
} from '../lib/calc.js'
import {
  institutionName,
  listStudents,
  listTrainingYears,
  sectionName,
  studentName,
  studentSummary
} from '../lib/db.js'
import {
  buildTestAnalysis,
  computeCollectiveBmiStats,
  compareTestResults
} from '../lib/analysis.js'
import {
  exportBmiCsv,
  exportBmiDocx,
  exportBmiPdf,
  exportBmiXlsx,
  testLabel
} from '../lib/reports.js'
import {
  BarChart
} from '../components/charts.jsx'
import {
  analysisExportDefinition,
  downloadExport,
  individualAnalysisExportDefinition
} from '../lib/export/index.js'
import ExportMenu from '../components/ExportMenu.jsx'
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  InlineNote,
  PageHeader,
  Select,
  Stat,
  Tabs
} from '../components/ui.jsx'
import ComparisonPage from './ComparisonPage.jsx'

const TEST_KEYS = ['hold', 'forearm', 'abs', 'navette']
const SECTIONS = ['general', 'individual', 'collective', 'comparison']

const MISSING_LABEL_KEYS = {
  no_result: 'analysis.missing.no_result',
  pending: 'analysis.missing.pending',
  exempt: 'analysis.missing.exempt',
  excluded: 'analysis.missing.excluded',
  score_missing: 'analysis.missing.score_missing'
}

function missingLabel(reason, t) {
  return t(MISSING_LABEL_KEYS[reason] || 'analysis.missing.unknown')
}

function GeneralAnalysis() {
  const { db, institutionId, lang, t, selectedYearId, setSelectedYearId, canDo } = useApp()
  const years = useMemo(
    () => listTrainingYears(db, institutionId, { includeArchived: false }),
    [db, institutionId]
  )
  const sections = useMemo(
    () => (db.sections || []).filter(section => section.institutionId === institutionId),
    [db, institutionId]
  )
  const tests = useMemo(
    () => (db.tests || []).filter(test => test.institutionId === institutionId),
    [db, institutionId]
  )

  const [testKey, setTestKey] = useState('hold')
  const [yearId, setYearId] = useState(selectedYearId || years.find(year => year.status === 'active')?.id || years[0]?.id || '')
  const [sectionId, setSectionId] = useState('')

  const effectiveYearId = years.some(year => year.id === yearId) ? yearId : (years[0]?.id || '')

  const changeYear = nextId => {
    setYearId(nextId)
    setSelectedYearId(nextId)
  }

  const analysis = useMemo(() => buildTestAnalysis(db, institutionId, {
    testKey,
    trainingYearId: effectiveYearId || null,
    sectionId: sectionId || null
  }), [db, institutionId, testKey, effectiveYearId, sectionId])

  const distributionData = (analysis.summary?.distribution || []).map(bucket => ({
    label: bucket.label || bucket.key,
    value: bucket.count
  }))

  const isNavette = testKey === 'navette'
  const showsReps = ['hold', 'forearm', 'abs'].includes(testKey)

  if (tests.length === 0 || years.length === 0) {
    return <Empty text={t('analysis.noStudents')} icon={BarChart3} />
  }

  const sectionData = (analysis.sections || []).map(entry => ({
    label: sectionName(entry.section, lang),
    // Missing averages stay null (never an invented zero) so the chart renders
    // them as “—” instead of a zero-height real value.
    value: entry.summary?.averageScore ?? null
  }))

  const scoredCount = analysis.summary.withResult
  const averageRawLabel = analysis.summary.mixedUnits
    ? t('analysis.mixedUnits')
    : `${formatScore(analysis.summary.averageRaw)} ${analysis.summary.rawUnit || ''}`
  const institutionLabel = institutionName((db.institutions || []).find(item => item.id === institutionId), lang)
  const yearLabel = years.find(year => year.id === effectiveYearId)?.label || ''
  const sectionLabel = sectionName(sections.find(section => section.id === sectionId), lang)
  const exportFilters = [
    sectionLabel ? `${t('common.section')}: ${sectionLabel}` : '',
    yearLabel ? `${t('years.label')}: ${yearLabel}` : ''
  ].filter(Boolean)
  const exportGeneral = async format => {
    const def = analysisExportDefinition({
      analysis,
      sections,
      lang,
      institution: institutionLabel,
      year: yearLabel,
      filters: exportFilters
    })
    await downloadExport(def, format)
  }

  return (
    <>
      <Card>
        <div className="toolbar">
          <Field label={t('nav.tests')}>
            <Select value={testKey} onChange={event => setTestKey(event.target.value)}>
              {TEST_KEYS.map(key => <option key={key} value={key}>{testLabel(key, lang)}</option>)}
            </Select>
          </Field>
          <Field label={t('years.label')}>
            <Select value={effectiveYearId} onChange={event => changeYear(event.target.value)}>
              {years.map(year => <option key={year.id} value={year.id}>{year.label}</option>)}
            </Select>
          </Field>
          <Field label={t('common.section')}>
            <Select value={sectionId} onChange={event => setSectionId(event.target.value)}>
              <option value="">{t('common.allSections')}</option>
              {sections.map(section => (
                <option key={section.id} value={section.id}>{sectionName(section, lang)}</option>
              ))}
            </Select>
          </Field>
          {canDo('reports.export') ? (
            <ExportMenu
              formats={['xlsx', 'csv', 'pdf', 'docx']}
              onExport={exportGeneral}
              disabled={analysis.summary.participants === 0}
              disabledReason={analysis.summary.participants === 0 ? t('common.noData') : ''}
            />
          ) : null}
        </div>
        <div className="inline-summary">
          <Badge tone="neutral">{t('analysis.readOnly')}</Badge>
          <span>{t('analysis.unit')}: <strong>{analysis.summary.rawUnit || '—'}</strong></span>
          {analysis.cancelled ? <Badge tone="warning">{t('analysis.cancelled')}</Badge> : null}
        </div>
      </Card>

      {analysis.summary.participants === 0 ? <Empty text={t('analysis.noStudents')} icon={Users} /> : (
        <>
          <div className="stats-grid">
            <Stat icon={Users} label={t('analysis.participants')} value={analysis.summary.participants} />
            <Stat icon={Gauge} label={t('analysis.withResult')} value={scoredCount} tone="success" />
            <Stat icon={AlertTriangle} label={t('analysis.missing')} value={analysis.summary.missing} tone={analysis.summary.missing ? 'warning' : 'success'} />
            <Stat icon={TrendingUp} label={t('analysis.averageScore')} value={formatScore(analysis.summary.averageScore)} />
            <Stat icon={BarChart3} label={t('analysis.medianScore')} value={formatScore(analysis.summary.medianScore)} />
            <Stat icon={ShieldCheck} label={t('analysis.minMax')} value={`${formatScore(analysis.summary.minScore)} / ${formatScore(analysis.summary.maxScore)}`} />
          </div>

          <Card title={t('analysis.rawAverage')} subtitle={averageRawLabel}>
            <div className="inline-summary">
              <span>{t('analysis.directionHigher')}: <strong>{analysis.direction === 'lower' ? t('analysis.directionLower') : t('analysis.directionHigher')}</strong></span>
              {analysis.summary.nonQuarterScores > 0 ? (
                <Badge tone="warning">{t('analysis.nonQuarterNote', { count: analysis.summary.nonQuarterScores })}</Badge>
              ) : null}
            </div>
            {isNavette ? (
              <div className="inline-summary">
                <span>{t('analysis.speedKmh')}: <strong>{formatScore(analysis.summary.averageSpeedKmh)}</strong> km/h</span>
                <span>{t('analysis.speedMs')}: <strong>{formatScore(analysis.summary.averageSpeedMs, 3)}</strong> m/s</span>
              </div>
            ) : null}
            {showsReps && analysis.summary.averageRepsPerSecond !== null ? (
              <div className="inline-summary">
                <span>{t('analysis.repsPerSecond')}: <strong>{formatScore(analysis.summary.averageRepsPerSecond, 3)}</strong></span>
                <span className="muted small">{t('analysis.reps60Note')}</span>
              </div>
            ) : null}
            {isNavette ? (
              <p className="muted small">
                {analysis.protocolDocumented
                  ? `${t('analysis.protocolDocumented')}: ${analysis.protocolSource || '—'}`
                  : t('analysis.protocolUndocumented')}
              </p>
            ) : null}
          </Card>

          <div className="grid-2">
            <Card title={t('analysis.distribution')} subtitle={t('analysis.distributionHint')}>
              {distributionData.every(row => row.value === 0) ? (
                <Empty text={t('common.noData')} icon={BarChart3} />
              ) : (
                <BarChart
                  data={distributionData}
                  title={t('analysis.chartTitle.distribution', { test: testLabel(testKey, lang) })}
                  yLabel={t('analysis.axis.students')}
                  xLabel={t('analysis.scoreBuckets')}
                  source={t('analysis.source')}
                  unit=""
                />
              )}
            </Card>

            <Card title={t('analysis.sectionBreakdown')} subtitle={t('analysis.sectionHint')}>
              {sectionData.length === 0 ? <Empty text={t('common.noData')} icon={Users} /> : (
                <BarChart
                  data={sectionData}
                  title={t('analysis.chartTitle.sections', { test: testLabel(testKey, lang) })}
                  yLabel={t('analysis.axis.score')}
                  xLabel={t('analysis.axis.section')}
                  source={t('analysis.source')}
                  unit="/20"
                />
              )}
            </Card>
          </div>

          <Card title={t('analysis.missingReasons')} subtitle={t('analysis.missingHint')}>
            {(!Array.isArray(analysis.missingBreakdown) || analysis.missingBreakdown.length === 0) ? (
              <InlineNote tone="success">{t('analysis.noMissing')}</InlineNote>
            ) : (
              <div className="table-wrap">
                <table className="data-table compact">
                  <thead>
                    <tr><th>{t('analysis.reason')}</th><th>{t('common.count')}</th></tr>
                  </thead>
                  <tbody>
                    {analysis.missingBreakdown.map(item => (
                      <tr key={item.reason}>
                        <td>{missingLabel(item.reason, t)}</td>
                        <td><Badge tone="warning">{item.count}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title={t('analysis.studentsDetail')} subtitle={t('analysis.detailHint')}>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('common.code')}</th>
                    <th>{t('common.name')}</th>
                    <th>{t('common.section')}</th>
                    <th>{t('common.date')}</th>
                    <th>{t('tests.rawValue')}</th>
                    <th>{t('tests.score')}</th>
                    {isNavette ? <th>{t('analysis.speedKmh')}</th> : null}
                    {isNavette ? <th>{t('analysis.speedMs')}</th> : null}
                    {showsReps ? <th>{t('analysis.repsPerSecond')}</th> : null}
                    <th>{t('common.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.rows.map(row => (
                    <tr key={row.student.id}>
                      <td><code>{row.student.code}</code></td>
                      <td>{studentName(row.student, lang)}</td>
                      <td>{sectionName(sections.find(section => section.id === row.student.sectionId), lang)}</td>
                      <td>{row.result?.date || '—'}</td>
                      <td>{row.metrics ? `${formatScore(row.metrics.raw)} ${row.metrics.unit || ''}` : '—'}</td>
                      <td>{row.result?.score !== null && row.result?.score !== undefined ? `${formatScore(row.result.score)}/20` : '—'}</td>
                      {isNavette ? <td>{formatScore(row.metrics?.conversion?.speedKmh)}</td> : null}
                      {isNavette ? <td>{formatScore(row.metrics?.conversion?.speedMs, 3)}</td> : null}
                      {showsReps ? <td>{row.metrics?.conversion?.repetitionsPerSecond !== undefined ? formatScore(row.metrics.conversion.repetitionsPerSecond, 3) : '—'}</td> : null}
                      <td>
                        {row.eligible
                          ? <Badge tone="success">{t('analysis.scored')}</Badge>
                          : <Badge tone="warning">{missingLabel(row.missingReason, t)}</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </>
  )
}

function CollectiveBmiAnalysis() {
  const { db, institutionId, lang, t, selectedYearId, setSelectedYearId, user, institutionOverride, canDo } = useApp()
  const years = useMemo(() => listTrainingYears(db, institutionId, { includeArchived: false }), [db, institutionId])
  const sections = useMemo(() => (db.sections || []).filter(s => s.institutionId === institutionId), [db, institutionId])
  const [yearId, setYearId] = useState(selectedYearId || years.find(y => y.status === 'active')?.id || years[0]?.id || '')
  const [sectionId, setSectionId] = useState('')
  const effectiveYearId = years.some(y => y.id === yearId) ? yearId : (years[0]?.id || '')

  const stats = useMemo(() => computeCollectiveBmiStats(db, institutionId, {
    trainingYearId: effectiveYearId || null,
    sectionId: sectionId || null
  }), [db, institutionId, effectiveYearId, sectionId])

  const distData = Object.entries(stats.institution.adultDistribution || {}).map(([key, value]) => ({
    label: t(`bmi.${key}`),
    value
  }))

  const changeYear = nextId => { setYearId(nextId); setSelectedYearId(nextId) }

  const exportBmi = async (format) => {
    // Let ExportMenu own the single success/error toast: never swallow an
    // error here and then report success upstream.
    const opts = { actor: user, override: institutionOverride, institutionId, trainingYearId: effectiveYearId || null, sectionId: sectionId || null }
    if (format === 'csv') exportBmiCsv(db, lang, opts)
    if (format === 'xlsx') await exportBmiXlsx(db, lang, opts)
    if (format === 'docx') await exportBmiDocx(db, lang, opts)
    if (format === 'pdf') await exportBmiPdf(db, lang, opts)
  }

  return (
    <>
      <Card>
        <div className="toolbar">
          <Field label={t('years.label')}>
            <Select value={effectiveYearId} onChange={e => changeYear(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {years.map(y => <option key={y.id} value={y.id}>{y.label}</option>)}
            </Select>
          </Field>
          <Field label={t('common.section')}>
            <Select value={sectionId} onChange={e => setSectionId(e.target.value)}>
              <option value="">{t('common.allSections')}</option>
              {sections.map(s => <option key={s.id} value={s.id}>{sectionName(s, lang)}</option>)}
            </Select>
          </Field>
        </div>
        <div className="inline-summary">
          <span>{t('bmi.referencePeriod')}</span>
          <span>{t('bmi.weightedByObservations')}</span>
        </div>
      </Card>

      <div className="stats-grid">
        <Stat icon={Users} label={t('bmi.totalStudents')} value={stats.institution.totalStudents} />
        <Stat icon={Gauge} label={t('bmi.validMeasures')} value={stats.institution.validCount} tone="success" />
        <Stat icon={AlertTriangle} label={t('bmi.missingMeasures')} value={stats.institution.missingCount} tone={stats.institution.missingCount ? 'warning' : 'success'} />
        <Stat icon={TrendingUp} label={t('bmi.adultAvg')} value={stats.institution.adultAvg ?? '—'} />
        <Stat icon={BarChart3} label={t('bmi.adultMin')} value={stats.institution.adultMin ?? '—'} />
        <Stat icon={BarChart3} label={t('bmi.adultMax')} value={stats.institution.adultMax ?? '—'} />
        <Stat icon={Users} label={t('bmi.adultCount')} value={stats.institution.adultCount} />
        <Stat icon={Users} label={t('bmi.minorCount')} value={stats.institution.minorCount} />
      </div>

      <Card title={t('bmi.minorAvgDescriptive')}>
        <div className="inline-summary">
          <span>{t('bmi.minorAvgDescriptive')}: <strong>{stats.institution.minorAvgDescriptive ?? '—'}</strong></span>
          <span>{t('common.min')}: <strong>{stats.institution.minorMinDescriptive ?? '—'}</strong></span>
          <span>{t('common.max')}: <strong>{stats.institution.minorMaxDescriptive ?? '—'}</strong></span>
        </div>
      </Card>

      <div className="grid-2">
        <Card title={t('bmi.categoryDistribution')}>
          {distData.every(d => d.value === 0) ? <Empty text={t('bmi.noValidMeasures')} icon={BarChart3} /> : (
            <BarChart data={distData} title={t('bmi.categoryDistribution')} yLabel={t('common.count')} xLabel={t('measurements.bmiClassification')} source={t('analysis.source')} unit="" />
          )}
        </Card>
        <Card title={t('bmi.sectionStats')}>
          {stats.sections.length === 0 ? <Empty text={t('common.noData')} icon={Users} /> : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead><tr>
                  <th>{t('common.section')}</th><th>{t('bmi.totalStudents')}</th><th>{t('bmi.validMeasures')}</th><th>{t('bmi.missingMeasures')}</th><th>{t('bmi.adultAvg')}</th><th>{t('bmi.adultMin')}</th><th>{t('bmi.adultMax')}</th><th>{t('bmi.adultCount')}</th><th>{t('bmi.minorCount')}</th>
                </tr></thead>
                <tbody>
                  {stats.sections.map(s => (
                    <tr key={s.sectionId || 'all'}>
                      <td>{sectionName(s.section, lang)}</td>
                      <td>{s.totalStudents}</td>
                      <td>{s.validCount}</td>
                      <td>{s.missingCount}</td>
                      <td>{s.adultAvg ?? '—'}</td>
                      <td>{s.adultMin ?? '—'}</td>
                      <td>{s.adultMax ?? '—'}</td>
                      <td>{s.adultCount}</td>
                      <td>{s.minorCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Card title={t('bmi.exportTitle')} subtitle={t('bmi.referencePeriod')}>
        {canDo('reports.export') ? (
          <ExportMenu
            formats={['xlsx', 'csv', 'pdf', 'docx']}
            onExport={exportBmi}
          />
        ) : <p className="muted small">{t('tests.viewOnly')}</p>}
      </Card>
    </>
  )
}

function IndividualTestComparison() {
  const { db, institutionId, lang, t, selectedYearId, setSelectedYearId, canDo } = useApp()
  const years = useMemo(() => listTrainingYears(db, institutionId, { includeArchived: false }), [db, institutionId])
  const sections = useMemo(() => (db.sections || []).filter(s => s.institutionId === institutionId), [db, institutionId])
  const [yearId, setYearId] = useState(selectedYearId || years.find(y => y.status === 'active')?.id || years[0]?.id || '')
  const [sectionId, setSectionId] = useState('')
  const effectiveYearId = years.some(y => y.id === yearId) ? yearId : (years[0]?.id || '')
  const students = useMemo(() => listStudents(db, institutionId, { sectionId: sectionId || null, status: 'active' }), [db, institutionId, sectionId])
  const [studentId, setStudentId] = useState(students[0]?.id || '')
  const effectiveStudentId = students.some(s => s.id === studentId) ? studentId : (students[0]?.id || '')
  const student = students.find(s => s.id === effectiveStudentId)
  const summary = student ? studentSummary(db, student, { trainingYearId: effectiveYearId || null }) : null
  const comparisons = useMemo(() => {
    if (!summary) return []
    return TEST_KEYS.map(key => ({ key, ...compareTestResults(summary.results.filter(r => r.testKey === key), key) }))
  }, [summary])

  const changeYear = nextId => { setYearId(nextId); setSelectedYearId(nextId) }
  const fmt = (v) => v === null || v === undefined ? '—' : (typeof v === 'number' ? formatScore(v, 4).replace(/\.?0+$/, '') : v)
  const institutionLabel = institutionName((db.institutions || []).find(item => item.id === institutionId), lang)
  const yearLabel = years.find(y => y.id === effectiveYearId)?.label || ''
  const sectionLabel = sectionName(sections.find(s => s.id === (sectionId || student?.sectionId)), lang)
  const exportIndividual = async format => {
    if (!student || !summary) throw new Error('empty')
    const def = individualAnalysisExportDefinition({
      student,
      summary,
      comparisons,
      lang,
      institution: institutionLabel,
      year: yearLabel,
      section: sectionLabel,
      filters: [
        yearLabel ? `${t('years.label')}: ${yearLabel}` : '',
        sectionLabel ? `${t('common.section')}: ${sectionLabel}` : ''
      ].filter(Boolean)
    })
    await downloadExport(def, format)
  }

  return (
    <>
      <Card>
        <div className="toolbar">
          <Field label={t('years.label')}>
            <Select value={effectiveYearId} onChange={e => changeYear(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {years.map(y => <option key={y.id} value={y.id}>{y.label}</option>)}
            </Select>
          </Field>
          <Field label={t('common.section')}>
            <Select value={sectionId} onChange={e => setSectionId(e.target.value)}>
              <option value="">{t('common.allSections')}</option>
              {sections.map(s => <option key={s.id} value={s.id}>{sectionName(s, lang)}</option>)}
            </Select>
          </Field>
          <Field label={t('common.student')}>
            <Select value={effectiveStudentId} onChange={e => setStudentId(e.target.value)}>
              {students.map(s => <option key={s.id} value={s.id}>{studentName(s, lang)} ({s.code})</option>)}
            </Select>
          </Field>
          {canDo('reports.export') ? (
            <ExportMenu
              formats={['xlsx', 'csv', 'pdf', 'docx']}
              onExport={exportIndividual}
              disabled={!student || !summary}
              disabledReason={!student ? t('students.noStudents') : ''}
            />
          ) : null}
        </div>
      </Card>

      {!student ? <Empty text={t('students.noStudents')} icon={User} /> : (
        <Card title={t('tests.comparisonTitle')} subtitle={studentName(student, lang)}>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{t('nav.tests')}</th>
                  <th>{t('tests.previousDate')}</th>
                  <th>{t('tests.previousResult')}</th>
                  <th>{t('tests.latestDate')}</th>
                  <th>{t('tests.latestResult')}</th>
                  <th>{t('tests.absoluteDiff')}</th>
                  <th>{t('tests.percentChange')}</th>
                  <th>{t('tests.evolution')}</th>
                </tr>
              </thead>
              <tbody>
                {comparisons.map(c => {
                  const tone = c.status === 'ok' ? (c.evolution === 'improved' ? 'success' : c.evolution === 'regressed' ? 'danger' : 'neutral') : 'neutral'
                  const evolutionLabel = c.status === 'ok' ? t(`tests.${c.evolution}`)
                    : c.status === 'first' ? t('tests.firstMeasure')
                    : t('tests.noData')
                  return (
                    <tr key={c.key}>
                      <td><strong>{testLabel(c.key, lang)}</strong></td>
                      <td>{c.previous?.date || '—'}</td>
                      <td>{c.previousValue !== null && c.previousValue !== undefined ? `${fmt(c.previousValue)} ${c.unit || ''}` : '—'}</td>
                      <td>{c.latest?.date || '—'}</td>
                      <td>{c.latestValue !== null && c.latestValue !== undefined ? `${fmt(c.latestValue)} ${c.unit || ''}` : '—'}</td>
                      <td>{c.status === 'ok' ? `${c.diff > 0 ? '+' : ''}${fmt(c.diff)}` : '—'}</td>
                      <td>{c.status === 'ok' ? (c.percent === null ? t('tests.notAvailable') : `${c.percent > 0 ? '+' : ''}${fmt(c.percent)}%`) : '—'}</td>
                      <td><Badge tone={tone}>{evolutionLabel}</Badge></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  )
}

export default function AnalysisPage({ initialSection = 'general' } = {}) {
  const { t } = useApp()
  const initial = SECTIONS.includes(initialSection) ? initialSection : 'general'
  const [section, setSection] = useState(initial)

  useEffect(() => {
    if (SECTIONS.includes(initialSection)) setSection(initialSection)
  }, [initialSection])

  const tabs = [
    { value: 'general', label: t('analysis.tab.general') },
    { value: 'individual', label: t('analysis.tab.individual') },
    { value: 'collective', label: t('analysis.tab.collective') },
    { value: 'comparison', label: t('analysis.tab.comparison') }
  ]

  return (
    <div className="page">
      <PageHeader
        title={t('analysis.title')}
        subtitle={t('analysis.workspaceSubtitle')}
      />

      <Tabs tabs={tabs} value={section} onChange={setSection} />

      {section === 'general' ? <GeneralAnalysis /> : null}
      {section === 'individual' ? <IndividualTestComparison /> : null}
      {section === 'collective' ? <CollectiveBmiAnalysis /> : null}
      {section === 'comparison' ? <ComparisonPage embedded /> : null}
    </div>
  )
}
