import { useQuery } from '@tanstack/react-query'
import { Shield, Server, Users, Building, Activity } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'

export default function AdminDashboardPage() {
  const { user } = useAuth()

  const { data: metricsData, isLoading } = useQuery({
    queryKey: ['admin-metrics'],
    queryFn: async () => {
      const res = await api.get('/admin/metrics')
      return res.data.data.metrics
    },
  })

  const { data: tenantsData } = useQuery({
    queryKey: ['admin-tenants'],
    queryFn: async () => {
      const res = await api.get('/admin/tenants')
      return res.data.data.tenants
    },
  })

  const metrics = metricsData || {}
  const tenants = tenantsData || []

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Shield className="w-6 h-6 text-primary-600" /> Platform Super Admin Console
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Global multi-tenant governance, system health telemetry, and customer operations
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="metric-card">
          <span className="text-xs text-slate-400">Total Tenants</span>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{metrics.totalOrgs || 0}</div>
        </div>
        <div className="metric-card">
          <span className="text-xs text-slate-400">Registered Users</span>
          <div className="text-2xl font-bold text-primary-600 mt-1">{metrics.totalUsers || 0}</div>
        </div>
        <div className="metric-card">
          <span className="text-xs text-slate-400">Audit Ledger Size</span>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{metrics.totalAuditEvents || 0}</div>
        </div>
        <div className="metric-card">
          <span className="text-xs text-slate-400">Server Uptime</span>
          <div className="text-2xl font-bold text-green-600 mt-1">{metrics.serverUptimeHours || 0} hrs</div>
        </div>
      </div>

      {/* Tenant Directory */}
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Tenant Registry</h2>
        </div>
        <table className="w-full text-left text-sm text-slate-600 dark:text-slate-300">
          <thead className="bg-slate-50 dark:bg-slate-900/60 text-xs uppercase font-semibold text-slate-500 border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="px-5 py-3.5">Organization</th>
              <th className="px-5 py-3.5">Slug</th>
              <th className="px-5 py-3.5">Plan</th>
              <th className="px-5 py-3.5">Owner</th>
              <th className="px-5 py-3.5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
            {tenants.map((t) => (
              <tr key={t._id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                <td className="px-5 py-4 font-bold text-slate-900 dark:text-white">{t.name}</td>
                <td className="px-5 py-4 font-mono text-xs">{t.slug}</td>
                <td className="px-5 py-4"><span className="badge bg-primary-100 text-primary-800 uppercase text-xs">{t.plan}</span></td>
                <td className="px-5 py-4 text-xs">{t.owner?.email}</td>
                <td className="px-5 py-4 text-xs font-semibold text-green-600">{t.isActive ? 'Active' : 'Suspended'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

