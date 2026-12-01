import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BarChart3, TrendingUp, CheckCircle, Bug, Clock, ShieldCheck } from 'lucide-react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, PieChart, Pie, Cell } from 'recharts'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'

export default function ReportsPage() {
  const { currentOrg } = useAuth()
  const [days, setDays] = useState(30)

  const { data: dashData, isLoading } = useQuery({
    queryKey: ['reports-dashboard', currentOrg?._id, days],
    queryFn: async () => {
      const res = await api.get('/reports/dashboard', { params: { days } })
      return res.data.data
    },
    enabled: !!currentOrg,
  })

  const { data: qualityData } = useQuery({
    queryKey: ['reports-quality', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/reports/quality')
      return res.data.data
    },
    enabled: !!currentOrg,
  })

  const metrics = dashData?.metrics || {}
  const trend = dashData?.trend || []
  const bySeverity = (dashData?.bySeverity || []).map((s) => ({ name: s._id, count: s.count }))
  const byStatus = (dashData?.byStatus || []).map((s) => ({ name: s._id?.replace(/_/g, ' '), count: s.count }))

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Reports & Quality Intelligence</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Defect trends, mean time to resolution, and test execution health
          </p>
        </div>
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          className="form-input w-40 text-xs"
        >
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="metric-card">
          <span className="text-xs text-slate-400">Total Defects</span>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{metrics.totalIssues || 0}</div>
        </div>
        <div className="metric-card">
          <span className="text-xs text-slate-400">Active Unresolved</span>
          <div className="text-2xl font-bold text-orange-600 mt-1">{metrics.openIssues || 0}</div>
        </div>
        <div className="metric-card">
          <span className="text-xs text-slate-400">Critical Open</span>
          <div className="text-2xl font-bold text-red-600 mt-1">{metrics.criticalIssues || 0}</div>
        </div>
        <div className="metric-card">
          <span className="text-xs text-slate-400">Avg Resolution Time</span>
          <div className="text-2xl font-bold text-green-600 mt-1">
            {metrics.avgResolutionTimeHours ? `${metrics.avgResolutionTimeHours} hrs` : '—'}
          </div>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* By Status */}
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5">
          <h3 className="font-bold text-sm text-slate-900 dark:text-white mb-4">Defects by Status</h3>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={byStatus}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="name" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip />
              <Bar dataKey="count" fill="#6366f1" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* By Severity */}
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5">
          <h3 className="font-bold text-sm text-slate-900 dark:text-white mb-4">Defects by Severity</h3>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={bySeverity}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="name" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip />
              <Bar dataKey="count" fill="#f97316" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}

