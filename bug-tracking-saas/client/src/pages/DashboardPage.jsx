import { useQuery } from '@tanstack/react-query'
import {
  Bug, TrendingUp, TrendingDown, AlertTriangle, CheckCircle2,
  Clock, Users, BarChart2, Activity, Loader2
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import api from '../services/api'
import { AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import { Link } from 'react-router-dom'
import { format } from 'date-fns'

const SEVERITY_COLORS = {
  critical: '#ef4444',
  high: '#f97316',
  medium: '#eab308',
  low: '#3b82f6',
  informational: '#94a3b8',
}

const STATUS_COLORS = {
  new: '#94a3b8',
  triaged: '#a855f7',
  assigned: '#3b82f6',
  in_progress: '#6366f1',
  in_review: '#06b6d4',
  ready_for_qa: '#14b8a6',
  verified: '#22c55e',
  resolved: '#22c55e',
  closed: '#64748b',
  reopened: '#ef4444',
}

function MetricCard({ title, value, icon: Icon, iconColor, change, loading }) {
  if (loading) {
    return (
      <div className="metric-card">
        <div className="skeleton h-4 w-24 mb-3" />
        <div className="skeleton h-8 w-16" />
      </div>
    )
  }

  return (
    <div className="metric-card group">
      <div className="flex items-start justify-between mb-3">
        <div className={`p-2.5 rounded-lg ${iconColor}`}>
          <Icon className="w-5 h-5" />
        </div>
        {change !== undefined && (
          <span className={`flex items-center gap-0.5 text-xs font-medium ${change >= 0 ? 'text-green-500' : 'text-red-500'}`}>
            {change >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
            {Math.abs(change)}%
          </span>
        )}
      </div>
      <div className="text-2xl font-bold text-slate-900 dark:text-white mb-1">
        {typeof value === 'number' ? value.toLocaleString() : value ?? '—'}
      </div>
      <div className="text-sm text-slate-500 dark:text-slate-400">{title}</div>
    </div>
  )
}

function IssueRow({ issue }) {
  const severityClass = `severity-${issue.severity}`
  const statusClass = `status-${issue.status}`

  return (
    <Link
      to={`/issues/${issue._id}`}
      className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-700/50 last:border-0"
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-slate-400 shrink-0">{issue.identifier}</span>
          <span className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate">{issue.title}</span>
        </div>
        <div className="flex items-center gap-2 mt-1">
          <span className={severityClass}>{issue.severity}</span>
          <span className={statusClass}>{issue.status?.replace(/_/g, ' ')}</span>
          {issue.assignee && (
            <span className="text-xs text-slate-500">
              → {issue.assignee.firstName} {issue.assignee.lastName}
            </span>
          )}
        </div>
      </div>
      <span className="text-xs text-slate-400 shrink-0">
        {format(new Date(issue.createdAt), 'MMM d')}
      </span>
    </Link>
  )
}

export default function DashboardPage() {
  const { user, currentOrg } = useAuth()

  const { data: dashData, isLoading } = useQuery({
    queryKey: ['dashboard', currentOrg?._id],
    queryFn: async () => {
      const { data } = await api.get('/reports/dashboard', {
        params: { days: 30 },
      })
      return data.data
    },
    enabled: !!currentOrg,
  })

  const { data: recentIssues, isLoading: issuesLoading } = useQuery({
    queryKey: ['issues', 'recent', currentOrg?._id],
    queryFn: async () => {
      const { data } = await api.get('/issues', {
        params: { limit: 8, sort: '-createdAt' },
      })
      return data.data.issues
    },
    enabled: !!currentOrg,
  })

  const metrics = dashData?.metrics || {}
  const trend = dashData?.trend || []
  const bySeverity = dashData?.bySeverity || []
  const byStatus = dashData?.byStatus || []

  const severityData = bySeverity.map((s) => ({ name: s._id, value: s.count, color: SEVERITY_COLORS[s._id] || '#94a3b8' }))
  const statusData = byStatus.map((s) => ({ name: s._id?.replace(/_/g, ' '), value: s.count }))

  if (!currentOrg) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center max-w-md p-8">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-primary-100 dark:bg-primary-900/30 rounded-2xl mb-4">
            <Bug className="w-8 h-8 text-primary-600" />
          </div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-200 mb-2">No organization selected</h2>
          <p className="text-slate-500 mb-6">Create or join an organization to get started.</p>
          <Link to="/org/settings" className="btn-primary">Create Organization</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Welcome */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, {user?.firstName} 👋
          </h1>
          <p className="text-slate-500 dark:text-slate-400 mt-0.5">
            {currentOrg?.name} · {format(new Date(), 'EEEE, MMMM d, yyyy')}
          </p>
        </div>
        <Link to="/issues/new" className="btn-primary">
          <Bug className="w-4 h-4" /> New Issue
        </Link>
      </div>

      {/* Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard title="Total Issues" value={metrics.totalIssues} icon={Bug} iconColor="bg-primary-50 dark:bg-primary-900/30 text-primary-600" loading={isLoading} />
        <MetricCard title="Open Issues" value={metrics.openIssues} icon={Activity} iconColor="bg-orange-50 dark:bg-orange-900/30 text-orange-600" loading={isLoading} />
        <MetricCard title="Critical Issues" value={metrics.criticalIssues} icon={AlertTriangle} iconColor="bg-red-50 dark:bg-red-900/30 text-red-600" loading={isLoading} />
        <MetricCard
          title="Avg Resolution Time"
          value={metrics.avgResolutionTimeHours ? `${metrics.avgResolutionTimeHours}h` : '—'}
          icon={Clock}
          iconColor="bg-green-50 dark:bg-green-900/30 text-green-600"
          loading={isLoading}
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Trend Chart */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5">
          <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-4 flex items-center gap-2">
            <BarChart2 className="w-4 h-4 text-primary-500" /> Issue Trend (30 days)
          </h3>
          {isLoading ? (
            <div className="skeleton h-48 rounded-lg" />
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={trend}>
                <defs>
                  <linearGradient id="colorCreated" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorResolved" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22c55e" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="_id" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <Tooltip />
                <Legend />
                <Area type="monotone" dataKey="created" stroke="#6366f1" fill="url(#colorCreated)" name="Created" strokeWidth={2} />
                <Area type="monotone" dataKey="resolved" stroke="#22c55e" fill="url(#colorResolved)" name="Resolved" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Severity Distribution */}
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5">
          <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-4 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-orange-500" /> By Severity
          </h3>
          {isLoading ? (
            <div className="skeleton h-48 rounded-lg" />
          ) : severityData.length > 0 ? (
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={severityData} cx="50%" cy="50%" innerRadius={55} outerRadius={80} paddingAngle={3} dataKey="value">
                  {severityData.map((entry, index) => (
                    <Cell key={index} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend iconType="circle" iconSize={8} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex items-center justify-center h-48 text-slate-400 text-sm">No data yet</div>
          )}
        </div>
      </div>

      {/* Recent Issues */}
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-700">
          <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-2">
            <Bug className="w-4 h-4 text-primary-500" /> Recent Issues
          </h3>
          <Link to="/issues" className="text-xs text-primary-600 hover:text-primary-700 font-medium">
            View all →
          </Link>
        </div>
        {issuesLoading ? (
          <div className="p-5 space-y-3">
            {[...Array(5)].map((_, i) => <div key={i} className="skeleton h-12 rounded-lg" />)}
          </div>
        ) : !recentIssues?.length ? (
          <div className="flex items-center justify-center py-12 text-slate-400">
            <div className="text-center">
              <Bug className="w-8 h-8 mx-auto mb-2 opacity-30" />
              <p className="text-sm">No issues yet. <Link to="/issues/new" className="text-primary-500 hover:underline">Create the first one!</Link></p>
            </div>
          </div>
        ) : (
          <div>
            {recentIssues.map((issue) => (
              <IssueRow key={issue._id} issue={issue} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

