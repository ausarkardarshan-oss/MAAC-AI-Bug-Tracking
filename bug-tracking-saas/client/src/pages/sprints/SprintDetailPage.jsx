import { useParams, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Play, CheckCircle, Bug } from 'lucide-react'
import api from '../../services/api'
import Badge from '../../components/common/Badge'
import Avatar from '../../components/common/Avatar'
import toast from 'react-hot-toast'

export default function SprintDetailPage() {
  const { id } = useParams()
  const queryClient = useQueryClient()

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['sprint', id],
    queryFn: async () => {
      const res = await api.get(`/sprints/${id}`)
      return res.data.data
    },
    retry: 1,
  })

  const startMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post(`/sprints/${id}/start`)
      return res.data
    },
    onSuccess: () => {
      toast.success('Sprint started!')
      queryClient.invalidateQueries({ queryKey: ['sprint', id] })
    },
    onError: (err) => toast.error(err.message || 'Cannot start sprint'),
  })

  const closeMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post(`/sprints/${id}/close`, { moveUnfinishedTo: 'backlog' })
      return res.data
    },
    onSuccess: () => {
      toast.success('Sprint closed!')
      queryClient.invalidateQueries({ queryKey: ['sprint', id] })
    },
    onError: (err) => toast.error(err.message || 'Cannot close sprint'),
  })

  if (isLoading) {
    return (
      <div className="p-16 text-center flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-slate-500">Loading sprint details...</p>
      </div>
    )
  }

  if (isError || !data) {
    return (
      <div className="p-16 text-center max-w-md mx-auto space-y-4">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Sprint Not Found</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {error?.message || "The requested sprint could not be found."}
        </p>
        <Link to="/sprints" className="btn-primary inline-flex items-center gap-2">
          <ArrowLeft className="w-4 h-4" /> Back to Sprints
        </Link>
      </div>
    )
  }

  const { sprint, issues = [] } = data

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <Link to="/sprints" className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="w-4 h-4" /> Back to Sprints
        </Link>
        <div className="flex items-center gap-2">
          {sprint.status === 'planning' && (
            <button onClick={() => startMutation.mutate()} disabled={startMutation.isPending} className="btn-primary">
              <Play className="w-4 h-4" /> Start Sprint
            </button>
          )}
          {sprint.status === 'active' && (
            <button onClick={() => closeMutation.mutate()} disabled={closeMutation.isPending} className="btn-secondary text-green-600 border-green-200">
              <CheckCircle className="w-4 h-4" /> Complete Sprint
            </button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 space-y-3">
        <div className="flex items-center gap-3">
          <span className="badge bg-primary-100 text-primary-800">{sprint.status}</span>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{sprint.name}</h1>
        </div>
        {sprint.goal && <p className="text-sm text-slate-600 dark:text-slate-400">Goal: {sprint.goal}</p>}
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white mb-4">Sprint Issues ({issues.length})</h3>
        <div className="space-y-2">
          {issues.length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-6">No issues assigned to this sprint yet.</p>
          ) : (
            issues.map((i) => (
              <Link
                key={i._id}
                to={`/issues/${i._id}`}
                className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs font-bold text-primary-600">{i.identifier}</span>
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{i.title}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge type="status" value={i.status} />
                  <Badge type="severity" value={i.severity} />
                  <Avatar user={i.assignee} size="sm" />
                </div>
              </Link>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

