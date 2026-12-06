import React, { useEffect } from 'react'
import {
  X,
  Inbox,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Info
} from 'lucide-react'

export function Spinner({ label }) {
  return (
    <div className="spinner-wrap">
      <Loader2 className="spin" size={22} />
      {label ? <span>{label}</span> : null}
    </div>
  )
}

export function Button({ children, variant = 'primary', size = 'md', icon: Icon, className = '', ...props }) {
  return (
    <button className={`btn btn-${variant} btn-${size} ${className}`} {...props}>
      {Icon ? <Icon size={size === 'sm' ? 15 : 17} /> : null}
      <span>{children}</span>
    </button>
  )
}

export function Card({ title, subtitle, actions, children, className = '', padded = true }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) ? (
        <header className="card-head">
          <div>
            {title ? <h2>{title}</h2> : null}
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {actions ? <div className="card-actions">{actions}</div> : null}
        </header>
      ) : null}
      <div className={padded ? 'card-body' : ''}>{children}</div>
    </section>
  )
}

export function Stat({ label, value, hint, icon: Icon, tone = 'default' }) {
  return (
    <div className={`stat stat-${tone}`}>
      <div className="stat-icon">{Icon ? <Icon size={20} /> : null}</div>
      <div className="stat-copy">
        <span className="stat-label">{label}</span>
        <strong className="stat-value">{value}</strong>
        {hint ? <span className="stat-hint">{hint}</span> : null}
      </div>
    </div>
  )
}

export function Badge({ children, tone = 'neutral' }) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export function Field({ label, children, hint, required = false, className = '' }) {
  return (
    <label className={`field ${className}`}>
      <span className="field-label">
        {label}
        {required ? <em>*</em> : null}
      </span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  )
}

export function Input(props) {
  return <input className="input" {...props} />
}

export function Select({ children, ...props }) {
  return <select className="input" {...props}>{children}</select>
}

export function Textarea(props) {
  return <textarea className="input textarea" {...props} />
}

export function Modal({ open, title, onClose, children, footer, wide = false }) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = event => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    document.body.classList.add('modal-open')
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.classList.remove('modal-open')
    }
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={event => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="close"><X size={18} /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer className="modal-foot">{footer}</footer> : null}
      </div>
    </div>
  )
}

export function Empty({ text, icon: Icon = Inbox }) {
  return (
    <div className="empty">
      <Icon size={30} />
      <p>{text}</p>
    </div>
  )
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(tab => (
        <button
          key={tab.value}
          role="tab"
          aria-selected={value === tab.value}
          className={`tab ${value === tab.value ? 'active' : ''}`}
          onClick={() => onChange(tab.value)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

export function Avatar({ name = '', size = 38, src = '', alt = '' }) {
  const initials = String(name).trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('')
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.36 }}>
      {src ? <img src={src} alt={alt || name} loading="lazy" /> : (initials || '?')}
    </span>
  )
}

export function ToastHost({ toasts, onDismiss }) {
  const iconFor = tone => (tone === 'error' ? AlertTriangle : tone === 'info' ? Info : CheckCircle2)
  return (
    <div className="toast-host" aria-live="polite">
      {toasts.map(item => {
        const Icon = iconFor(item.tone)
        return (
          <div key={item.id} className={`toast toast-${item.tone}`}>
            <Icon size={18} />
            <span>{item.message}</span>
            <button className="icon-btn" onClick={() => onDismiss(item.id)} aria-label="dismiss"><X size={14} /></button>
          </div>
        )
      })}
    </div>
  )
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  )
}

export function InlineNote({ tone = 'info', children }) {
  return <div className={`inline-note note-${tone}`}>{children}</div>
}
