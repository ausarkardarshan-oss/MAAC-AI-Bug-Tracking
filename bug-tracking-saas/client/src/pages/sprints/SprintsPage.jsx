import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Play, Plus, CheckCircle, Calendar, Flag, Clock } from 'lucide-react'
import { format } from 'date-fns'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import toast from 'react-hot-toast'

export default function SprintsPage() {
  const { currentOrg } = useAuth()
  const queryClient = useQueryClient()
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [newSprint, setNewSprint] = useState({ name: '', project: '', goal: '', startDate: '', endDate: '' })

  const { data: projects } = useQuery({
    queryKey: ['projects', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/projects')
      return res.data.data.projects
    },
    enabled: !!currentOrg,
  })

  const { data: sprintsData, isLoading } = useQuery({
    queryKey: ['sprints', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/sprints')
      return res.data.data.sprints
    },
    enabled: !!currentOrg,
  })

  const createMutation = useMutation({
    mutationFn: async (payload) => {
      const res = await api.post('/sprints', payload)
      return res.data
    },
    onSuccess: () => {
      toast.success('Sprint created')
      setShowCreateModal(false)
      setNewSprint({ name: '', project: '', goal: '', startDate: '', endDate: '' })
      queryClient.invalidateQueries({ queryKey: ['sprints', currentOrg?._id] })
    },
    onError: (err) => toast.error(err.message || 'Failed to create sprint'),
  })

  const sprints = sprintsData || []

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Agile Sprints</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Sprint iteration planning, burndown tracking, and velocity analytics
          </p>
        </div>
        <button onClick={() => setShowCreateModal(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> New Sprint
        </button>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {[...Array(3)].map((_, i) => <div key={i} className="skeleton h-24 rounded-xl" />)}
        </div>
      ) : sprints.length === 0 ? (
        <div className="text-center py-12 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
          <Flag className="w-10 h-10 text-slate-300 mx-auto mb-2" />
          <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">No active or planned sprints</h3>
          <p className="text-xs text-slate-400 mt-1 mb-4">Start your agile cycle by creating a 2-week sprint.</p>
          <button onClick={() => setShowCreateModal(true)} className="btn-primary inline-flex">Create Sprint</button>
        </div>
      ) : (
        <div className="space-y-4">
          {sprints.map((sprint) => (
            <div
              key={sprint._id}
              className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm hover:shadow-md transition-all flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className={`badge ${sprint.status === 'active' ? 'bg-green-100 text-green-800' : sprint.status === 'completed' ? 'bg-slate-100 text-slate-700' : 'bg-blue-100 text-blue-800'}`}>
                    {sprint.status}
                  </span>
                  <h3 className="font-bold text-base text-slate-900 dark:text-white">
                    <Link to={`/sprints/${sprint._id}`} className="hover:text-primary-600 transition-colors">
                      {sprint.name}
                    </Link>
                  </h3>
                </div>
                {sprint.goal && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Goal: {sprint.goal}</p>
                )}
                <div className="flex items-center gap-4 text-xs text-slate-400 mt-2">
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    {sprint.startDate ? format(new Date(sprint.startDate), 'MMM d') : 'Unscheduled'} – {sprint.endDate ? format(new Date(sprint.endDate), 'MMM d, yyyy') : 'Unscheduled'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-6">
                <div className="text-right">
                  <div className="text-xs text-slate-400">Issues</div>
                  <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                    {sprint.completedCount || 0} / {sprint.issueCount || 0}
                  </div>
                </div>
                <Link to={`/sprints/${sprint._id}`} className="btn-secondary text-xs">
                  View Sprint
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
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Plan New Sprint</h2>
            <form onSubmit={(e) => { e.preventDefault(); createMutation.mutate(newSprint); }} className="space-y-4">
              <div>
                <label className="form-label">Project *</label>
                <select
                  value={newSprint.project}
                  onChange={(e) => setNewSprint({ ...newSprint, project: e.target.value })}
                  className="form-input"
                  required
                >
                  <option value="">Select project...</option>
                  {(projects || []).map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="form-label">Sprint Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Sprint 12 - Bug Squashing"
                  value={newSprint.name}
                  onChange={(e) => setNewSprint({ ...newSprint, name: e.target.value })}
                  className="form-input"
                  required
                />
              </div>
              <div>
                <label className="form-label">Sprint Goal</label>
                <input
                  type="text"
                  placeholder="e.g. Resolve all P0 defects for release v1.4"
                  value={newSprint.goal}
                  onChange={(e) => setNewSprint({ ...newSprint, goal: e.target.value })}
                  className="form-input text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="form-label">Start Date</label>
                  <input
                    type="date"
                    value={newSprint.startDate}
                    onChange={(e) => setNewSprint({ ...newSprint, startDate: e.target.value })}
                    className="form-input text-xs"
                  />
                </div>
                <div>
                  <label className="form-label">End Date</label>
                  <input
                    type="date"
                    value={newSprint.endDate}
                    onChange={(e) => setNewSprint({ ...newSprint, endDate: e.target.value })}
                    className="form-input text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setShowCreateModal(false)} className="btn-secondary">Cancel</button>
                <button type="submit" disabled={createMutation.isPending} className="btn-primary">Create Sprint</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

