import React from 'react'

const PALETTE = ['#1f7a5c', '#c2703d', '#3b6ea5', '#8b5cb8', '#a8425a']

function niceMax(values) {
  const max = Math.max(...values.filter(v => Number.isFinite(v)), 0)
  if (max <= 0) return 1
  const padded = max * 1.15
  const pow = 10 ** Math.floor(Math.log10(padded))
  return Math.ceil(padded / pow) * pow
}

function tickDecimals(max, values) {
  if (values.some(value => Number.isFinite(value) && Math.abs(value - Math.round(value)) > 1e-9)) return 2
  return max <= 5 ? 2 : 0
}

function formatTick(value, decimals) {
  return Number(value).toFixed(decimals).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1')
}

function formatValue(value, decimals, unit) {
  if (value === null || value === undefined || value === '') return '—'
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return `${formatTick(number, decimals)}${unit || ''}`
}

function ChartFrame({ title, source, children }) {
  return (
    <div className="chart-frame">
      {title ? <h3 className="chart-title">{title}</h3> : null}
      {children}
      {source ? <p className="chart-caption">{source}</p> : null}
    </div>
  )
}

export function BarChart({
  data = [], height = 250, color = '#1f7a5c', unit = '', emptyLabel = '—',
  title = '', xLabel = '', yLabel = '', source = '', decimals = null, directionLabel = ''
}) {
  const rows = data.filter(Boolean)
  const numeric = rows.map(row => {
    if (row.value === null || row.value === undefined || row.value === '') return null
    const value = Number(row.value)
    return Number.isFinite(value) ? value : null
  })
  const hasValue = numeric.some(value => value !== null)
  if (rows.length === 0 || !hasValue) {
    return <ChartFrame title={title} source={source}><div className="chart-empty">{emptyLabel}</div></ChartFrame>
  }
  const width = 660
  const padTop = 22
  const padBottom = xLabel ? 58 : 44
  const padLeft = yLabel ? 46 : 24
  const padSide = 18
  const plotHeight = height - padTop - padBottom
  const max = niceMax(rows.map(r => Number(r.value)))
  const digits = decimals === null ? tickDecimals(max, numeric.filter(value => value !== null)) : decimals
  const slot = (width - padLeft - padSide) / rows.length
  const barWidth = Math.min(52, slot * 0.6)

  return (
    <ChartFrame title={title} source={source}>
      <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" preserveAspectRatio="xMidYMid meet" aria-label={title || yLabel || 'chart'}>
        {yLabel ? (
          <text x={12} y={padTop + plotHeight / 2} textAnchor="middle" transform={`rotate(-90 12 ${padTop + plotHeight / 2})`} className="axis-text">
            {yLabel}
          </text>
        ) : null}
        {[0, 0.25, 0.5, 0.75, 1].map(ratio => {
          const y = padTop + plotHeight * (1 - ratio)
          return (
            <g key={ratio}>
              <line x1={padLeft} x2={width - padSide} y1={y} y2={y} className="grid-line" />
              <text x={padLeft - 6} y={y + 3} textAnchor="end" className="axis-text">{formatTick(max * ratio, digits)}</text>
            </g>
          )
        })}
        {rows.map((row, index) => {
          const value = Number(row.value)
          const valid = Number.isFinite(value) && value >= 0
          const h = valid ? Math.max(2, (value / max) * plotHeight) : 0
          const x = padLeft + slot * index + (slot - barWidth) / 2
          const y = padTop + plotHeight - h
          return (
            <g key={`${row.label}-${index}`}>
              {valid ? <rect x={x} y={y} width={barWidth} height={h} rx="4" fill={row.color || color} /> : null}
              <text x={x + barWidth / 2} y={valid ? y - 6 : padTop + plotHeight - 6} textAnchor="middle" className="value-text">
                {valid ? formatValue(value, digits, unit) : '—'}
              </text>
              <text x={x + barWidth / 2} y={height - (xLabel ? 26 : 14)} textAnchor="middle" className="axis-text">
                {row.label}
              </text>
            </g>
          )
        })}
        {xLabel ? <text x={padLeft + (width - padLeft - padSide) / 2} y={height - 8} textAnchor="middle" className="axis-text">{xLabel}</text> : null}
      </svg>
      {directionLabel ? <p className="chart-caption">{directionLabel}</p> : null}
    </ChartFrame>
  )
}

