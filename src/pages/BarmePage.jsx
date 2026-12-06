import React, { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  CheckCircle2,
  Download,
  Eraser,
  FilePlus2,
  Import,
  Lock,
  Save,
  ShieldCheck
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  ALL_TEST_KEYS,
  blankSur20Levels,
  formatScore,
  marksForScale,
  sur20Direction,
  sur20Unit,
  validateSur20Barme
} from '../lib/calc.js'
import {
  activateSur20Barme,
  archiveSur20Barme,
  listSur20Barmes,
  parseSur20Text,
  removeAmbiguousBarmeValues,
  saveSur20Barme
} from '../lib/db.js'
import {
  sur20TemplateCsv
} from '../lib/reports.js'
import {
  downloadCsv
} from '../lib/office.js'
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
  Select,
  Tabs,
  Textarea
} from '../components/ui.jsx'

function testLabel(lang, key) {
  if (key === 'hold') return lang === 'ar' ? 'العمود القار' : lang === 'fr' ? 'Barre fixe' : 'Static hold'
  if (key === 'forearm') return lang === 'ar' ? 'Pump / Pompes' : lang === 'fr' ? 'Pump / Pompes' : 'Pump / Push-ups'
  if (key === 'abs') return lang === 'ar' ? 'البطن' : lang === 'fr' ? 'Abdominaux' : 'Abs'
  return lang === 'ar' ? 'عدو 20 متر' : lang === 'fr' ? 'Navette 20 m' : '20 m shuttle'
}

function unitLabel(lang, unit) {
  if (unit === 'seconds') return lang === 'ar' ? 'ثانية' : lang === 'fr' ? 'secondes' : 'seconds'
  if (unit === 'paliers') return lang === 'ar' ? 'مراحل' : lang === 'fr' ? 'paliers' : 'levels'
  return lang === 'ar' ? 'تكرار/60ث' : lang === 'fr' ? 'rép./60 s' : 'reps/60s'
}

function directionLabel(lang, direction) {
  if (direction === 'lower') return lang === 'ar' ? 'الأقل أفضل' : lang === 'fr' ? 'le plus bas est meilleur' : 'lower is better'
  return lang === 'ar' ? 'الأعلى أفضل' : lang === 'fr' ? 'le plus haut est meilleur' : 'higher is better'
}

