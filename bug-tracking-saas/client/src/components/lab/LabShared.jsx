import { useEffect, useState } from 'react'
import { io } from 'socket.io-client'
import {
  CheckCircle, XCircle, Clock, AlertTriangle, RefreshCw, Ban, HelpCircle, MinusCircle, ImageOff, X, Sparkles,
} from 'lucide-react'
import { fetchArtifactBlob } from '../../services/labApi'

export const ACTIVE_STATUSES = ['queued', 'preparing', 'running', 'analyzing']

const JOB_STATUS = {
  queued: { cls: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-300', icon: Clock, label: 'Queued' },
  preparing: { cls: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300', icon: Clock, label: 'Preparing' },
  running: { cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300', icon: RefreshCw, label: 'Running', spin: true },
  analyzing: { cls: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300', icon: RefreshCw, label: 'Analyzing', spin: true },
  completed: { cls: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300', icon: CheckCircle, label: 'Completed' },
  failed: { cls: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300', icon: XCircle, label: 'Failed' },
  cancelled: { cls: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300', icon: Ban, label: 'Cancelled' },
  timeout: { cls: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300', icon: AlertTriangle, label: 'Timed out' },
}

export const CHECK_STATUS = {
  passed: { cls: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300', icon: CheckCircle, label: 'Passed' },
  failed: { cls: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300', icon: XCircle, label: 'Failed' },
  warning: { cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300', icon: AlertTriangle, label: 'Warning' },
  blocked: { cls: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300', icon: Ban, label: 'Blocked' },
  needs_review: { cls: 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300', icon: HelpCircle, label: 'Needs review' },
  not_tested: { cls: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300', icon: MinusCircle, label: 'Not tested' },
  skipped: { cls: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300', icon: MinusCircle, label: 'Skipped' },
  tested: { cls: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300', icon: CheckCircle, label: 'Tested' },
  error: { cls: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300', icon: XCircle, label: 'Error' },
  discovered: { cls: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300', icon: Clock, label: 'Discovered' },
  testing: { cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300', icon: RefreshCw, label: 'Testing', spin: true },
}

export const SEVERITY_CLS = {
  critical: 'bg-red-600 text-white',
  high: 'bg-orange-500 text-white',
  medium: 'bg-yellow-400 text-slate-900',
  low: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200',
  info: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
}

export const PHASES = [
  { key: 'scanning', label: 'Scanning website' },
  { key: 'discovering', label: 'Discovering pages' },
  { key: 'generating', label: 'Generating test cases' },
  { key: 'executing', label: 'Executing tests' },
  { key: 'analyzing', label: 'Analyzing results' },
  { key: 'reporting', label: 'Generating report' },
]

export function JobStatusBadge({ status }) {
  const s = JOB_STATUS[status] || JOB_STATUS.queued
  const Icon = s.icon
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${s.cls}`}>
      <Icon className={`h-3.5 w-3.5 ${s.spin ? 'animate-spin' : ''}`} /> {s.label}
    </span>
  )
}

export function CheckStatusBadge({ status }) {
  const s = CHECK_STATUS[status] || { cls: CHECK_STATUS.skipped.cls, icon: MinusCircle, label: status }
  const Icon = s.icon
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${s.cls}`}>
      <Icon className={`h-3 w-3 ${s.spin ? 'animate-spin' : ''}`} /> {s.label}
    </span>
  )
}

export function SeverityPill({ severity }) {
  if (!severity) return null
  return <span className={`px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wide ${SEVERITY_CLS[severity] || SEVERITY_CLS.info}`}>{severity}</span>
}

/** Every AI-produced item carries this label until real evidence verifies it. */
export function AiLabel({ text = 'AI-assisted suggestion (unverified)' }) {
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200 dark:bg-fuchsia-950/40 dark:text-fuchsia-300 dark:border-fuchsia-900">
      <Sparkles className="h-3 w-3" /> {text}
    </span>
  )
}

export function Card({ title, icon: Icon, actions, children, className = '', bodyClass = 'p-5' }) {
  return (
    <section className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl ${className}`}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex-wrap">
          <h2 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2 text-sm">
            {Icon && <Icon className="h-4 w-4 text-indigo-500" />} {title}
          </h2>
          {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  )
}

export function ProgressBar({ percent = 0, className = '' }) {
  const p = Math.max(0, Math.min(100, Math.round(percent)))
  return (
    <div className={`h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden ${className}`} role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-500" style={{ width: `${p}%` }} />
    </div>
  )
}

export function Modal({ open, onClose, title, children, footer, wide = false }) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className={`bg-white dark:bg-slate-900 rounded-2xl shadow-xl w-full ${wide ? 'max-w-4xl' : 'max-w-lg'} max-h-[90vh] flex flex-col`}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="font-semibold text-slate-900 dark:text-white">{title}</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  )
}

/**
 * Evidence screenshots are private: fetched with the user's token, never via a public URL.
 */
export function ArtifactImage({ id, alt = 'Test evidence screenshot', className = '', onClick }) {
  const [src, setSrc] = useState(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!id) return undefined
    let url
    let alive = true
    setError(false)
    fetchArtifactBlob(id)
      .then((r) => { if (!alive) return; url = URL.createObjectURL(r.data); setSrc(url) })
      .catch(() => alive && setError(true))
    return () => { alive = false; if (url) URL.revokeObjectURL(url) }
  }, [id])
  if (!id) return null
  if (error) return <div className={`flex items-center justify-center gap-2 text-xs text-slate-400 bg-slate-50 dark:bg-slate-800 rounded-lg ${className}`}><ImageOff className="h-4 w-4" /> Screenshot unavailable</div>
  if (!src) return <div className={`skeleton rounded-lg ${className}`} />
  return <img src={src} alt={alt} onClick={onClick} className={`rounded-lg border border-slate-200 dark:border-slate-700 object-cover object-top ${onClick ? 'cursor-zoom-in' : ''} ${className}`} />
}

/**
 * Live Testing Lab events for the current org (progress / logs / status / bugs).
 * The server only lets active org members join the org room.
 */
export function useLabSocket(orgId, handlers) {
  useEffect(() => {
    const token = localStorage.getItem('accessToken')
    if (!token || !orgId) return undefined
    const socket = io(import.meta.env.VITE_SOCKET_URL || '/', { auth: { token }, transports: ['websocket', 'polling'] })
    socket.on('connect', () => socket.emit('join:org', orgId))
    const events = ['lab:job:progress', 'lab:job:log', 'lab:job:status', 'lab:bugs:created']
    for (const ev of events) socket.on(ev, (payload) => handlers.current?.[ev]?.(payload))
    return () => socket.disconnect()
  }, [orgId, handlers])
}

export const fmtMs = (ms) => (ms == null ? '—' : ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`)

export const jobLabel = (j) => j?.testingProjectName || j?.websiteName || j?.projectDisplayName || j?.targetUrl || j?.zipFileName || 'Testing run'

export const errMsg = (e, fallback = 'Request failed') => e?.message || fallback
