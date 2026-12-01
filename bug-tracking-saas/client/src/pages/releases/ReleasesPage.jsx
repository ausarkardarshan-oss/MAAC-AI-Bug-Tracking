import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Rocket, Plus, ShieldCheck, AlertTriangle } from 'lucide-react'
import { format } from 'date-fns'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'

export default function ReleasesPage() {
  const { currentOrg } = useAuth()
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [newRelease, setNewRelease] = useState({ project: '', name: '', version: '', description: '', plannedDate: '' })

  const { data: projects } = useQuery({
    queryKey: ['projects', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/projects')
      return res.data.data.projects
    },
    enabled: !!currentOrg,
  })

  const { data: releasesData, isLoading, refetch } = useQuery({
    queryKey: ['releases', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/releases')
      return res.data.data.releases
    },
    enabled: !!currentOrg,
  })

  const releases = releasesData || []

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      await api.post('/releases', newRelease)
      setShowCreateModal(false)
      setNewRelease({ project: '', name: '', version: '', description: '', plannedDate: '' })
      refetch()
    } catch (err) {
      alert(err.message || 'Failed to create release')
    }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Releases & Deployments</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Enforce QA release gates, defect blockers, and auditable production promotions
          </p>
        </div>
        <button onClick={() => setShowCreateModal(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> Plan Release
        </button>
      </div>

      <div className="space-y-4">
        {isLoading ? (
          <div className="space-y-3">
            {[...Array(3)].map((_, i) => <div key={i} className="skeleton h-24 rounded-xl" />)}
          </div>
        ) : releases.length === 0 ? (
          <div className="p-12 text-center bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
            <Rocket className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="text-sm text-slate-500 mb-4">No releases planned or deployed yet.</p>
            <button onClick={() => setShowCreateModal(true)} className="btn-primary inline-flex">Plan First Release</button>
          </div>
        ) : (
          releases.map((rel) => (
            <div key={rel._id} className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm hover:shadow-md transition-all flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className={`badge ${rel.status === 'deployed' ? 'bg-green-100 text-green-800' : rel.status === 'ready_for_release' ? 'bg-cyan-100 text-cyan-800' : 'bg-slate-100 text-slate-700'}`}>
                    {rel.status?.replace(/_/g, ' ')}
                  </span>
                  <span className="font-mono text-xs font-bold text-primary-600 bg-primary-50 px-2 py-0.5 rounded">
                    v{rel.version}
                  </span>
                  <h3 className="font-bold text-base text-slate-900 dark:text-white">
                    <Link to={`/releases/${rel._id}`} className="hover:text-primary-600">
                      {rel.name}
                    </Link>
                  </h3>
                </div>
                <p className="text-xs text-slate-500 line-clamp-1">{rel.description || 'No release description.'}</p>
                <div className="flex gap-4 text-xs text-slate-400 mt-2">
                  <span>Planned: {rel.plannedDate ? format(new Date(rel.plannedDate), 'MMM d, yyyy') : 'TBD'}</span>
                  <span>Project: {rel.project?.name}</span>
                </div>
              </div>

              <div>
                <Link to={`/releases/${rel._id}`} className="btn-secondary text-xs">
                  Inspect Gates & Approvals →
                </Link>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 max-w-md w-full">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Plan Release</h2>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="form-label">Project *</label>
                <select
                  value={newRelease.project}
                  onChange={(e) => setNewRelease({ ...newRelease, project: e.target.value })}
                  className="form-input"
                  required
                >
                  <option value="">Select project...</option>
                  {(projects || []).map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="form-label">Release Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Q4 Platform Stabilization"
                  value={newRelease.name}
                  onChange={(e) => setNewRelease({ ...newRelease, name: e.target.value })}
                  className="form-input"
                  required
                />
              </div>
              <div>
                <label className="form-label">Version * (Semantic)</label>
                <input
                  type="text"
                  placeholder="e.g. 1.4.0"
                  value={newRelease.version}
                  onChange={(e) => setNewRelease({ ...newRelease, version: e.target.value })}
                  className="form-input font-mono"
                  required
                />
              </div>
              <div>
                <label className="form-label">Planned Date</label>
                <input
                  type="date"
                  value={newRelease.plannedDate}
                  onChange={(e) => setNewRelease({ ...newRelease, plannedDate: e.target.value })}
                  className="form-input text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setShowCreateModal(false)} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">Create Release</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

