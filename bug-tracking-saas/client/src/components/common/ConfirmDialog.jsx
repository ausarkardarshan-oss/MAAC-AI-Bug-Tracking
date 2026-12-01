import { useEffect, useRef } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { X, AlertTriangle, CheckCircle, Loader2 } from 'lucide-react'

const VARIANT_MAP = {
  danger: {
    iconWrapper: 'bg-red-100 dark:bg-red-900/30',
    icon: <AlertTriangle className="w-6 h-6 text-red-600 dark:text-red-400" />,
    confirmBtn: 'bg-red-600 hover:bg-red-700 focus:ring-red-500 text-white',
  },
  primary: {
    iconWrapper: 'bg-indigo-100 dark:bg-indigo-900/30',
    icon: <CheckCircle className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />,
    confirmBtn: 'bg-indigo-600 hover:bg-indigo-700 focus:ring-indigo-500 text-white',
  },
  warning: {
    iconWrapper: 'bg-amber-100 dark:bg-amber-900/30',
    icon: <AlertTriangle className="w-6 h-6 text-amber-600 dark:text-amber-400" />,
    confirmBtn: 'bg-amber-600 hover:bg-amber-700 focus:ring-amber-500 text-white',
  },
}

/**
 * @param {{
 *   open: boolean,
 *   onConfirm: () => void | Promise<void>,
 *   onCancel: () => void,
 *   title?: string,
 *   description?: string,
 *   confirmLabel?: string,
 *   cancelLabel?: string,
 *   variant?: 'danger'|'primary'|'warning',
 *   loading?: boolean,
 * }} props
 */
export default function ConfirmDialog({
  open,
  onConfirm,
  onCancel,
  title = 'Are you sure?',
  description = 'This action cannot be undone.',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  loading = false,
}) {
  const cancelRef = useRef(null)
  const v = VARIANT_MAP[variant] || VARIANT_MAP.danger

  // Focus cancel button when dialog opens
  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => cancelRef.current?.focus(), 50)
      return () => clearTimeout(timer)
    }
  }, [open])

  return (
    <Dialog.Root open={open} onOpenChange={(val) => { if (!val) onCancel() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-6 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {/* Close X */}
          <Dialog.Close
            className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            disabled={loading}
          >
            <X className="w-4 h-4" />
          </Dialog.Close>

          {/* Icon + Title */}
          <div className="flex items-start gap-4 mb-4">
            <div className={`flex-shrink-0 w-12 h-12 rounded-full flex items-center justify-center ${v.iconWrapper}`}>
              {v.icon}
            </div>
            <div className="flex-1 pt-1">
              <Dialog.Title className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {title}
              </Dialog.Title>
              <Dialog.Description className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                {description}
              </Dialog.Description>
            </div>
          </div>

          {/* Buttons */}
          <div className="flex items-center justify-end gap-3 mt-6">
            <button
              ref={cancelRef}
              onClick={onCancel}
              disabled={loading}
              className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {cancelLabel}
            </button>
            <button
              onClick={onConfirm}
              disabled={loading}
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed ${v.confirmBtn}`}
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {confirmLabel}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