export function LineChart({
  series = [], height = 270, emptyLabel = '—', title = '', xLabel = '', yLabel = '',
  source = '', decimals = null, directionLabel = ''
}) {
  const usable = series.filter(s => s && Array.isArray(s.points) && s.points.length > 0)
  if (usable.length === 0) {
    return <ChartFrame title={title} source={source}><div className="chart-empty">{emptyLabel}</div></ChartFrame>
  }
  const width = 680
  const padTop = 20
  const padBottom = xLabel ? 58 : 44
  const padLeft = yLabel ? 52 : 36
  const padRight = 16
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom

  const allDates = Array.from(new Set(usable.flatMap(s => s.points.map(p => p.date)))).sort()
  const allValues = usable.flatMap(s => s.points.map(p => Number(p.value))).filter(Number.isFinite)
  const max = niceMax(allValues)
  const min = 0
  const digits = decimals === null ? tickDecimals(max, allValues) : decimals

  const xFor = date => {
    if (allDates.length === 1) return padLeft + plotW / 2
    const index = allDates.indexOf(date)
    return padLeft + (index / (allDates.length - 1)) * plotW
  }
  const yFor = value => padTop + plotH - ((Number(value) - min) / (max - min || 1)) * plotH

  return (
    <ChartFrame title={title} source={source}>
      <div className="line-chart-wrap">
        <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" preserveAspectRatio="xMidYMid meet" aria-label={title || yLabel || 'chart'}>
          {yLabel ? (
            <text x={12} y={padTop + plotH / 2} textAnchor="middle" transform={`rotate(-90 12 ${padTop + plotH / 2})`} className="axis-text">
              {yLabel}
            </text>
          ) : null}
          {[0, 0.25, 0.5, 0.75, 1].map(ratio => {
            const y = padTop + plotH * (1 - ratio)
            return (
              <g key={ratio}>
                <line x1={padLeft} x2={width - padRight} y1={y} y2={y} className="grid-line" />
                <text x={padLeft - 6} y={y + 3} textAnchor="end" className="axis-text">{formatTick(max * ratio, digits)}</text>
              </g>
            )
          })}
          {usable.map((s, si) => {
            const points = [...s.points]
              .filter(point => point && point.date)
              .sort((a, b) => String(a.date).localeCompare(String(b.date)))
            const color = s.color || PALETTE[si % PALETTE.length]
            const segments = []
            let current = []
            for (const point of points) {
              const numeric = point.value === null || point.value === undefined || point.value === ''
                ? null
                : Number(point.value)
              if (!Number.isFinite(numeric)) {
                if (current.length > 1) segments.push(current)
                current = []
                continue
              }
              current.push({ ...point, numeric })
            }
            if (current.length > 1) segments.push(current)
            const singlePoints = current.length === 1 ? current : []
            return (
              <g key={s.name || si}>
                {segments.map((segment, index) => (
                  <polyline
                    key={index}
                    points={segment.map(p => `${xFor(p.date)},${yFor(p.numeric)}`).join(' ')}
                    fill="none"
                    stroke={color}
                    strokeWidth="2.4"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ))}
                {points.map((p, pi) => {
                  const numeric = p.value === null || p.value === undefined || p.value === ''
                    ? null
                    : Number(p.value)
                  if (!Number.isFinite(numeric)) {
                    return <circle key={pi} cx={xFor(p.date)} cy={padTop + plotH - 4} r="2" fill="#c9d3cc" />
                  }
                  return <circle key={pi} cx={xFor(p.date)} cy={yFor(numeric)} r="3.2" fill={color} />
                })}
                {singlePoints.map((p, pi) => (
                  <circle key={`single-${pi}`} cx={xFor(p.date)} cy={yFor(p.numeric)} r="3.2" fill={color} />
                ))}
              </g>
            )
          })}
          <text x={padLeft} y={height - (xLabel ? 26 : 12)} textAnchor="start" className="axis-text">{allDates[0]}</text>
          {allDates.length > 1 ? (
            <text x={width - padRight} y={height - (xLabel ? 26 : 12)} textAnchor="end" className="axis-text">
              {allDates[allDates.length - 1]}
            </text>
          ) : null}
          {xLabel ? <text x={padLeft + plotW / 2} y={height - 8} textAnchor="middle" className="axis-text">{xLabel}</text> : null}
        </svg>
        <div className="legend">
          {usable.map((s, si) => (
            <span key={s.name || si} className="legend-item">
              <i style={{ background: s.color || PALETTE[si % PALETTE.length] }} />
              {s.name}
            </span>
          ))}
        </div>
      </div>
      {directionLabel ? <p className="chart-caption">{directionLabel}</p> : null}
    </ChartFrame>
  )
}

/**
 * Grouped bars for period comparisons. Each group is one entity and each bar
 * is one series (for example period A and period B). A missing value is shown
 * as "—" and never drawn as a zero-height real value.
 */
