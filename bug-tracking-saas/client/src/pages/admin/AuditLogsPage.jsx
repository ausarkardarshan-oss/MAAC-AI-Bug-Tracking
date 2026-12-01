import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Shield, Search, ArrowUpDown } from 'lucide-react'
import { format } from 'date-fns'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import Avatar from '../../components/common/Avatar'

export default function AuditLogsPage() {
  const { currentOrg } = useAuth()
  const [page, setPage] = useState(1)

  const { data: auditData, isLoading } = useQuery({
    queryKey: ['audit-logs', currentOrg?._id, page],
    queryFn: async () => {
      const res = await api.get('/admin/audit-events', { params: { page, limit: 50 } })
      return res.data.data.events
    },
    enabled: !!currentOrg,
  })

  const events = auditData || []

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Security & Audit Logs</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Immutable event ledger recording all authentication, defect state changes, and administrative actions
        </p>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
        <table className="w-full text-left text-sm text-slate-600 dark:text-slate-300">
          <thead className="bg-slate-50 dark:bg-slate-900/60 text-xs uppercase font-semibold text-slate-500 border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="px-5 py-3.5">Timestamp</th>
              <th className="px-5 py-3.5">Actor</th>
              <th className="px-5 py-3.5">Event Type</th>
              <th className="px-5 py-3.5">Target</th>
              <th className="px-5 py-3.5">IP Address</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 font-mono text-xs">
            {isLoading ? (
              <tr><td colSpan={5} className="py-8 text-center text-slate-400">Loading audit ledger...</td></tr>
            ) : events.length === 0 ? (
              <tr><td colSpan={5} className="py-8 text-center text-slate-400 font-sans">No audit events recorded.</td></tr>
            ) : (
              events.map((ev) => (
                <tr key={ev._id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                  <td className="px-5 py-3.5 text-slate-400">
                    {format(new Date(ev.occurredAt || ev.createdAt), 'yyyy-MM-dd HH:mm:ss')}
                  </td>
                  <td className="px-5 py-3.5 font-sans font-medium text-slate-800 dark:text-slate-200">
                    {ev.actor?.email || ev.actorEmail || 'System'}
                  </td>
                  <td className="px-5 py-3.5">
                    <span className="badge bg-slate-100 text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                      {ev.type}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-slate-500">{ev.aggregateType} #{ev.aggregateId?.slice(-6)}</td>
                  <td className="px-5 py-3.5 text-slate-400">{ev.ipAddress || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

