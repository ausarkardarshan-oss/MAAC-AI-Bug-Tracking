import { useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Plus, ArrowLeft, Bug, Play, CheckCircle } from 'lucide-react'
import api from '../../services/api'
import Badge from '../../components/common/Badge'
import Avatar from '../../components/common/Avatar'

export default function ProjectBacklogPage() {
  const { id } = useParams()

  const { data: project } = useQuery({
    queryKey: ['project', id],
    queryFn: async () => {
      const res = await api.get(`/projects/${id}`)
      return res.data.data.project
    },
  })

  const { data: issuesData } = useQuery({
    queryKey: ['project-backlog', id],
    queryFn: async () => {
      const res = await api.get('/issues', { params: { project: id, status: 'new,triaged', limit: 100 } })
      return res.data.data.issues
    },
  })

  const issues = issuesData || []

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
            <Link to="/projects" className="hover:underline">Projects</Link>
            <span>/</span>
            <Link to={`/projects/${id}`} className="hover:underline">{project?.name}</Link>
            <span>/</span>
            <span>Backlog</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Product Backlog</h1>
        </div>
        <Link to={`/issues/new?project=${id}`} className="btn-primary">
          <Plus className="w-4 h-4" /> Add to Backlog
        </Link>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
          Unplanned & Triaged Items ({issues.length})
        </h3>

        <div className="space-y-2">
          {issues.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">Backlog is empty. All issues are triaged into sprints or completed.</p>
          ) : (
            issues.map((issue) => (
              <div
                key={issue._id}
                onClick={() => window.location.href = `/issues/${issue._id}`}
                className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-900 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs font-bold text-primary-600 dark:text-primary-400">{issue.identifier}</span>
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{issue.title}</span>
                </div>
                <div className="flex items-center gap-3">
                  <Badge type="severity" value={issue.severity} />
                  <Badge type="priority" value={issue.priority} />
                  <Avatar user={issue.assignee} size="sm" />
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

