import { Inbox } from 'lucide-react'

/**
 * @param {{
 *   icon?: React.ComponentType<{className?: string}>,
 *   title?: string,
 *   description?: string,
 *   action?: { label: string, onClick: () => void, icon?: React.ComponentType<{className?: string}> } | null,
 *   secondaryAction?: { label: string, onClick: () => void } | null,
 *   className?: string,
 *   compact?: boolean,
 * }} props
 */
export default function EmptyState({
  icon: Icon = Inbox,
  title = 'Nothing here yet',
  description = '',
  action = null,
  secondaryAction = null,
  className = '',
  compact = false,
}) {
  const ActionIcon = action?.icon

  return (
    <div
      className={`flex flex-col items-center justify-center text-center ${compact ? 'py-10 px-6' : 'py-20 px-8'} ${className}`}
    >
      {/* Icon circle */}
      <div
        className={`flex items-center justify-center rounded-2xl bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-800 dark:to-slate-700 mb-5 ${compact ? 'w-14 h-14' : 'w-20 h-20'}`}
      >
        <Icon className={`text-indigo-500 dark:text-indigo-400 ${compact ? 'w-7 h-7' : 'w-10 h-10'}`} />
      </div>

      {/* Text */}
      <h3 className={`font-semibold text-slate-800 dark:text-slate-100 mb-2 ${compact ? 'text-base' : 'text-xl'}`}>
        {title}
      </h3>
      {description && (
        <p className={`text-slate-500 dark:text-slate-400 max-w-sm leading-relaxed ${compact ? 'text-sm' : 'text-base'}`}>
          {description}
        </p>
      )}

      {/* Actions */}
      {(action || secondaryAction) && (
        <div className="flex items-center gap-3 mt-6">
          {action && (
            <button
              onClick={action.onClick}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm"
            >
              {ActionIcon && <ActionIcon className="w-4 h-4" />}
              {action.label}
            </button>
          )}
          {secondaryAction && (
            <button
              onClick={secondaryAction.onClick}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 transition-colors"
            >
              {secondaryAction.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
