import { TrendingUp, TrendingDown, Minus } from 'lucide-react'

const COLOR_PRESETS = {
  indigo:  { icon: 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400',  border: 'border-indigo-100 dark:border-indigo-900/50' },
  violet:  { icon: 'bg-violet-100 dark:bg-violet-900/40 text-violet-600 dark:text-violet-400',  border: 'border-violet-100 dark:border-violet-900/50' },
  blue:    { icon: 'bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400',          border: 'border-blue-100 dark:border-blue-900/50' },
  green:   { icon: 'bg-green-100 dark:bg-green-900/40 text-green-600 dark:text-green-400',      border: 'border-green-100 dark:border-green-900/50' },
  amber:   { icon: 'bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400',      border: 'border-amber-100 dark:border-amber-900/50' },
  red:     { icon: 'bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400',              border: 'border-red-100 dark:border-red-900/50' },
  cyan:    { icon: 'bg-cyan-100 dark:bg-cyan-900/40 text-cyan-600 dark:text-cyan-400',          border: 'border-cyan-100 dark:border-cyan-900/50' },
  rose:    { icon: 'bg-rose-100 dark:bg-rose-900/40 text-rose-600 dark:text-rose-400',          border: 'border-rose-100 dark:border-rose-900/50' },
}

function formatValue(value) {
  if (typeof value === 'number') {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
    if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
    return value.toLocaleString()
  }
  return value
}

/**
 * @param {{
 *   title: string,
 *   value: number | string,
 *   icon: React.ComponentType<{className?: string}>,
 *   change?: number,            // e.g. 12.5 means +12.5%
 *   trend?: 'up'|'down'|'flat',
 *   trendLabel?: string,        // e.g. "vs last sprint"
 *   color?: keyof typeof COLOR_PRESETS,
 *   prefix?: string,            // e.g. "$"
 *   suffix?: string,            // e.g. "%"
 *   loading?: boolean,
 *   onClick?: () => void,
 *   className?: string,
 * }} props
 */
export default function MetricCard({
  title,
  value,
  icon: Icon,
  change,
  trend,
  trendLabel = 'vs last period',
  color = 'indigo',
  prefix = '',
  suffix = '',
  loading = false,
  onClick,
  className = '',
}) {
  const preset = COLOR_PRESETS[color] || COLOR_PRESETS.indigo

  // Auto-determine trend direction from change if not explicitly provided
  const resolvedTrend = trend ?? (change == null ? undefined : change > 0 ? 'up' : change < 0 ? 'down' : 'flat')
  const absChange = change != null ? Math.abs(change) : null

  const trendConfig = {
    up:   { icon: TrendingUp,   cls: 'text-green-600 dark:text-green-400',  bg: 'bg-green-50 dark:bg-green-900/20' },
    down: { icon: TrendingDown, cls: 'text-red-500 dark:text-red-400',      bg: 'bg-red-50 dark:bg-red-900/20' },
    flat: { icon: Minus,        cls: 'text-slate-500 dark:text-slate-400',  bg: 'bg-slate-100 dark:bg-slate-800' },
  }
  const tc = resolvedTrend ? trendConfig[resolvedTrend] : null
  const TrendIcon = tc?.icon

  return (
    <div
      onClick={onClick}
      className={`relative bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 transition-all duration-200 ${
        onClick ? 'cursor-pointer hover:shadow-md hover:border-indigo-200 dark:hover:border-indigo-800 hover:-translate-y-0.5' : ''
      } ${className}`}
    >
      {/* Header row */}
      <div className="flex items-start justify-between mb-4">
        <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${preset.icon}`}>
          {Icon && <Icon className="w-5 h-5" />}
        </div>

        {tc && absChange != null && (
          <div className={`flex items-center gap-1 px-2 py-1 rounded-lg ${tc.bg}`}>
            <TrendIcon className={`w-3.5 h-3.5 ${tc.cls}`} />
            <span className={`text-xs font-semibold ${tc.cls}`}>
              {resolvedTrend === 'up' ? '+' : resolvedTrend === 'down' ? '-' : ''}
              {absChange.toFixed(1)}%
            </span>
          </div>
        )}
      </div>

      {/* Value */}
      {loading ? (
        <div className="space-y-2 mt-1">
          <div className="h-8 w-24 bg-slate-200 dark:bg-slate-700 rounded-lg animate-pulse" />
          <div className="h-4 w-32 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
        </div>
      ) : (
        <>
          <div className="text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
            {prefix}
            {formatValue(value)}
            {suffix}
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5 font-medium">{title}</p>
        </>
      )}

      {/* Trend label */}
      {trendLabel && tc && !loading && (
        <p className="text-xs text-slate-400 dark:text-slate-500 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          {trendLabel}
        </p>
      )}
    </div>
  )
}
