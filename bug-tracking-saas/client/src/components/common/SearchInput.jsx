import { useState, useEffect, useRef, useCallback } from 'react'
import { Search, X, Loader2 } from 'lucide-react'

/**
 * @param {{
 *   value?: string,
 *   onChange: (value: string) => void,
 *   placeholder?: string,
 *   debounceMs?: number,
 *   loading?: boolean,
 *   className?: string,
 *   inputClassName?: string,
 *   size?: 'sm'|'md'|'lg',
 *   autoFocus?: boolean,
 *   onClear?: () => void,
 * }} props
 */
export default function SearchInput({
  value: externalValue,
  onChange,
  placeholder = 'Search…',
  debounceMs = 300,
  loading = false,
  className = '',
  inputClassName = '',
  size = 'md',
  autoFocus = false,
  onClear,
}) {
  const isControlled = externalValue !== undefined
  const [internalValue, setInternalValue] = useState(externalValue ?? '')
  const debounceTimer = useRef(null)
  const inputRef = useRef(null)

  const displayValue = isControlled ? externalValue : internalValue

  // Sync when controlled value changes externally
  useEffect(() => {
    if (isControlled) setInternalValue(externalValue)
  }, [externalValue, isControlled])

  const handleChange = useCallback(
    (e) => {
      const val = e.target.value
      if (!isControlled) setInternalValue(val)

      if (debounceTimer.current) clearTimeout(debounceTimer.current)
      debounceTimer.current = setTimeout(() => {
        onChange(val)
      }, debounceMs)
    },
    [isControlled, onChange, debounceMs]
  )

  const handleClear = useCallback(() => {
    if (!isControlled) setInternalValue('')
    if (debounceTimer.current) clearTimeout(debounceTimer.current)
    onChange('')
    onClear?.()
    inputRef.current?.focus()
  }, [isControlled, onChange, onClear])

  useEffect(() => {
    return () => { if (debounceTimer.current) clearTimeout(debounceTimer.current) }
  }, [])

  const sizeMap = {
    sm: { wrapper: 'h-8', input: 'text-xs pl-8 pr-7', icon: 'w-3.5 h-3.5 left-2.5', clear: 'right-2' },
    md: { wrapper: 'h-9', input: 'text-sm pl-9 pr-8', icon: 'w-4 h-4 left-3',   clear: 'right-2.5' },
    lg: { wrapper: 'h-11',input: 'text-base pl-10 pr-9',icon: 'w-5 h-5 left-3.5',clear: 'right-3' },
  }
  const s = sizeMap[size] || sizeMap.md

  return (
    <div className={`relative flex items-center ${s.wrapper} ${className}`}>
      {/* Left icon: spinner or search */}
      <div className={`absolute top-1/2 -translate-y-1/2 ${s.icon} text-slate-400 pointer-events-none`}>
        {loading ? (
          <Loader2 className="w-full h-full animate-spin text-indigo-500" />
        ) : (
          <Search className="w-full h-full" />
        )}
      </div>

      <input
        ref={inputRef}
        type="text"
        value={displayValue}
        onChange={handleChange}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={`w-full h-full ${s.input} rounded-lg bg-slate-100 dark:bg-slate-800 border border-transparent focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-900 outline-none text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 transition-all ${inputClassName}`}
      />

      {/* Clear button */}
      {displayValue && !loading && (
        <button
          type="button"
          onClick={handleClear}
          className={`absolute top-1/2 -translate-y-1/2 ${s.clear} p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors`}
          tabIndex={-1}
          title="Clear"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  )
}
