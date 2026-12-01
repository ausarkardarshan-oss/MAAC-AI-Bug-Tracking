import { useState, useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CheckSquare, Plus, Search, Calendar, User } from 'lucide-react'
import { format } from 'date-fns'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import EmptyState from '../../components/common/EmptyState'

export default function TestPlansPage() {
  const { currentOrg } = useAuth()
  const [searchParams] = useSearchParams()
  const [showCreateModal, setShowCreateModal] = useState(searchParams.get('create') === 'true')
  const [newPlan, setNewPlan] = useState({ name: '', project: '', description: '', environment: '', build: '' })

  useEffect(() => {
    if (searchParams.get('create') === 'true') {
      setShowCreateModal(true)
    }
  }, [searchParams])

  const { data: projects } = useQuery({
    queryKey: ['projects', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/projects')
      return res.data.data.projects
    },
    enabled: !!currentOrg,
  })

  const { data: plansData, isLoading, refetch } = useQuery({
    queryKey: ['test-plans', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/testing/plans')
      return res.data.data.testPlans
    },
    enabled: !!currentOrg,
  })

  const plans = plansData || []

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      await api.post('/testing/plans', newPlan)
      setShowCreateModal(false)
      setNewPlan({ name: '', project: '', description: '', environment: '', build: '' })
      refetch()
    } catch (err) {
      alert(err.message || 'Failed to create test plan')
    }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Test Plans</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Organize test cycles, target environments, and QA release validation
          </p>
        </div>
        <button onClick={() => setShowCreateModal(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> New Test Plan
        </button>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[...Array(3)].map((_, i) => <div key={i} className="skeleton h-32 rounded-xl" />)}
        </div>
      ) : plans.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title="No test plans found"
          description="Create a test plan to group suites, assign testers, and track verification progress."
          actionLabel="Create Test Plan"
          onAction={() => setShowCreateModal(true)}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {plans.map((p) => (
            <div key={p._id} className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm hover:shadow-md transition-all">
              <div className="flex items-center justify-between mb-2">
                <span className={`badge ${p.status === 'completed' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'}`}>
                  {p.status}
                </span>
                {p.environment && <span className="text-xs text-slate-400 font-mono">{p.environment}</span>}
              </div>
              <h3 className="font-bold text-base text-slate-900 dark:text-white mb-1">
                <Link to={`/test-plans/${p._id}`} className="hover:text-primary-600 transition-colors">
                  {p.name}
                </Link>
              </h3>
              <p className="text-xs text-slate-500 line-clamp-2 mb-4">{p.description || 'No description.'}</p>
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-700/60 text-xs text-slate-400">
                <span>By {p.createdBy?.firstName}</span>
                <Link to={`/test-plans/${p._id}`} className="text-primary-600 font-medium hover:underline">
                  View Plan →
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 max-w-md w-full">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Create Test Plan</h2>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="form-label">Project *</label>
                <select
                  value={newPlan.project}
                  onChange={(e) => setNewPlan({ ...newPlan, project: e.target.value })}
                  className="form-input"
                  required
                >
                  <option value="">Select project...</option>
                  {(projects || []).map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="form-label">Plan Name *</label>
                <input
                  type="text"
                  placeholder="e.g. v2.1 Regression Test Cycle"
                  value={newPlan.name}
                  onChange={(e) => setNewPlan({ ...newPlan, name: e.target.value })}
                  className="form-input"
                  required
                />
              </div>
              <div>
                <label className="form-label">Target Environment</label>
                <input
                  type="text"
                  placeholder="e.g. Staging / US-East"
                  value={newPlan.environment}
                  onChange={(e) => setNewPlan({ ...newPlan, environment: e.target.value })}
                  className="form-input text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setShowCreateModal(false)} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">Create Plan</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

