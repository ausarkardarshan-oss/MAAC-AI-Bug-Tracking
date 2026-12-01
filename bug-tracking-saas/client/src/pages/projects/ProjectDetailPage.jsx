import { useParams, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { FolderKanban, ArrowLeft, Bug, CheckCircle2, Clock, Settings, LayoutGrid, List } from 'lucide-react'
import api from '../../services/api'
import Avatar from '../../components/common/Avatar'
import Badge from '../../components/common/Badge'

export default function ProjectDetailPage() {
  const { id } = useParams()

  const { data: projectData, isLoading, isError, error } = useQuery({
    queryKey: ['project', id],
    queryFn: async () => {
      const res = await api.get(`/projects/${id}`)
      return res.data.data.project
    },
    retry: 1,
  })

  const { data: issuesData } = useQuery({
    queryKey: ['project-issues', id],
    queryFn: async () => {
      const res = await api.get('/issues', { params: { project: id, limit: 10 } })
      return res.data.data.issues
    },
    enabled: !!id,
  })

  const project = projectData
  const issues = issuesData || []

  if (isLoading) {
    return (
      <div className="p-16 text-center flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-slate-500">Loading project details...</p>
      </div>
    )
  }

  if (isError || !project) {
    return (
      <div className="p-16 text-center max-w-md mx-auto space-y-4">
        <div className="w-12 h-12 bg-amber-50 text-amber-600 rounded-full flex items-center justify-center mx-auto">
          <FolderKanban className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Project Not Found</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {error?.message || "The requested project could not be found or you don't have access to it."}
        </p>
        <Link to="/projects" className="btn-primary inline-flex items-center gap-2">
          <ArrowLeft className="w-4 h-4" /> Back to Projects
        </Link>
      </div>
    )
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <Link to="/projects" className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
          <ArrowLeft className="w-4 h-4" /> Back to Projects
        </Link>
        <Link to={`/projects/${id}/settings`} className="btn-secondary text-xs">
          <Settings className="w-3.5 h-3.5" /> Project Settings
        </Link>
      </div>

      {/* Overview Card */}
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="font-mono text-sm font-bold text-primary-600 bg-primary-50 dark:bg-primary-950/50 px-3 py-1 rounded-md border border-primary-200 dark:border-primary-800">
              {project.key}
            </span>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{project.name}</h1>
          </div>
          <div className="flex items-center gap-2">
            <Link to={`/projects/${id}/board`} className="btn-secondary text-xs">
              <LayoutGrid className="w-3.5 h-3.5" /> Kanban Board
            </Link>
            <Link to={`/projects/${id}/backlog`} className="btn-secondary text-xs">
              <List className="w-3.5 h-3.5" /> Backlog
            </Link>
          </div>
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
          {project.description || 'No project description.'}
        </p>

        <div className="flex items-center gap-6 pt-4 border-t border-slate-100 dark:border-slate-700/60 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span>Owner:</span>
            <Avatar user={project.owner} size="sm" />
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {project.owner?.firstName} {project.owner?.lastName}
            </span>
          </div>
          <div>Visibility: <strong className="capitalize">{project.visibility}</strong></div>
          <div>Total Issues: <strong>{project.issueCounter || 0}</strong></div>
        </div>
      </div>

      {/* Recent Issues in Project */}
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-slate-900 dark:text-white text-sm">Recent Issues in {project.name}</h3>
          <Link to={`/issues?project=${project._id}`} className="text-xs text-primary-600 hover:underline">
            View all →
          </Link>
        </div>

        <div className="space-y-2">
          {issues.length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-6">No issues logged yet.</p>
          ) : (
            issues.map((i) => (
              <Link
                key={i._id}
                to={`/issues/${i._id}`}
                className="flex items-center justify-between p-3 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-900/60 transition-colors border border-slate-100 dark:border-slate-700/50"
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs font-bold text-primary-600">{i.identifier}</span>
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{i.title}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge type="status" value={i.status} />
                  <Badge type="severity" value={i.severity} />
                </div>
              </Link>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

