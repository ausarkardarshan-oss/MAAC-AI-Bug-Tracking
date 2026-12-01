const SIZE_MAP = {
  xs:  'w-3 h-3 border',
  sm:  'w-4 h-4 border-2',
  md:  'w-6 h-6 border-2',
  lg:  'w-9 h-9 border-[3px]',
  xl:  'w-14 h-14 border-4',
  '2xl': 'w-20 h-20 border-4',
}

const COLOR_MAP = {
  indigo:  'border-indigo-200 dark:border-indigo-900 border-t-indigo-600 dark:border-t-indigo-400',
  white:   'border-white/30 border-t-white',
  slate:   'border-slate-200 dark:border-slate-700 border-t-slate-500 dark:border-t-slate-300',
  violet:  'border-violet-200 dark:border-violet-900 border-t-violet-600 dark:border-t-violet-400',
  red:     'border-red-200 dark:border-red-900 border-t-red-600 dark:border-t-red-400',
}

/**
 * @param {{
 *   size?: 'xs'|'sm'|'md'|'lg'|'xl'|'2xl',
 *   color?: 'indigo'|'white'|'slate'|'violet'|'red',
 *   label?: string,
 *   fullscreen?: boolean,
 *   className?: string,
 * }} props
 */
export default function LoadingSpinner({
  size = 'md',
  color = 'indigo',
  label = '',
  fullscreen = false,
  className = '',
}) {
  const spinner = (
    <div
      role="status"
      aria-label={label || 'Loading'}
      className={`flex flex-col items-center justify-center gap-3 ${className}`}
    >
      <div
        className={`${SIZE_MAP[size] || SIZE_MAP.md} ${COLOR_MAP[color] || COLOR_MAP.indigo} rounded-full animate-spin`}
      />
      {label && (
        <p className="text-sm text-slate-500 dark:text-slate-400 animate-pulse">{label}</p>
      )}
    </div>
  )

  if (fullscreen) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-white/80 dark:bg-slate-950/80 backdrop-blur-sm z-50">
        {spinner}
      </div>
    )
  }

  return spinner
}

/**
 * Convenience wrapper — fills its container with a centered spinner.
 */
export function PageLoader({ label = 'Loading…' }) {
  return (
    <div className="flex-1 flex items-center justify-center min-h-[300px]">
      <LoadingSpinner size="lg" label={label} />
    </div>
  )
}
