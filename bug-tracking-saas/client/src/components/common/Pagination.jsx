import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'

function getPageNumbers(currentPage, totalPages, maxVisible = 7) {
  if (totalPages <= maxVisible) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }

  const half = Math.floor(maxVisible / 2)
  let start = Math.max(2, currentPage - half + 1)
  let end = Math.min(totalPages - 1, start + maxVisible - 3)

  if (end === totalPages - 1) {
    start = Math.max(2, end - (maxVisible - 4))
  }

  const pages = [1]
  if (start > 2) pages.push('...')
  for (let i = start; i <= end; i++) pages.push(i)
  if (end < totalPages - 1) pages.push('...')
  pages.push(totalPages)
  return pages
}

/**
 * @param {{
 *   page: number,
 *   totalPages: number,
 *   total: number,
 *   limit: number,
 *   onPageChange: (page: number) => void,
 *   onLimitChange?: (limit: number) => void,
 *   showLimitSelector?: boolean,
 *   limitOptions?: number[],
 *   className?: string,
 * }} props
 */
export default function Pagination({
  page = 1,
  totalPages = 1,
  total = 0,
  limit = 20,
  onPageChange,
  onLimitChange,
  showLimitSelector = true,
  limitOptions = [10, 20, 50, 100],
  className = '',
}) {
  const from = total === 0 ? 0 : (page - 1) * limit + 1
  const to = Math.min(page * limit, total)
  const pages = getPageNumbers(page, totalPages)

  const btnBase =
    'inline-flex items-center justify-center min-w-[36px] h-9 px-2.5 rounded-lg text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-1 disabled:opacity-40 disabled:cursor-not-allowed'
  const btnPage = `${btnBase} text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800`
  const btnActive = `${btnBase} bg-indigo-600 text-white shadow-sm pointer-events-none`
  const btnNav = `${btnBase} text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800`

  if (total === 0) return null

  return (
    <div className={`flex flex-col sm:flex-row items-center justify-between gap-4 ${className}`}>
      {/* Showing info */}
      <div className="flex items-center gap-3">
        <span className="text-sm text-slate-500 dark:text-slate-400">
          Showing{' '}
          <span className="font-medium text-slate-700 dark:text-slate-200">{from}</span>
          {' – '}
          <span className="font-medium text-slate-700 dark:text-slate-200">{to}</span>
          {' of '}
          <span className="font-medium text-slate-700 dark:text-slate-200">{total}</span>
          {' items'}
        </span>

        {showLimitSelector && onLimitChange && (
          <select
            value={limit}
            onChange={(e) => { onLimitChange(Number(e.target.value)); onPageChange(1) }}
            className="text-sm border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {limitOptions.map((opt) => (
              <option key={opt} value={opt}>{opt} / page</option>
            ))}
          </select>
        )}
      </div>

      {/* Page controls */}
      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          {/* First */}
          <button
            className={btnNav}
            onClick={() => onPageChange(1)}
            disabled={page === 1}
            title="First page"
          >
            <ChevronsLeft className="w-4 h-4" />
          </button>

          {/* Prev */}
          <button
            className={btnNav}
            onClick={() => onPageChange(page - 1)}
            disabled={page === 1}
            title="Previous page"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          {/* Page numbers */}
          {pages.map((p, i) =>
            p === '...' ? (
              <span key={`ellipsis-${i}`} className="px-1.5 text-slate-400 dark:text-slate-500 text-sm select-none">
                …
              </span>
            ) : (
              <button
                key={p}
                className={p === page ? btnActive : btnPage}
                onClick={() => p !== page && onPageChange(p)}
              >
                {p}
              </button>
            )
          )}

          {/* Next */}
          <button
            className={btnNav}
            onClick={() => onPageChange(page + 1)}
            disabled={page === totalPages}
            title="Next page"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {/* Last */}
          <button
            className={btnNav}
            onClick={() => onPageChange(totalPages)}
            disabled={page === totalPages}
            title="Last page"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  )
}
