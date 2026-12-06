import React, { useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  EXPORT_FORMATS
} from '../lib/export/constants.js'

const FORMAT_ICONS = {
  csv: FileSpreadsheet,
  xlsx: FileSpreadsheet,
  pdf: FileText,
  docx: FileText
}

/**
 * Unified export control used by every export-capable page.
 *
 * Props:
 * - formats: subset of ['xlsx','csv','pdf','docx'] actually supported.
 * - onExport(format): async callback that builds/downloads the file.
 * - disabled / disabledReason: permission or empty-data state.
 * - label / variant / size: visual integration with the current layout.
 */
export default function ExportMenu({
  formats = ['xlsx', 'csv', 'pdf', 'docx'],
  onExport,
  disabled = false,
  disabledReason = '',
  label,
  variant = 'secondary',
  size = 'sm',
  className = ''
}) {
  const { t, toast } = useApp()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const rootRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const close = event => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false)
    }
    const escape = event => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const supported = formats.filter(format => EXPORT_FORMATS[format])
  if (supported.length === 0) return null

  const run = async format => {
    if (busy || disabled || typeof onExport !== 'function') return
    setBusy(format)
    try {
      await onExport(format)
      toast(t('reports.exported'))
      setOpen(false)
    } catch (error) {
      console.error(error)
      const message = error?.message === 'forbidden'
        ? t('errors.forbidden')
        : error?.message === 'empty'
          ? t('common.noData')
          : t('reports.exportError')
      toast(message, 'error')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className={`export-menu ${className}`.trim()} ref={rootRef}>
      <button
        type="button"
        className={`btn btn-${variant} btn-${size} export-menu-trigger`}
        onClick={() => setOpen(value => !value)}
        disabled={disabled || Boolean(busy)}
        title={disabled ? disabledReason || t('common.noData') : t('common.export')}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {busy ? <Loader2 size={size === 'sm' ? 15 : 17} className="spin" /> : <Download size={size === 'sm' ? 15 : 17} />}
        <span>{busy ? t('export.generating') : (label || t('common.export'))}</span>
        <ChevronDown size={14} className={open ? 'export-chevron open' : 'export-chevron'} />
      </button>
      {open && !busy ? (
        <div className="export-menu-list" role="menu">
          {supported.map(format => {
            const meta = EXPORT_FORMATS[format]
            const Icon = FORMAT_ICONS[format] || FileText
            return (
              <button
                key={format}
                type="button"
                role="menuitem"
                className="export-menu-item"
                onClick={() => run(format)}
              >
                <Icon size={16} />
                <span>{meta.label}</span>
                <small>{t(`export.hint.${format}`)}</small>
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
