import React, { useMemo } from 'react'
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Building2,
  CalendarCheck,
  ClipboardCheck,
  ClipboardList,
  Dumbbell,
  FileText,
  HeartPulse,
  MessageSquare,
  Ruler,
  TrendingUp,
  UserCheck,
  UserX,
  Users
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  formatScore,
  groupPerformance,
  todayISO
} from '../lib/calc.js'
import {
  institutionName,
  listStudents,
  sectionName,
  studentName,
  studentSummary
} from '../lib/db.js'
import {
  classificationLabel,
  testLabel
} from '../lib/reports.js'
import {
  BarChart,
  Donut,
  PALETTE
} from '../components/charts.jsx'
import {
  Badge,
  Button,
  Card,
  Empty,
  PageHeader,
  Stat
} from '../components/ui.jsx'

export default function DashboardPage() {
  const { db, user, institutionId, institution, lang, t, navigate, canDo, selectedYearId } = useApp()
  const scoped = Boolean(institutionId)
  const canSeeSettings = user.role === 'platform_owner' || (scoped && user.role !== 'coach')

  const data = useMemo(() => {
    const students = listStudents(db, institutionId)
    const sections = (db.sections || []).filter(s => s.institutionId === institutionId)
    const today = todayISO()
    const attendanceToday = (db.attendance || []).filter(a => a.institutionId === institutionId && a.date === today)
    const results = (db.results || []).filter(r => r.institutionId === institutionId)
    const sessions = (db.sessions || []).filter(s => s.institutionId === institutionId && s.date === today)
    const hooper = (db.hooper || []).filter(h => h.institutionId === institutionId)
    const programs = (db.programs || []).filter(p => p.institutionId === institutionId)

    const cards = students.map(student => ({ student, summary: studentSummary(db, student, { trainingYearId: selectedYearId }) }))
    const group = groupPerformance(cards.map(c => c.summary.performance))

    const sectionStats = sections.map(section => {
      const inSection = cards.filter(c => c.student.sectionId === section.id)
      const perf = groupPerformance(inSection.map(c => c.summary.performance))
      return { section, ...perf, students: inSection.length }
    })

    const latestHooper = new Map()
    for (const record of [...hooper].sort((a, b) => String(a.date).localeCompare(String(b.date)))) {
      latestHooper.set(record.studentId, record)
    }
    const hooperAlerts = Array.from(latestHooper.values())
      .filter(h => h.classification === 'poor' || h.classification === 'very_poor')
      .map(h => ({ record: h, student: students.find(s => s.id === h.studentId) }))
      .filter(item => item.student)

    const rehabAlerts = cards
      .filter(c => c.summary.rehab.markerSessionsLeft > 0)
      .map(c => ({ student: c.student, rehab: c.summary.rehab }))

    const recent = [...results]
      .sort((a, b) => String(b.recordedAt).localeCompare(String(a.recordedAt)))
      .slice(0, 6)
      .map(r => ({ result: r, student: students.find(s => s.id === r.studentId) }))
      .filter(item => item.student)

    const present = attendanceToday.filter(a => a.status === 'present' || a.status === 'late').length
    const absent = attendanceToday.filter(a => a.status === 'absent').length

    return {
      students, sections, cards, group, sectionStats, hooperAlerts, rehabAlerts,
      recent, present, absent, sessions, programs, today,
      male: students.filter(s => s.gender === 'male').length,
      female: students.filter(s => s.gender === 'female').length
    }
  }, [db, institutionId, selectedYearId])

  return (
    <div className="page">
      <PageHeader
        title={t('dashboard.title')}
        subtitle={`${institutionName(institution, lang)} — ${t('dashboard.subtitle')}`}
        actions={<Badge tone="info">{t(`role.${user.role}`)}</Badge>}
      />

      <div className="stats-grid">
        <Stat icon={Users} label={t('dashboard.totalStudents')} value={data.students.length} hint={`${data.sections.length} ${t('dashboard.sections')}`} />
        <Stat icon={UserCheck} label={t('dashboard.presentToday')} value={data.present} tone="success" />
        <Stat icon={UserX} label={t('dashboard.absentToday')} value={data.absent} tone="danger" />
        <Stat icon={Dumbbell} label={t('dashboard.avgStrength')} value={formatScore(data.group.strengthAverage)} />
        <Stat icon={TrendingUp} label={t('dashboard.avgGeneral')} value={formatScore(data.group.generalAverage)} tone="accent" />
      </div>

      <div className="grid-2">
        <Card title={t('dashboard.performanceBySection')} subtitle={t('dashboard.avgGeneral')}>
          <BarChart
            data={data.sectionStats.map((s, i) => ({
              label: sectionName(s.section, lang),
              value: s.generalAverage,
              color: PALETTE[i % PALETTE.length]
            }))}
            emptyLabel={t('common.noData')}
          />
        </Card>
        <Card title={t('dashboard.studentsByGender')}>
          <Donut
            segments={[
              { label: t('common.male'), value: data.male, color: '#1f7a5c' },
              { label: t('common.female'), value: data.female, color: '#c2703d' }
            ]}
            emptyLabel={t('common.noData')}
            totalLabel={t('common.total')}
          />
        </Card>
      </div>

      <div className="grid-2">
        <Card title={t('dashboard.recentResults')} actions={<Button size="sm" variant="ghost" icon={FileText} onClick={() => navigate('results')}>{t('common.view')}</Button>}>
          {data.recent.length === 0 ? <Empty text={t('dashboard.noResults')} /> : (
            <ul className="list">
              {data.recent.map(({ result, student }) => (
                <li key={result.id} className="list-row">
                  <div>
                    <strong>{studentName(student, lang)}</strong>
                    <small>{testLabel(result.testKey, lang)} · {result.date}</small>
                  </div>
                  <div className="list-meta">
                    <Badge tone={result.score === null ? 'warning' : 'success'}>
                      {result.score === null ? t('tests.unscored') : formatScore(result.score)}
                    </Badge>
                    <small>v{result.barmeVersion || '—'}</small>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={t('dashboard.todaySessions')} actions={<Button size="sm" variant="ghost" icon={CalendarCheck} onClick={() => navigate('sessions')}>{t('common.view')}</Button>}>
          {data.sessions.length === 0 ? <Empty text={t('dashboard.noSessions')} /> : (
            <ul className="list">
              {data.sessions.map(session => (
                <li key={session.id} className="list-row">
                  <div>
                    <strong>{sectionName((db.sections || []).find(s => s.id === session.sectionId), lang)}</strong>
                    <small>{session.coachName} · {session.start}–{session.end}</small>
                  </div>
                  <Badge tone="info">{session.durationMin} {t('common.minutes')}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid-2">
        <Card
          title={t('dashboard.rehabAlerts')}
          actions={scoped ? (
            <Button size="sm" variant="ghost" icon={ClipboardCheck} onClick={() => navigate('attendance')}>{t('common.view')}</Button>
          ) : null}
        >
          {data.rehabAlerts.length === 0 ? <Empty text={t('common.none')} icon={Activity} /> : (
            <ul className="list">
              {data.rehabAlerts.map(({ student, rehab }) => (
                <li key={student.id} className="list-row alert-row">
                  <div>
                    <strong>{studentName(student, lang)}</strong>
                    <small>{t('attendance.rehabBody')}</small>
                  </div>
                  <Badge tone="danger">{rehab.markerSessionsLeft}/2</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={t('dashboard.hooperAlerts')} actions={<Button size="sm" variant="ghost" icon={HeartPulse} onClick={() => navigate('hooper')}>{t('common.view')}</Button>}>
          {data.hooperAlerts.length === 0 ? <Empty text={t('common.none')} icon={HeartPulse} /> : (
            <ul className="list">
              {data.hooperAlerts.map(({ record, student }) => (
                <li key={record.id} className="list-row">
                  <div>
                    <strong>{studentName(student, lang)}</strong>
                    <small>{record.date} · {t('hooper.total')} {record.total}</small>
                  </div>
                  <Badge tone={record.classification === 'very_poor' ? 'danger' : 'warning'}>
                    {classificationLabel(record.classification, lang)}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title={t('dashboard.quickActions')}>
        <div className="quick-actions">
          {canSeeSettings ? (
            <Button variant="soft" icon={Building2} onClick={() => navigate('settings')}>{t('dashboard.classes')}</Button>
          ) : null}
          {scoped ? (
            <Button variant="soft" icon={Users} onClick={() => navigate('students')}>{t('nav.students')}</Button>
          ) : null}
          {scoped ? (
            <Button variant="soft" icon={ClipboardList} onClick={() => navigate('attendance')}>{t('nav.attendance')}</Button>
          ) : null}
          {scoped ? (
            <Button variant="soft" icon={Dumbbell} onClick={() => navigate('tests')}>{t('nav.tests')}</Button>
          ) : null}
          {scoped ? (
            <Button variant="soft" icon={TrendingUp} onClick={() => navigate('results')}>{t('nav.results')}</Button>
          ) : null}
          {scoped ? (
            <Button variant="soft" icon={Ruler} onClick={() => navigate('measurements')}>{t('nav.measurements')}</Button>
          ) : null}
          {scoped ? (
            <Button variant="soft" icon={BookOpen} onClick={() => navigate('programs')}>{t('nav.programs')}</Button>
          ) : null}
          {scoped ? (
            <Button variant="soft" icon={MessageSquare} onClick={() => navigate('conversations')}>{t('nav.conversations')}</Button>
          ) : null}
          {scoped ? (
            <Button variant="soft" icon={HeartPulse} onClick={() => navigate('hooper')}>{t('nav.hooper')}</Button>
          ) : null}
          {scoped && canDo('years.view') ? (
            <Button variant="soft" icon={CalendarCheck} onClick={() => navigate('years')}>{t('nav.years')}</Button>
          ) : null}
          {canDo('reports.view') && (scoped || user.role === 'platform_owner') ? (
            <Button variant="soft" icon={FileText} onClick={() => navigate('reports')}>{t('nav.reports')}</Button>
          ) : null}
          {canSeeSettings ? (
            <Button variant="soft" icon={Building2} onClick={() => navigate('settings')}>{t('nav.settings')}</Button>
          ) : null}
        </div>
        {data.programs.length > 0 ? (
          <p className="muted small">{t('dashboard.activePrograms')}: {data.programs.length}</p>
        ) : null}
      </Card>
    </div>
  )
}
