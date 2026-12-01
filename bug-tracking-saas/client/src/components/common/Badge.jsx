const SEVERITY_MAP = {
  critical: { label: 'Critical', cls: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400 border border-red-200 dark:border-red-800' },
  high:     { label: 'High',     cls: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-400 border border-orange-200 dark:border-orange-800' },
  medium:   { label: 'Medium',   cls: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-400 border border-yellow-200 dark:border-yellow-800' },
  low:      { label: 'Low',      cls: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400 border border-green-200 dark:border-green-800' },
}

const PRIORITY_MAP = {
  urgent:   { label: 'Urgent',   cls: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400 border border-red-200 dark:border-red-800' },
  high:     { label: 'High',     cls: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-400 border border-orange-200 dark:border-orange-800' },
  medium:   { label: 'Medium',   cls: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-400 border border-yellow-200 dark:border-yellow-800' },
  low:      { label: 'Low',      cls: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-400 border border-blue-200 dark:border-blue-800' },
  none:     { label: 'None',     cls: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700' },
}

const STATUS_MAP = {
  new:          { label: 'New',          cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700' },
  triaged:      { label: 'Triaged',      cls: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-400 border border-blue-200 dark:border-blue-800' },
  assigned:     { label: 'Assigned',     cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800' },
  in_progress:  { label: 'In Progress',  cls: 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-400 border border-violet-200 dark:border-violet-800' },
  in_review:    { label: 'In Review',    cls: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-400 border border-purple-200 dark:border-purple-800' },
  testing:      { label: 'Testing',      cls: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-400 border border-cyan-200 dark:border-cyan-800' },
  resolved:     { label: 'Resolved',     cls: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400 border border-green-200 dark:border-green-800' },
  closed:       { label: 'Closed',       cls: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400 border border-gray-200 dark:border-gray-700' },
  wont_fix:     { label: "Won't Fix",    cls: 'bg-rose-100 text-rose-600 dark:bg-rose-900/40 dark:text-rose-400 border border-rose-200 dark:border-rose-800' },
  duplicate:    { label: 'Duplicate',    cls: 'bg-orange-100 text-orange-600 dark:bg-orange-900/40 dark:text-orange-400 border border-orange-200 dark:border-orange-800' },
  reopened:     { label: 'Reopened',     cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400 border border-amber-200 dark:border-amber-800' },
  blocked:      { label: 'Blocked',      cls: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400 border border-red-200 dark:border-red-800' },
  // sprint/project statuses
  active:       { label: 'Active',       cls: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400 border border-green-200 dark:border-green-800' },
  completed:    { label: 'Completed',    cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700' },
  planning:     { label: 'Planning',     cls: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-400 border border-yellow-200 dark:border-yellow-800' },
  on_hold:      { label: 'On Hold',      cls: 'bg-orange-100 text-orange-600 dark:bg-orange-900/40 dark:text-orange-400 border border-orange-200 dark:border-orange-800' },
  cancelled:    { label: 'Cancelled',    cls: 'bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-400 border border-red-200 dark:border-red-800' },
  passed:       { label: 'Passed',       cls: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400 border border-green-200 dark:border-green-800' },
  failed:       { label: 'Failed',       cls: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400 border border-red-200 dark:border-red-800' },
  skipped:      { label: 'Skipped',      cls: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700' },
  pending:      { label: 'Pending',      cls: 'bg-yellow-100 text-yellow-600 dark:bg-yellow-900/40 dark:text-yellow-400 border border-yellow-200 dark:border-yellow-800' },
}

const TYPE_MAPS = {
  severity: SEVERITY_MAP,
  priority: PRIORITY_MAP,
  status: STATUS_MAP,
}

const DEFAULT = { label: '', cls: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700' }

/**
 * @param {{ type: 'severity'|'priority'|'status', value: string, className?: string }} props
 */
export default function Badge({ type = 'status', value = '', className = '' }) {
  const map = TYPE_MAPS[type] || STATUS_MAP
  const key = value?.toLowerCase().replace(/\s+/g, '_')
  const config = map[key] || { ...DEFAULT, label: value }

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${config.cls} ${className}`}
    >
      {config.label || value}
    </span>
  )
}
