import { useState, useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { FolderKanban, Plus, Search, Bug, CheckCircle, Clock, Archive } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import Avatar from '../../components/common/Avatar'
import EmptyState from '../../components/common/EmptyState'

export default function ProjectsPage() {
  const { currentOrg, isOrgAdmin } = useAuth()
  const [searchParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [showCreateModal, setShowCreateModal] = useState(searchParams.get('create') === 'true')
  const [newProject, setNewProject] = useState({ name: '', key: '', description: '', visibility: 'private' })
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (searchParams.get('create') === 'true') {
      setShowCreateModal(true)
    }
  }, [searchParams])

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['projects', currentOrg?._id, search],
    queryFn: async () => {
      const res = await api.get('/projects', { params: { search, limit: 50 } })
      return res.data.data.projects
    },
    enabled: !!currentOrg,
  })

  const projects = data || []

  const handleCreate = async (e) => {
    e.preventDefault()
    if (!newProject.name || !newProject.key) return
    setIsSubmitting(true)
    try {
      await api.post('/projects', newProject)
      setShowCreateModal(false)
      setNewProject({ name: '', key: '', description: '', visibility: 'private' })
      refetch()
    } catch (err) {
      alert(err.message || 'Failed to create project')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Projects</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage your software products, sprints, defect backlogs, and workflows
          </p>
        </div>
        {isOrgAdmin && (
          <button onClick={() => setShowCreateModal(true)} className="btn-primary shrink-0">
            <Plus className="w-4 h-4" /> New Project
          </button>
        )}
      </div>

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          placeholder="Search projects..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="form-input pl-9"
        />
      </div>

      {/* Projects Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="metric-card animate-pulse">
              <div className="skeleton h-6 w-32 mb-2" />
              <div className="skeleton h-4 w-48 mb-4" />
              <div className="skeleton h-4 w-20" />
            </div>
          ))}
        </div>
      ) : projects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="No projects found"
          description={search ? 'No projects match your query.' : 'Create your first project to organize issues, sprints, and test plans.'}
          actionLabel={isOrgAdmin ? 'Create Project' : null}
          onAction={() => setShowCreateModal(true)}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {projects.map((project) => (
            <div
              key={project._id}
              className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm hover:shadow-md transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="font-mono text-xs font-bold text-primary-600 dark:text-primary-400 bg-primary-50 dark:bg-primary-950/40 px-2 py-0.5 rounded border border-primary-200 dark:border-primary-800">
                    {project.key}
                  </span>
                  <span className="text-xs text-slate-400 capitalize">{project.visibility}</span>
                </div>
                <h3 className="font-bold text-slate-900 dark:text-white text-base mb-1">
                  <Link to={`/projects/${project._id}`} className="hover:text-primary-600 transition-colors">
                    {project.name}
                  </Link>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 mb-4">
                  {project.description || 'No description provided.'}
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs text-slate-500 py-3 border-t border-slate-100 dark:border-slate-700/60 mb-3">
                  <span className="flex items-center gap-1">
                    <Bug className="w-3.5 h-3.5 text-red-500" />
                    <strong>{project.openIssueCount || 0}</strong> Open
                  </span>
                  <span>
                    Total: <strong>{project.issueCount || 0}</strong>
                  </span>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <div className="flex items-center gap-2">
                    <Avatar user={project.owner} size="sm" />
                    <span className="text-xs text-slate-600 dark:text-slate-400">
                      {project.owner?.firstName}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link to={`/projects/${project._id}/board`} className="text-xs text-primary-600 dark:text-primary-400 font-medium hover:underline">
                      Board
                    </Link>
                    <span className="text-slate-300">·</span>
                    <Link to={`/projects/${project._id}/backlog`} className="text-xs text-primary-600 dark:text-primary-400 font-medium hover:underline">
                      Backlog
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Project Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 max-w-md w-full shadow-2xl">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Create New Project</h2>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="form-label">Project Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Core Web Platform"
                  value={newProject.name}
                  onChange={(e) => {
                    const name = e.target.value
                    const key = name.split(' ').map((w) => w[0]).join('').toUpperCase().slice(0, 4)
                    setNewProject({ ...newProject, name, key: newProject.key || key })
                  }}
                  className="form-input"
                  required
                />
              </div>

              <div>
                <label className="form-label">Project Key * (Prefix for issues like BUG-001)</label>
                <input
                  type="text"
                  placeholder="e.g. CORE"
                  value={newProject.key}
                  onChange={(e) => setNewProject({ ...newProject, key: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) })}
                  className="form-input font-mono"
                  required
                />
              </div>

              <div>
                <label className="form-label">Description</label>
                <textarea
                  rows={3}
                  placeholder="What is this project about?"
                  value={newProject.description}
                  onChange={(e) => setNewProject({ ...newProject, description: e.target.value })}
                  className="form-input text-sm"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3">
                <button type="button" onClick={() => setShowCreateModal(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="btn-primary">
                  {isSubmitting ? 'Creating...' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