export function GroupedBarChart({
  groups = [], height = 280, title = '', yLabel = '', xLabel = '', source = '',
  unit = '', emptyLabel = '—', decimals = null
}) {
  const usableGroups = (groups || []).filter(group => group && Array.isArray(group.values) && group.values.length > 0)
  const numeric = usableGroups.flatMap(group => group.values.map(item => {
    if (item.value === null || item.value === undefined || item.value === '') return null
    const value = Number(item.value)
    return Number.isFinite(value) ? value : null
  }))
  if (usableGroups.length === 0 || !numeric.some(value => value !== null)) {
    return <ChartFrame title={title} source={source}><div className="chart-empty">{emptyLabel}</div></ChartFrame>
  }
  const width = 700
  const padTop = 24
  const padBottom = xLabel ? 62 : 48
  const padLeft = yLabel ? 52 : 30
  const padRight = 18
  const plotH = height - padTop - padBottom
  const plotW = width - padLeft - padRight
  const max = niceMax(numeric.filter(value => value !== null))
  const digits = decimals === null ? tickDecimals(max, numeric.filter(value => value !== null)) : decimals
  const seriesCount = Math.max(...usableGroups.map(group => group.values.length))
  const slot = plotW / usableGroups.length
  const barWidth = Math.min(36, (slot * 0.7) / seriesCount)
  const legend = usableGroups[0].values.map(item => ({ label: item.label, color: item.color }))

  return (
    <ChartFrame title={title} source={source}>
      <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" preserveAspectRatio="xMidYMid meet" aria-label={title || yLabel || 'chart'}>
        {yLabel ? (
          <text x={12} y={padTop + plotH / 2} textAnchor="middle" transform={`rotate(-90 12 ${padTop + plotH / 2})`} className="axis-text">
            {yLabel}
          </text>
        ) : null}
        {[0, 0.25, 0.5, 0.75, 1].map(ratio => {
          const y = padTop + plotH * (1 - ratio)
          return (
            <g key={ratio}>
              <line x1={padLeft} x2={width - padRight} y1={y} y2={y} className="grid-line" />
              <text x={padLeft - 6} y={y + 3} textAnchor="end" className="axis-text">{formatTick(max * ratio, digits)}</text>
            </g>
          )
        })}
        {usableGroups.map((group, groupIndex) => {
          const totalWidth = barWidth * group.values.length + 4 * (group.values.length - 1)
          const startX = padLeft + slot * groupIndex + (slot - totalWidth) / 2
          return (
            <g key={`${group.label}-${groupIndex}`}>
              {group.values.map((item, itemIndex) => {
                const value = item.value === null || item.value === undefined || item.value === ''
                  ? null
                  : Number(item.value)
                const valid = Number.isFinite(value) && value >= 0
                const h = valid ? Math.max(2, (value / max) * plotH) : 0
                const x = startX + itemIndex * (barWidth + 4)
                const y = padTop + plotH - h
                return (
                  <g key={`${item.label}-${itemIndex}`}>
                    {valid ? <rect x={x} y={y} width={barWidth} height={h} rx="3" fill={item.color || PALETTE[itemIndex % PALETTE.length]} /> : null}
                    <text x={x + barWidth / 2} y={valid ? y - 5 : padTop + plotH - 5} textAnchor="middle" className="value-text">
                      {valid ? formatValue(value, digits, unit) : '—'}
                    </text>
                  </g>
                )
              })}
              <text x={padLeft + slot * groupIndex + slot / 2} y={height - (xLabel ? 28 : 16)} textAnchor="middle" className="axis-text">
                {group.label}
              </text>
            </g>
          )
        })}
        {xLabel ? <text x={padLeft + plotW / 2} y={height - 8} textAnchor="middle" className="axis-text">{xLabel}</text> : null}
      </svg>
      <div className="legend">
        {legend.map((item, index) => (
          <span key={item.label || index} className="legend-item">
            <i style={{ background: item.color || PALETTE[index % PALETTE.length] }} />
            {item.label}
          </span>
        ))}
      </div>
    </ChartFrame>
  )
}

export function Donut({ segments = [], size = 150, emptyLabel = '—', totalLabel = '' }) {
  const total = segments.reduce((sum, s) => sum + (Number(s.value) || 0), 0)
  if (total <= 0) return <div className="chart-empty">{emptyLabel}</div>
  const radius = 52
  const circumference = 2 * Math.PI * radius
  let offset = 0
  return (
    <div className="donut-wrap">
      <svg width={size} height={size} viewBox="0 0 140 140" role="img">
        <circle cx="70" cy="70" r={radius} fill="none" stroke="#e8ede9" strokeWidth="18" />
        {segments.map((segment, index) => {
          const value = Number(segment.value) || 0
          const length = (value / total) * circumference
          const dash = `${length} ${circumference - length}`
          const el = (
            <circle
              key={segment.label || index}
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              stroke={segment.color || PALETTE[index % PALETTE.length]}
              strokeWidth="18"
              strokeDasharray={dash}
              strokeDashoffset={-offset}
              transform="rotate(-90 70 70)"
            />
          )
          offset += length
          return el
        })}
        <text x="70" y="66" textAnchor="middle" className="donut-total">{total}</text>
        {totalLabel ? <text x="70" y="84" textAnchor="middle" className="donut-sub">{totalLabel}</text> : null}
      </svg>
      <div className="legend column">
        {segments.map((segment, index) => (
          <span key={segment.label || index} className="legend-item">
            <i style={{ background: segment.color || PALETTE[index % PALETTE.length] }} />
            {segment.label}: {segment.value}
          </span>
        ))}
      </div>
    </div>
  )
}

export { PALETTE }
