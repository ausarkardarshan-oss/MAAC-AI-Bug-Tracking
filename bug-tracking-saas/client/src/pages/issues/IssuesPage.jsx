import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Plus, Filter, Search, Bug, ArrowUpDown, ChevronDown } from 'lucide-react'
import { format } from 'date-fns'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import Badge from '../../components/common/Badge'
import Avatar from '../../components/common/Avatar'
import Pagination from '../../components/common/Pagination'
import EmptyState from '../../components/common/EmptyState'

export default function IssuesPage() {
  const { currentOrg } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()

  const [page, setPage] = useState(1)
  const [limit] = useState(20)
  const [search, setSearch] = useState(searchParams.get('search') || '')
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || '')
  const [severityFilter, setSeverityFilter] = useState(searchParams.get('severity') || '')
  const [priorityFilter, setPriorityFilter] = useState(searchParams.get('priority') || '')
  const [typeFilter, setTypeFilter] = useState(searchParams.get('type') || '')

  const { data, isLoading } = useQuery({
    queryKey: ['issues', currentOrg?._id, page, limit, search, statusFilter, severityFilter, priorityFilter, typeFilter],
    queryFn: async () => {
      const params = { page, limit }
      if (search) params.search = search
      if (statusFilter) params.status = statusFilter
      if (severityFilter) params.severity = severityFilter
      if (priorityFilter) params.priority = priorityFilter
      if (typeFilter) params.type = typeFilter

      const res = await api.get('/issues', { params })
      return res.data
    },
    enabled: !!currentOrg,
  })

  const issues = data?.data?.issues || []
  const meta = data?.meta || { total: 0, pages: 1 }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Issues</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Track, prioritize, and resolve software bugs across projects
          </p>
        </div>
        <Link to="/issues/new" className="btn-primary shrink-0">
          <Plus className="w-4 h-4" /> Create Issue
        </Link>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by title, key, or description..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              <option value="">All Statuses</option>
              <option value="new">New</option>
              <option value="triaged">Triaged</option>
              <option value="assigned">Assigned</option>
              <option value="in_progress">In Progress</option>
              <option value="in_review">In Review</option>
              <option value="ready_for_qa">Ready for QA</option>
              <option value="verified">Verified</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
              <option value="reopened">Reopened</option>
            </select>

            <select
              value={severityFilter}
              onChange={(e) => { setSeverityFilter(e.target.value); setPage(1); }}
              className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              <option value="">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="informational">Informational</option>
            </select>

            <select
              value={priorityFilter}
              onChange={(e) => { setPriorityFilter(e.target.value); setPage(1); }}
              className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              <option value="">All Priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="none">None</option>
            </select>

            {(search || statusFilter || severityFilter || priorityFilter || typeFilter) && (
              <button
                onClick={() => {
                  setSearch('')
                  setStatusFilter('')
                  setSeverityFilter('')
                  setPriorityFilter('')
                  setTypeFilter('')
                  setPage(1)
                }}
                className="text-xs text-primary-600 hover:text-primary-700 dark:text-primary-400 font-medium px-2 py-1"
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Issues Table */}
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600 dark:text-slate-300">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-xs uppercase font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="px-5 py-3.5">ID</th>
                <th className="px-5 py-3.5">Title</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5">Severity</th>
                <th className="px-5 py-3.5">Priority</th>
                <th className="px-5 py-3.5">Assignee</th>
                <th className="px-5 py-3.5">Reporter</th>
                <th className="px-5 py-3.5">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
              {isLoading ? (
                [...Array(6)].map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="px-5 py-4"><div className="skeleton h-4 w-16" /></td>
                    <td className="px-5 py-4"><div className="skeleton h-4 w-48" /></td>
                    <td className="px-5 py-4"><div className="skeleton h-5 w-20 rounded-full" /></td>
                    <td className="px-5 py-4"><div className="skeleton h-5 w-16 rounded-full" /></td>
                    <td className="px-5 py-4"><div className="skeleton h-5 w-16 rounded-full" /></td>
                    <td className="px-5 py-4"><div className="skeleton h-6 w-24 rounded" /></td>
                    <td className="px-5 py-4"><div className="skeleton h-6 w-24 rounded" /></td>
                    <td className="px-5 py-4"><div className="skeleton h-4 w-20" /></td>
                  </tr>
                ))
              ) : issues.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12">
                    <EmptyState
                      icon={Bug}
                      title="No issues found"
                      description={search || statusFilter ? 'Try clearing your filters to see more results.' : 'Get started by filing a new bug or task.'}
                      actionLabel={!search && !statusFilter ? 'Create Issue' : null}
                      onAction={() => window.location.href = '/issues/new'}
                    />
                  </td>
                </tr>
              ) : (
                issues.map((issue) => (
                  <tr
                    key={issue._id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition-colors cursor-pointer group"
                    onClick={() => window.location.href = `/issues/${issue._id}`}
                  >
                    <td className="px-5 py-4 font-mono font-medium text-primary-600 dark:text-primary-400 whitespace-nowrap">
                      {issue.identifier}
                    </td>
                    <td className="px-5 py-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-primary-600 transition-colors line-clamp-1">
                        {issue.title}
                      </div>
                      {issue.project && (
                        <span className="text-xs text-slate-400">{issue.project.name}</span>
                      )}
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap">
                      <Badge type="status" value={issue.status} />
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap">
                      <Badge type="severity" value={issue.severity} />
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap">
                      <Badge type="priority" value={issue.priority} />
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap">
                      {issue.assignee ? (
                        <div className="flex items-center gap-2">
                          <Avatar user={issue.assignee} size="sm" />
                          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            {issue.assignee.firstName} {issue.assignee.lastName}
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400 italic">Unassigned</span>
                      )}
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap">
                      {issue.reporter ? (
                        <span className="text-xs text-slate-600 dark:text-slate-400">
                          {issue.reporter.firstName} {issue.reporter.lastName}
                        </span>
                      ) : '—'}
                    </td>
                    <td className="px-5 py-4 text-xs text-slate-400 whitespace-nowrap">
                      {issue.updatedAt ? format(new Date(issue.updatedAt), 'MMM d, yyyy') : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {!isLoading && issues.length > 0 && (
          <div className="p-4 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
            <span className="text-xs text-slate-500">
              Showing {(page - 1) * limit + 1} to {Math.min(page * limit, meta.total)} of {meta.total} issues
            </span>
            <Pagination
              currentPage={page}
              totalPages={meta.pages || 1}
              onPageChange={setPage}
            />
          </div>
        )}
      </div>
    </div>
  )
}

