import { useParams, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, CheckCircle2, Play, Plus } from 'lucide-react'
import api from '../../services/api'
import Avatar from '../../components/common/Avatar'

export default function TestPlanDetailPage() {
  const { id } = useParams()

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['test-plan', id],
    queryFn: async () => {
      const res = await api.get(`/testing/plans/${id}`)
      return res.data.data
    },
    retry: 1,
  })

  if (isLoading) {
    return (
      <div className="p-16 text-center flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-slate-500">Loading test plan...</p>
      </div>
    )
  }

  if (isError || !data) {
    return (
      <div className="p-16 text-center max-w-md mx-auto space-y-4">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Test Plan Not Found</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {error?.message || "The requested test plan could not be found."}
        </p>
        <Link to="/test-plans" className="btn-primary inline-flex items-center gap-2">
          <ArrowLeft className="w-4 h-4" /> Back to Test Plans
        </Link>
      </div>
    )
  }

  const { testPlan, runs = [] } = data

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <Link to="/test-plans" className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="w-4 h-4" /> Back to Test Plans
      </Link>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 space-y-3">
        <div className="flex items-center gap-3">
          <span className="badge bg-primary-100 text-primary-800">{testPlan.status}</span>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{testPlan.name}</h1>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">{testPlan.description || 'No description provided.'}</p>
        <div className="flex gap-4 text-xs text-slate-400 pt-2">
          {testPlan.environment && <span>Environment: <strong>{testPlan.environment}</strong></span>}
          {testPlan.build && <span>Build: <strong>{testPlan.build}</strong></span>}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-sm text-slate-900 dark:text-white">Execution Runs ({runs.length})</h3>
          <Link to="/test-runs" className="text-xs text-primary-600 hover:underline">All Runs →</Link>
        </div>

        <div className="space-y-2">
          {runs.length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-6">No test runs executed under this plan yet.</p>
          ) : (
            runs.map((r) => (
              <div key={r._id} className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-900 rounded-lg">
                <span className="font-medium text-sm text-slate-800 dark:text-slate-200">{r.name}</span>
                <div className="flex items-center gap-4 text-xs">
                  <span className="text-green-600 font-medium">Passed: {r.passedCases}</span>
                  <span className="text-red-600 font-medium">Failed: {r.failedCases}</span>
                  <span className="badge bg-slate-100">{r.status}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

