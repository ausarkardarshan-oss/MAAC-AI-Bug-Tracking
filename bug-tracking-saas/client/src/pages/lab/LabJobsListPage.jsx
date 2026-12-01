import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { History, Globe, Upload, ChevronLeft, ChevronRight, Filter } from 'lucide-react'
import { listJobs } from '../../services/labApi'
import { useAuth } from '../../context/AuthContext'
import api from '../../services/api'
import { formatDistanceToNow } from 'date-fns'

const STATUS_CLASS = {
  queued: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-300',
  preparing: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  running: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
  analyzing: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  completed: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  failed: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  cancelled: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
  timeout: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
}

const STATUSES = ['', 'queued', 'running', 'completed', 'failed', 'cancelled']

export default function LabJobsListPage() {
  const { currentOrg } = useAuth()
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState({ status: '', project: '', jobType: '' })

  const { data: projectsRes } = useQuery({
    queryKey: ['projects-list', currentOrg?._id],
    queryFn: () => api.get('/projects?limit=100'),
    enabled: !!currentOrg,
  })
  const projects = projectsRes?.data?.data?.projects ?? []

  const { data: jobsRes, isLoading } = useQuery({
    queryKey: ['lab-jobs', currentOrg?._id, page, filters],
    queryFn: () =>
      listJobs({
        page,
        limit: 15,
        ...(filters.status && { status: filters.status }),
        ...(filters.project && { project: filters.project }),
        ...(filters.jobType && { jobType: filters.jobType }),
      }),
    enabled: !!currentOrg,
    placeholderData: (prev) => prev,
  })

  const jobs = jobsRes?.data?.data?.jobs ?? []
  const pagination = jobsRes?.data?.meta

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <History className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">Testing History</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">All automated URL tests and ZIP project analyses</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Link to="/lab/url-test" className="btn-primary text-sm px-4 py-2 flex items-center gap-1.5">
            <Globe className="h-4 w-4" /> Test Website
          </Link>
          <Link to="/lab/zip-test" className="btn-secondary text-sm px-4 py-2 flex items-center gap-1.5">
            <Upload className="h-4 w-4" /> Upload ZIP
          </Link>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex flex-wrap gap-3 items-center shadow-sm">
        <Filter className="h-4 w-4 text-slate-400" />
        <select
          className="form-input py-1.5 text-sm w-auto"
          value={filters.status}
          onChange={(e) => { setFilters((f) => ({ ...f, status: e.target.value })); setPage(1) }}
        >
          <option value="">All Statuses</option>
          {STATUSES.filter(Boolean).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select
          className="form-input py-1.5 text-sm w-auto"
          value={filters.project}
          onChange={(e) => { setFilters((f) => ({ ...f, project: e.target.value })); setPage(1) }}
        >
          <option value="">All Projects</option>
          {projects.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
        </select>
        <select
          className="form-input py-1.5 text-sm w-auto"
          value={filters.jobType}
          onChange={(e) => { setFilters((f) => ({ ...f, jobType: e.target.value })); setPage(1) }}
        >
          <option value="">All Types</option>
          <option value="website_url">Website URL</option>
          <option value="zip_upload">ZIP Upload</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden shadow-sm">
        {isLoading ? (
          <div className="p-6 space-y-3">
            {[...Array(6)].map((_, i) => <div key={i} className="skeleton h-12 rounded" />)}
          </div>
        ) : jobs.length === 0 ? (
          <div className="p-12 text-center">
            <History className="h-10 w-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
            <p className="text-slate-400 dark:text-slate-500 text-sm">No test jobs found.</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    {['Job', 'Type', 'Project', 'Status', 'Checks', 'Duration', 'Started'].map((h) => (
                      <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                  {jobs.map((job) => {
                    const title = job.jobType === 'website_url'
                      ? (job.websiteName || job.targetUrl)
                      : (job.projectDisplayName || job.zipFileName)
                    const durationSec = job.durationMs != null
                      ? (job.durationMs / 1000).toFixed(1)
                      : job.startedAt && job.completedAt
                        ? ((new Date(job.completedAt) - new Date(job.startedAt)) / 1000).toFixed(1)
                        : null
                    return (
                      <tr key={job._id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition-colors">
                        <td className="px-4 py-3">
                          <Link to={`/lab/jobs/${job._id}`} className="font-medium text-slate-800 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400">
                            {title}
                          </Link>
                          <p className="text-xs text-slate-400 dark:text-slate-500 truncate max-w-[240px]">
                            {job.targetUrl ?? job.zipFileName}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          {job.jobType === 'website_url' ? (
                            <span className="flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400">
                              <Globe className="h-3.5 w-3.5" /> URL
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-xs text-purple-600 dark:text-purple-400">
                              <Upload className="h-3.5 w-3.5" /> ZIP
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{job.project?.name ?? '—'}</td>
                        <td className="px-4 py-3">
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_CLASS[job.status] ?? 'bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-300'}`}>
                            {job.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                          {job.totalTests > 0 ? (
                            <span>
                              <span className="text-green-600 dark:text-green-400">{job.passedTests ?? 0}✓</span>
                              {' / '}
                              <span className="text-red-500 dark:text-red-400">{job.failedTests ?? 0}✗</span>
                            </span>
                          ) : '—'}
                        </td>
                        <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                          {durationSec != null ? `${durationSec}s` : '—'}
                        </td>
                        <td className="px-4 py-3 text-slate-400 dark:text-slate-500 text-xs">
                          {formatDistanceToNow(new Date(job.createdAt), { addSuffix: true })}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {pagination && pagination.pages > 1 && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-slate-100 dark:border-slate-700/60">
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  Page {pagination.page} of {pagination.pages} ({pagination.total} jobs)
                </p>
                <div className="flex gap-1">
                  <button
                    disabled={page === 1}
                    onClick={() => setPage((p) => p - 1)}
                    className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    disabled={page >= pagination.pages}
                    onClick={() => setPage((p) => p + 1)}
                    className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
