import { useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, ArrowLeft, Bug, AlertCircle, CheckCircle2, Clock } from 'lucide-react'
import api from '../../services/api'
import Badge from '../../components/common/Badge'
import Avatar from '../../components/common/Avatar'
import toast from 'react-hot-toast'

const COLUMNS = [
  { id: 'new', title: 'New', color: 'border-t-slate-400' },
  { id: 'triaged', title: 'Triaged', color: 'border-t-purple-500' },
  { id: 'assigned', title: 'Assigned', color: 'border-t-blue-500' },
  { id: 'in_progress', title: 'In Progress', color: 'border-t-indigo-500' },
  { id: 'ready_for_qa', title: 'Ready for QA', color: 'border-t-teal-500' },
  { id: 'resolved', title: 'Resolved', color: 'border-t-green-500' },
  { id: 'closed', title: 'Closed', color: 'border-t-slate-600' },
]

export default function ProjectBoardPage() {
  const { id } = useParams()
  const queryClient = useQueryClient()

  // Project details
  const { data: project } = useQuery({
    queryKey: ['project', id],
    queryFn: async () => {
      const res = await api.get(`/projects/${id}`)
      return res.data.data.project
    },
  })

  // Project issues
  const { data: issuesData, isLoading } = useQuery({
    queryKey: ['project-issues', id],
    queryFn: async () => {
      const res = await api.get('/issues', { params: { project: id, limit: 100 } })
      return res.data.data.issues
    },
  })

  // Fast drag & drop transition mutation
  const moveMutation = useMutation({
    mutationFn: async ({ issueId, newStatus }) => {
      const res = await api.post(`/issues/${issueId}/transitions`, { status: newStatus })
      return res.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project-issues', id] })
      toast.success('Issue moved')
    },
    onError: (err) => {
      toast.error(err.message || 'Invalid transition for this issue workflow')
    },
  })

  const issues = issuesData || []

  const handleDragStart = (e, issueId) => {
    e.dataTransfer.setData('text/plain', issueId)
  }

  const handleDrop = (e, targetStatus) => {
    e.preventDefault()
    const issueId = e.dataTransfer.getData('text/plain')
    if (issueId) {
      moveMutation.mutate({ issueId, newStatus: targetStatus })
    }
  }

  const handleDragOver = (e) => {
    e.preventDefault()
  }

  return (
    <div className="p-6 max-w-full space-y-6">
      {/* Board Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
            <Link to="/projects" className="hover:underline">Projects</Link>
            <span>/</span>
            <Link to={`/projects/${id}`} className="hover:underline">{project?.name}</Link>
            <span>/</span>
            <span>Board</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            {project?.name} Kanban Board
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <Link to={`/issues/new?project=${id}`} className="btn-primary">
            <Plus className="w-4 h-4" /> Add Issue
          </Link>
        </div>
      </div>

      {/* Kanban Board Columns */}
      <div className="flex gap-4 overflow-x-auto pb-6 min-h-[calc(100vh-220px)]">
        {COLUMNS.map((col) => {
          const colIssues = issues.filter((i) => i.status === col.id)
          return (
            <div
              key={col.id}
              onDragOver={handleDragOver}
              onDrop={(e) => handleDrop(e, col.id)}
              className={`w-72 shrink-0 bg-slate-100/70 dark:bg-slate-900/40 rounded-xl p-3 border border-slate-200 dark:border-slate-800 border-t-4 ${col.color} flex flex-col`}
            >
              <div className="flex items-center justify-between px-1 mb-3">
                <span className="font-semibold text-xs uppercase text-slate-700 dark:text-slate-300">
                  {col.title}
                </span>
                <span className="text-xs font-mono font-medium bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-2 py-0.5 rounded-full">
                  {colIssues.length}
                </span>
              </div>

              {/* Cards List */}
              <div className="space-y-2.5 flex-1 overflow-y-auto pr-1">
                {colIssues.map((issue) => (
                  <div
                    key={issue._id}
                    draggable
                    onDragStart={(e) => handleDragStart(e, issue._id)}
                    onClick={() => window.location.href = `/issues/${issue._id}`}
                    className="bg-white dark:bg-slate-800 rounded-lg p-3.5 border border-slate-200 dark:border-slate-700 shadow-xs hover:shadow-md transition-all cursor-grab active:cursor-grabbing group"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-mono text-xs font-bold text-primary-600 dark:text-primary-400">
                        {issue.identifier}
                      </span>
                      <Badge type="severity" value={issue.severity} />
                    </div>

                    <p className="text-xs font-medium text-slate-800 dark:text-slate-200 line-clamp-2 mb-3 group-hover:text-primary-600 transition-colors">
                      {issue.title}
                    </p>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-700/60">
                      <Badge type="priority" value={issue.priority} />
                      <Avatar user={issue.assignee} size="sm" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