export default function BarmePage() {
  const { db, institutionId, lang, t, mutate, toast, canDo } = useApp()
  const editable = canDo('barme.write')
  const [gender, setGender] = useState('male')
  const [selectedId, setSelectedId] = useState('')
  const [scale, setScale] = useState('integer')
  const [levels, setLevels] = useState(blankSur20Levels)
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importResult, setImportResult] = useState(null)
  const [cleanupBusy, setCleanupBusy] = useState(false)
  const [cleanupResult, setCleanupResult] = useState(null)

  const versions = useMemo(
    () => listSur20Barmes(db, institutionId, gender),
    [db, institutionId, gender]
  )
  const selected = versions.find(barme => barme.id === selectedId) || versions.find(barme => barme.active) || versions[0] || null
  const active = versions.find(barme => barme.active && !barme.archived) || null

  useEffect(() => {
    const nextScale = selected?.scale === 'quarter' ? 'quarter' : 'integer'
    setScale(nextScale)
    setLevels(selected ? JSON.parse(JSON.stringify(selected.levels || blankSur20Levels(nextScale))) : blankSur20Levels(nextScale))
  }, [selected?.id, gender])

  const hasLevelValues = useMemo(
    () => Object.values(levels || {}).some(series =>
      Object.values(series || {}).some(value => value !== null && value !== undefined && value !== '')
    ),
    [levels]
  )

  const changeScale = next => {
    if (next === scale) return
    if (hasLevelValues && !window.confirm(t('barme.scaleChangeConfirm'))) return
    setScale(next)
    setLevels(blankSur20Levels(next))
    setImportResult(null)
  }

  const validation = useMemo(() => validateSur20Barme({ levels, gender, scale }), [levels, gender, scale])
  const previewCells = useMemo(() => {
    const cells = {}
    for (const key of ALL_TEST_KEYS) {
      cells[key] = { unit: sur20Unit(key, gender), direction: sur20Direction(key, gender) }
    }
    return cells
  }, [gender])

  const cleanupLog = useMemo(
    () => (db.ambiguousBarmeCleanupLog || [])
      .filter(entry => entry.institutionId === institutionId)
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, 10),
    [db, institutionId]
  )

  const run = async (mutator, messageKey) => {
    const result = await mutate(mutator)
    if (result.ok) toast(t(messageKey || 'common.saved'))
    else toast(t(result.error === 'incomplete' ? 'barme.incomplete' : 'errors.forbidden'), 'error')
    return result
  }

  const save = async () => {
    const result = await run((draft, actor) => saveSur20Barme(draft, actor, {
      institutionId, gender, scale, levels,
      label: `${t('barme.title')} ${gender === 'male' ? t('common.male') : t('common.female')}`
    }), 'common.saved')
    if (result.ok) setSelectedId(result.barme.id)
  }

  const doImport = () => {
    const parsed = parseSur20Text(importText, gender, scale)
    setImportResult(parsed)
    if (parsed.warnings.length === 0) {
      setLevels(parsed.levels)
      setImportText('')
      toast(t('barme.importReady'))
    }
  }

  const cleanup = async () => {
    if (!editable) return
    if (!window.confirm(t('barme.cleanupConfirm'))) return
    setCleanupBusy(true)
    const result = await mutate((draft, actor) => removeAmbiguousBarmeValues(draft, actor, { institutionId }))
    setCleanupBusy(false)
    if (!result.ok) {
      toast(t(result.error === 'forbidden' ? 'errors.forbidden' : 'errors.generic'), 'error')
      return
    }
    const count = (result.removed || []).length
    setCleanupResult({ count, note: result.note || null, cleanupId: result.cleanupId || null })
    toast(count ? t('barme.cleanupDone', { count }) : t('barme.cleanupNone'), count ? 'success' : 'info')
  }

  const warnings = validation.warnings.length > 0 ? validation.warnings : (importResult?.warnings || [])

  return (
    <div className="page">
      <PageHeader
        title={t('barme.sur20Title')}
        subtitle={t('barme.sur20Subtitle')}
        actions={
          <Button variant="soft" icon={Download} onClick={() => downloadCsv(sur20TemplateCsv(scale), `bareme-sur20-${gender}-${scale}.csv`)}>
            {t('barme.template')}
          </Button>
        }
      />

      {!editable ? (
        <InlineNote tone="warning"><ShieldCheck size={16} /> {t('barme.viewOnly')}</InlineNote>
      ) : null}

      <div className="grid-2">
        <Card title={t('barme.versions')} subtitle={t('barme.versionsSubtitle')}>
          <Tabs
            tabs={[
              { value: 'male', label: t('common.male') },
              { value: 'female', label: t('common.female') }
            ]}
            value={gender}
            onChange={value => { setGender(value); setSelectedId(''); setImportResult(null) }}
          />
          {versions.length === 0 ? <Empty text={t('barme.noVersion')} icon={Lock} /> : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr><th>{t('common.version')}</th><th>{t('common.status')}</th><th>{t('common.date')}</th><th>{t('common.actions')}</th></tr>
                </thead>
                <tbody>
                  {versions.map(barme => (
                    <tr key={barme.id}>
                      <td>
                        <button className="link-btn" onClick={() => setSelectedId(barme.id)}>v{barme.version}</button>
                        <Badge tone={barme.scale === 'quarter' ? 'info' : 'neutral'}>
                          {barme.scale === 'quarter' ? t('barme.scaleQuarter') : t('barme.scaleInteger')}
                        </Badge>
                        {barme.id === selected?.id ? <Badge tone="info">{t('common.view')}</Badge> : null}
                      </td>
                      <td>
                        {barme.active ? <Badge tone="success">{t('common.active')}</Badge> : null}
                        {barme.archived ? <Badge tone="neutral">{t('years.archived')}</Badge> : null}
                        {barme.warnings?.length ? <Badge tone="warning">{barme.warnings.length}</Badge> : null}
                      </td>
                      <td><small>{String(barme.createdAt || '').slice(0, 10)}</small></td>
                      <td>
                        {editable ? (
                          <div className="row-actions">
                            {!barme.active && !barme.archived && barme.warnings?.length === 0 ? (
                              <Button size="sm" variant="ghost" icon={CheckCircle2} onClick={() => run((draft, actor) => activateSur20Barme(draft, actor, barme.id), 'common.saved')}>
                                {t('barme.activate')}
                              </Button>
                            ) : null}
                            {!barme.active && !barme.archived ? (
                              <Button size="sm" variant="ghost" icon={Archive} onClick={() => run((draft, actor) => archiveSur20Barme(draft, actor, barme.id), 'common.saved')}>
                                {t('years.archive')}
                              </Button>
                            ) : null}
                          </div>
                        ) : <span className="muted">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small">
            {active ? t('barme.activeVersion', { version: active.version }) : t('barme.noActiveVersion')}
          </p>
          <p className="muted small">{t('barme.exactBinding')}</p>
        </Card>

        <Card title={t('barme.editorTitle')} subtitle={t('barme.editorSubtitle')}>
          <div className="form-stack">
            <Field label={t('barme.scale')} hint={t('barme.scaleHint')}>
              <Select value={scale} onChange={event => changeScale(event.target.value)} disabled={!editable}>
                <option value="integer">{t('barme.scaleInteger')}</option>
                <option value="quarter">{t('barme.scaleQuarter')}</option>
              </Select>
            </Field>
            {scale === 'quarter' ? <InlineNote tone="info">{t('barme.scaleQuarterNote')}</InlineNote> : null}
            <div className="inline-summary">
              {ALL_TEST_KEYS.map(key => (
                <span key={key}>
                  {testLabel(lang, key)}: {unitLabel(lang, previewCells[key].unit)} · {directionLabel(lang, previewCells[key].direction)}
                </span>
              ))}
            </div>
            {warnings.length > 0 ? (
              <InlineNote tone="warning">
                {t('barme.validationWarning')}: {warnings.slice(0, 8).join(', ')}
                {warnings.length > 8 ? ` … (+${warnings.length - 8})` : ''}
              </InlineNote>
            ) : <InlineNote tone="success">{t('barme.valid')}</InlineNote>}

            {editable ? (
              <div className="row-actions">
                <Button icon={Save} onClick={save}>{t('barme.saveVersion')}</Button>
                <Button variant="soft" icon={Import} onClick={() => { setImportOpen(true); setImportResult(null) }}>{t('barme.import')}</Button>
              </div>
            ) : null}
          </div>
        </Card>
      </div>

      <Card title={t('barme.cleanup')} subtitle={t('barme.cleanupHelp')}>
        {editable ? (
          <div className="row-actions">
            <Button variant="warning" icon={Eraser} onClick={cleanup} disabled={cleanupBusy}>
              {t('barme.cleanup')}
            </Button>
          </div>
        ) : <p className="muted small">{t('barme.viewOnly')}</p>}
        {cleanupResult ? (
          <InlineNote tone={cleanupResult.count ? 'success' : 'info'}>
            {cleanupResult.count
              ? t('barme.cleanupDone', { count: cleanupResult.count })
              : t('barme.cleanupNone')}
          </InlineNote>
        ) : null}
        <p className="muted small">{t('barme.cleanupHistoryPreserved')}</p>
        {cleanupLog.length === 0 ? <Empty text={t('barme.cleanupNoLog')} icon={ShieldCheck} /> : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{t('audit.timestamp')}</th>
                  <th>{t('audit.actor')}</th>
                  <th>{t('common.count')}</th>
                  <th>{t('barme.cleanupRemovedValues')}</th>
                </tr>
              </thead>
              <tbody>
                {cleanupLog.map(entry => (
                  <tr key={entry.id}>
                    <td><small>{entry.at}</small></td>
                    <td>{(db.users || []).find(user => user.id === entry.actorId)?.name || '—'}</td>
                    <td>{(entry.removed || []).length}</td>
                    <td>
                      {(entry.removed || []).map((item, index) => (
                        <div key={`${entry.id}-${index}`}>
                          <small>
                            v{item.version ?? '—'} · {item.gender || '—'} · {item.testKey || '—'}
                            {item.mark !== undefined ? ` ${item.mark}/20` : ''} · {item.value ?? '—'} · {item.reason}
                          </small>
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t('barme.tableTitle')} subtitle={t('barme.tableSubtitle')}>
        <div className="table-wrap">
          <table className="data-table compact sur20-table">
            <thead>
              <tr>
                <th>{t('barme.mark')}</th>
                {ALL_TEST_KEYS.map(key => <th key={key}>{testLabel(lang, key)}</th>)}
              </tr>
            </thead>
            <tbody>
              {marksForScale(scale).map(mark => (
                <tr key={mark}>
                  <td><strong>{formatScore(mark)}/20</strong></td>
                  {ALL_TEST_KEYS.map(key => (
                    <td key={key}>
                      <Input
                        type="number"
                        min="0"
                        step={previewCells[key].unit === 'seconds' ? '0.1' : '1'}
                        disabled={!editable}
                        value={levels[key]?.[mark] ?? ''}
                        onChange={event => {
                          const value = event.target.value
                          setLevels(current => ({
                            ...current,
                            [key]: { ...(current[key] || {}), [mark]: value === '' ? null : value }
                          }))
                        }}
                        aria-label={`${testLabel(lang, key)} ${formatScore(mark)}/20`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">{t('barme.noInventedValues')}</p>
      </Card>

      <Modal
        open={importOpen}
        title={t('barme.importTitle')}
        onClose={() => setImportOpen(false)}
        wide
        footer={
          <>
            <Button variant="ghost" onClick={() => setImportOpen(false)}>{t('common.cancel')}</Button>
            <Button icon={FilePlus2} onClick={doImport}>{t('barme.import')}</Button>
          </>
        }
      >
        <p className="muted small">{t('barme.importHelp')}</p>
        <Textarea rows={12} value={importText} onChange={event => setImportText(event.target.value)} placeholder="0,0,0,0&#10;1,5,5,1&#10;…" />
        {importResult ? (
          <InlineNote tone={importResult.warnings.length ? 'warning' : 'success'}>
            {t('barme.importWarnings')}: {importResult.warnings.slice(0, 8).join(', ') || t('common.none')}
          </InlineNote>
        ) : null}
      </Modal>
    </div>
  )
}
