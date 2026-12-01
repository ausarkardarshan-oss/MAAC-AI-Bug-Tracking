import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PlayCircle, Plus, CheckCircle2, XCircle, Clock } from 'lucide-react'
import { format } from 'date-fns'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import Avatar from '../../components/common/Avatar'

export default function TestRunsPage() {
  const { currentOrg } = useAuth()

  const { data: runsData, isLoading } = useQuery({
    queryKey: ['test-runs', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/testing/runs')
      return res.data.data.runs
    },
    enabled: !!currentOrg,
  })

  const runs = runsData || []

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Test Runs & Execution</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Execute test cycles, record pass/fail results, and log defect evidence
          </p>
        </div>
      </div>

      <div className="space-y-4">
        {isLoading ? (
          <div className="space-y-3">
            {[...Array(3)].map((_, i) => <div key={i} className="skeleton h-20 rounded-xl" />)}
          </div>
        ) : runs.length === 0 ? (
          <div className="p-12 text-center bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
            <PlayCircle className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="text-sm text-slate-500">No test runs executed yet.</p>
          </div>
        ) : (
          runs.map((run) => (
            <div key={run._id} className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 flex items-center justify-between shadow-sm">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className={`badge ${run.status === 'completed' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'}`}>
                    {run.status}
                  </span>
                  <h3 className="font-bold text-base text-slate-900 dark:text-white">{run.name}</h3>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-400 mt-2">
                  <span>Environment: {run.environment || 'Default'}</span>
                  <span>Build: {run.build || 'Latest'}</span>
                  <div className="flex items-center gap-1.5">
                    <span>Tester:</span>
                    <Avatar user={run.assignedTester} size="sm" />
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-6">
                <div className="text-center">
                  <div className="text-xs text-green-600 font-semibold">{run.passedCases} Passed</div>
                  <div className="text-xs text-red-600 font-semibold">{run.failedCases} Failed</div>
                  <div className="text-xs text-slate-400">{run.totalCases} Total</div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

