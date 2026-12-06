import React, { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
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
  buildAnnualComparison,
  comparisonEntityLabel
} from '../lib/analysis.js'
import {
  exportComparisonCsv,
  exportComparisonDocx,
  exportComparisonPdf,
  exportComparisonXlsx,
  testLabel
} from '../lib/reports.js'
import ExportMenu from '../components/ExportMenu.jsx'
import {
  GroupedBarChart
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

const TEST_KEYS = ['hold', 'forearm', 'abs', 'navette']
const PERIOD_A_COLOR = '#1f7a5c'
const PERIOD_B_COLOR = '#c2703d'

function isoDay(date) {
  return date.toISOString().slice(0, 10)
}

function defaultPeriods(year) {
  if (!year?.startDate || !year?.endDate) return { aFrom: '', aTo: '', bFrom: '', bTo: '' }
  const start = new Date(`${year.startDate}T00:00:00Z`)
  const end = new Date(`${year.endDate}T00:00:00Z`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return { aFrom: '', aTo: '', bFrom: '', bTo: '' }
  }
  const middle = new Date((start.getTime() + end.getTime()) / 2)
  const nextDay = new Date(middle.getTime() + 86400000)
  return {
    aFrom: year.startDate,
    aTo: isoDay(middle),
    bFrom: isoDay(nextDay),
    bTo: year.endDate
  }
}

function deltaTone(value) {
  if (value === null || value === undefined) return 'neutral'
  if (value > 0) return 'success'
  if (value < 0) return 'warning'
  return 'neutral'
}

function deltaText(value) {
  if (value === null || value === undefined) return '—'
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return `${number > 0 ? '+' : ''}${formatScore(number)}`
}

export default function ComparisonPage({ embedded = false } = {}) {
  const { db, user, institutionId, lang, t, toast, canDo, selectedYearId, setSelectedYearId } = useApp()
  const years = useMemo(
    () => listTrainingYears(db, institutionId, { includeArchived: false }),
    [db, institutionId]
  )
  const sections = useMemo(
    () => (db.sections || []).filter(section => section.institutionId === institutionId),
    [db, institutionId]
  )
  const initialYearId = selectedYearId || years.find(year => year.status === 'active')?.id || years[0]?.id || ''
  const initialYear = years.find(year => year.id === initialYearId) || years[0] || null
  const initialPeriods = defaultPeriods(initialYear)

  const [yearId, setYearId] = useState(initialYearId)
  const [level, setLevel] = useState('institution')
  const [sectionId, setSectionId] = useState('')
  const [testKeys, setTestKeys] = useState(TEST_KEYS)
  const [aFrom, setAFrom] = useState(initialPeriods.aFrom)
  const [aTo, setATo] = useState(initialPeriods.aTo)
  const [bFrom, setBFrom] = useState(initialPeriods.bFrom)
  const [bTo, setBTo] = useState(initialPeriods.bTo)
  const [groupIds, setGroupIds] = useState([])
  const [groupSearch, setGroupSearch] = useState('')

  const effectiveYearId = years.some(year => year.id === yearId) ? yearId : (years[0]?.id || '')
  const effectiveYear = years.find(year => year.id === effectiveYearId) || null

  const changeYear = nextId => {
    const year = years.find(item => item.id === nextId) || null
    const periods = defaultPeriods(year)
    setYearId(nextId)
    setSelectedYearId(nextId)
    setAFrom(periods.aFrom)
    setATo(periods.aTo)
    setBFrom(periods.bFrom)
    setBTo(periods.bTo)
    setGroupIds([])
  }

  const groupCandidates = useMemo(() => {
    const term = groupSearch.trim().toLowerCase()
    return listStudents(db, institutionId)
      .filter(student => !effectiveYearId || !student.trainingYearId || student.trainingYearId === effectiveYearId)
      .filter(student => !sectionId || student.sectionId === sectionId)
      .filter(student => {
        if (!term) return true
        return [student.code, studentName(student, lang), studentName(student, 'fr'), studentName(student, 'ar')]
          .some(value => String(value || '').toLowerCase().includes(term))
      })
      .sort((a, b) => String(a.code).localeCompare(String(b.code)))
  }, [db, institutionId, effectiveYearId, sectionId, groupSearch, lang])

  const toggleTest = key => {
    setTestKeys(current => (
      current.includes(key) ? current.filter(item => item !== key) : [...current, key]
    ))
  }

  const toggleStudent = id => {
    setGroupIds(current => (
      current.includes(id) ? current.filter(item => item !== id) : [...current, id]
    ))
  }

  const options = {
    level,
    trainingYearId: effectiveYearId || null,
    sectionId: sectionId || null,
    testKeys,
    periodA: { from: aFrom, to: aTo },
    periodB: { from: bFrom, to: bTo },
    studentIds: level === 'group' ? groupIds : []
  }

  const comparison = useMemo(
    () => buildAnnualComparison(db, institutionId, options),
    [db, institutionId, level, effectiveYearId, sectionId, testKeys, aFrom, aTo, bFrom, bTo, groupIds]
  )

  const overlap = Boolean(aFrom && aTo && bFrom && bTo && aFrom <= bTo && bFrom <= aTo)

  const exportData = async kind => {
    const exportOptions = { ...options, actor: user, institutionId, lang }
    if (kind === 'csv') exportComparisonCsv(db, exportOptions)
    else if (kind === 'xlsx') await exportComparisonXlsx(db, exportOptions)
    else if (kind === 'pdf') await exportComparisonPdf(db, exportOptions)
    else if (kind === 'docx') await exportComparisonDocx(db, exportOptions)
  }

  const entityLabel = entry => (
    entry.entity.section ? sectionName(entry.entity.section, lang) : comparisonEntityLabel(level, lang)
  )

  const content = (
    <>
      {!embedded ? (
        <PageHeader
          title={t('comparison.title')}
          subtitle={t('comparison.subtitle')}
          actions={canDo('reports.export') ? (
            <ExportMenu
              formats={['xlsx', 'csv', 'pdf', 'docx']}
              onExport={exportData}
              disabled={!comparison.ok}
              disabledReason={!comparison.ok ? t('errors.invalidComparison') : ''}
            />
          ) : null}
        />
      ) : canDo('reports.export') ? (
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <ExportMenu
            formats={['xlsx', 'csv', 'pdf', 'docx']}
            onExport={exportData}
            disabled={!comparison.ok}
            disabledReason={!comparison.ok ? t('errors.invalidComparison') : ''}
          />
        </div>
      ) : null}

      <Card>
        <div className="toolbar">
          <Field label={t('years.label')}>
            <Select value={effectiveYearId} onChange={event => changeYear(event.target.value)}>
              {years.map(year => <option key={year.id} value={year.id}>{year.label}</option>)}
            </Select>
          </Field>
          <Field label={t('comparison.level')}>
            <Select value={level} onChange={event => setLevel(event.target.value)}>
              <option value="institution">{t('comparison.levelInstitution')}</option>
              <option value="sections">{t('comparison.levelSections')}</option>
              <option value="group">{t('comparison.levelGroup')}</option>
            </Select>
          </Field>
          <Field label={t('common.section')}>
            <Select value={sectionId} onChange={event => { setSectionId(event.target.value); setGroupIds([]) }}>
              <option value="">{t('common.allSections')}</option>
              {sections.map(section => (
                <option key={section.id} value={section.id}>{sectionName(section, lang)}</option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="form-grid">
          <Field label={`${t('comparison.periodA')} — ${t('common.from')}`}>
            <Input type="date" value={aFrom} onChange={event => setAFrom(event.target.value)} />
          </Field>
          <Field label={`${t('comparison.periodA')} — ${t('common.to')}`}>
            <Input type="date" value={aTo} onChange={event => setATo(event.target.value)} />
          </Field>
          <Field label={`${t('comparison.periodB')} — ${t('common.from')}`}>
            <Input type="date" value={bFrom} onChange={event => setBFrom(event.target.value)} />
          </Field>
          <Field label={`${t('comparison.periodB')} — ${t('common.to')}`}>
            <Input type="date" value={bTo} onChange={event => setBTo(event.target.value)} />
          </Field>
        </div>

        <Field label={t('comparison.tests')} hint={t('comparison.testsHint')}>
          <div className="check-grid">
            {TEST_KEYS.map(key => (
              <label key={key} className="check-row">
                <input type="checkbox" checked={testKeys.includes(key)} onChange={() => toggleTest(key)} />
                <span>{testLabel(key, lang)}</span>
              </label>
            ))}
          </div>
        </Field>

        {overlap ? <InlineNote tone="warning"><AlertTriangle size={16} /> {t('comparison.overlap')}</InlineNote> : null}
        {testKeys.length === 0 ? <InlineNote tone="warning">{t('comparison.noTests')}</InlineNote> : null}
      </Card>

      {level === 'group' ? (
        <Card
          title={t('comparison.selectGroup')}
          subtitle={t('comparison.selectGroupHint', { count: groupIds.length })}
          actions={(
            <div className="row-actions">
              <Button size="sm" variant="ghost" onClick={() => setGroupIds(groupCandidates.map(student => student.id))}>
                {t('comparison.selectAll')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setGroupIds([])}>
                {t('comparison.clear')}
              </Button>
            </div>
          )}
        >
          <div className="search-box">
            <Users size={16} />
            <input
              className="input"
              placeholder={t('comparison.groupSearch')}
              value={groupSearch}
              onChange={event => setGroupSearch(event.target.value)}
            />
          </div>
          {groupCandidates.length === 0 ? <Empty text={t('analysis.noStudents')} icon={Users} /> : (
            <div className="check-grid scroll-box">
              {groupCandidates.map(student => (
                <label key={student.id} className="check-row">
                  <input
                    type="checkbox"
                    checked={groupIds.includes(student.id)}
                    onChange={() => toggleStudent(student.id)}
                  />
                  <span>{studentName(student, lang)} — <code>{student.code}</code></span>
                </label>
              ))}
            </div>
          )}
        </Card>
      ) : null}

      {!comparison.ok ? (
        <InlineNote tone="warning">
          <AlertTriangle size={16} />{' '}
          {comparison.error === 'empty_group'
            ? t('comparison.emptyGroup')
            : comparison.error === 'invalid_period'
              ? t('comparison.invalidPeriod')
              : t('comparison.error')}
        </InlineNote>
      ) : (
        <>
          <Card title={t('comparison.overview')} subtitle={t('comparison.overviewHint')}>
            <div className="inline-summary">
              <span>{t('comparison.studentsCount')}: <strong>{comparison.studentsCount}</strong></span>
              <span>{t('comparison.pairedStudents')}: <strong>{comparison.pairedStudents}</strong></span>
              <span>{t('comparison.periodA')}: <strong>{comparison.periodA.from} → {comparison.periodA.to}</strong></span>
              <span>{t('comparison.periodB')}: <strong>{comparison.periodB.from} → {comparison.periodB.to}</strong></span>
            </div>
            <p className="muted small">{t('comparison.pairedNote')}</p>
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{t('comparison.entity')}</th>
                    <th>{t('comparison.studentsCount')}</th>
                    <th>{t('comparison.generalAverageA')}</th>
                    <th>{t('comparison.generalAverageB')}</th>
                    <th>{t('comparison.delta')}</th>
                    <th>{t('comparison.completeness')}</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.entities.map(entry => {
                    const delta = entry.overall.generalAverageA !== null && entry.overall.generalAverageB !== null
                      ? entry.overall.generalAverageB - entry.overall.generalAverageA
                      : null
                    return (
                      <tr key={entry.entity.id}>
                        <td>{entityLabel(entry)}</td>
                        <td>{entry.studentsCount}</td>
                        <td>{formatScore(entry.overall.generalAverageA)}</td>
                        <td>{formatScore(entry.overall.generalAverageB)}</td>
                        <td><Badge tone={deltaTone(delta)}>{deltaText(delta)}</Badge></td>
                        <td>
                          <Badge tone={entry.overall.completeA ? 'success' : 'warning'}>
                            {t('comparison.periodA')}: {entry.overall.completeA ? t('comparison.complete') : t('comparison.incomplete')}
                          </Badge>{' '}
                          <Badge tone={entry.overall.completeB ? 'success' : 'warning'}>
                            {t('comparison.periodB')}: {entry.overall.completeB ? t('comparison.complete') : t('comparison.incomplete')}
                          </Badge>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="muted small">{t('comparison.generalAverageNote')}</p>
          </Card>

          {comparison.entities.map(entry => (
            <Card
              key={entry.entity.id}
              title={`${t('comparison.testAverages')} — ${entityLabel(entry)}`}
              subtitle={t('comparison.entityStudents', { count: entry.studentsCount })}
            >
              <GroupedBarChart
                title={t('comparison.chartTitle', { entity: entityLabel(entry) })}
                groups={entry.tests.map(test => ({
                  label: testLabel(test.testKey, lang),
                  values: [
                    { label: t('comparison.periodA'), value: test.meanScoreA, color: PERIOD_A_COLOR },
                    { label: t('comparison.periodB'), value: test.meanScoreB, color: PERIOD_B_COLOR }
                  ]
                }))}
                yLabel={t('comparison.axis.score')}
                xLabel={t('comparison.axis.test')}
                source={t('comparison.source')}
                unit="/20"
                emptyLabel={t('common.noData')}
              />

              <div className="table-wrap">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>{t('nav.tests')}</th>
                      <th>{t('comparison.countA')}</th>
                      <th>{t('comparison.countB')}</th>
                      <th>{t('comparison.paired')}</th>
                      <th>{t('comparison.meanA')}</th>
                      <th>{t('comparison.meanB')}</th>
                      <th>{t('comparison.delta')}</th>
                      <th>{t('comparison.missingA')}</th>
                      <th>{t('comparison.missingB')}</th>
                      <th>{t('comparison.rawA')}</th>
                      <th>{t('comparison.rawB')}</th>
                      <th>{t('comparison.deltaRaw')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entry.tests.map(test => (
                      <tr key={test.testKey}>
                        <td>{testLabel(test.testKey, lang)}</td>
                        <td>{test.countA}</td>
                        <td>{test.countB}</td>
                        <td><strong>{test.pairedCount}</strong></td>
                        <td>{formatScore(test.meanScoreA)}</td>
                        <td>{formatScore(test.meanScoreB)}</td>
                        <td><Badge tone={deltaTone(test.deltaScore)}>{deltaText(test.deltaScore)}</Badge></td>
                        <td>{test.missingA}</td>
                        <td>{test.missingB}</td>
                        <td>{test.rawComparable ? `${formatScore(test.meanRawA)} ${test.unitA || ''}` : <span className="muted">{t('comparison.rawNotCompared')}</span>}</td>
                        <td>{test.rawComparable ? `${formatScore(test.meanRawB)} ${test.unitB || ''}` : <span className="muted">{t('comparison.rawNotCompared')}</span>}</td>
                        <td>{test.rawComparable ? deltaText(test.deltaRaw) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted small">{t('comparison.rawNote')}</p>
            </Card>
          ))}
        </>
      )}

      <Card title={t('comparison.methodTitle')} subtitle={t('comparison.methodSubtitle')}>
        <ul className="method-list">
          <li>{t('comparison.method1')}</li>
          <li>{t('comparison.method2')}</li>
          <li>{t('comparison.method3')}</li>
          <li>{t('comparison.method4')}</li>
        </ul>
      </Card>
    </>
  )

  return embedded ? content : <div className="page">{content}</div>
}
