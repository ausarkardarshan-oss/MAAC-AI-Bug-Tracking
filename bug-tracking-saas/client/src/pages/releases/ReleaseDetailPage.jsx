import { useParams, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Rocket, ShieldCheck, CheckCircle2, XCircle, AlertTriangle, Play } from 'lucide-react'
import api from '../../services/api'
import toast from 'react-hot-toast'

export default function ReleaseDetailPage() {
  const { id } = useParams()
  const queryClient = useQueryClient()

  const { data: releaseData, isLoading, isError, error } = useQuery({
    queryKey: ['release', id],
    queryFn: async () => {
      const res = await api.get(`/releases/${id}`)
      return res.data.data.release
    },
    retry: 1,
  })

  // Evaluate gates mutation
  const evalMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post(`/releases/${id}/evaluate`)
      return res.data
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['release', id] })
      if (data.data.canPromote) {
        toast.success('All mandatory gates passed! Ready for approval.')
      } else {
        toast.error(`Gates failed: ${data.data.blockers?.length || 0} critical defects open.`)
      }
    },
    onError: (err) => toast.error(err.message || 'Evaluation failed'),
  })

  // Approve mutation
  const approveMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post(`/releases/${id}/approve`, { comment: 'Approved by release manager' })
      return res.data
    },
    onSuccess: () => {
      toast.success('Release approved!')
      queryClient.invalidateQueries({ queryKey: ['release', id] })
    },
    onError: (err) => toast.error(err.message || 'Approval blocked'),
  })

  // Deploy mutation
  const deployMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post(`/releases/${id}/deploy`)
      return res.data
    },
    onSuccess: () => {
      toast.success('Release successfully deployed to production!')
      queryClient.invalidateQueries({ queryKey: ['release', id] })
    },
    onError: (err) => toast.error(err.message || 'Deployment failed'),
  })

  if (isLoading) {
    return (
      <div className="p-16 text-center flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-slate-500">Loading release details...</p>
      </div>
    )
  }

  if (isError || !releaseData) {
    return (
      <div className="p-16 text-center max-w-md mx-auto space-y-4">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Release Not Found</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {error?.message || "The requested release could not be found."}
        </p>
        <Link to="/releases" className="btn-primary inline-flex items-center gap-2">
          <ArrowLeft className="w-4 h-4" /> Back to Releases
        </Link>
      </div>
    )
  }

  const release = releaseData

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <Link to="/releases" className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="w-4 h-4" /> Back to Releases
      </Link>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="font-mono text-sm font-bold text-primary-600 bg-primary-50 px-2.5 py-1 rounded">
              v{release.version}
            </span>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{release.name}</h1>
            <span className="badge bg-slate-100">{release.status?.replace(/_/g, ' ')}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => evalMutation.mutate()}
              disabled={evalMutation.isPending}
              className="btn-secondary text-xs"
            >
              <Play className="w-3.5 h-3.5" /> Evaluate Gates
            </button>
            {release.status === 'ready_for_release' && (
              <button
                onClick={() => approveMutation.mutate()}
                disabled={approveMutation.isPending}
                className="btn-primary text-xs"
              >
                <ShieldCheck className="w-3.5 h-3.5" /> Approve Release
              </button>
            )}
            {release.status === 'approved' && (
              <button
                onClick={() => deployMutation.mutate()}
                disabled={deployMutation.isPending}
                className="btn-primary bg-green-600 hover:bg-green-700 text-xs"
              >
                <Rocket className="w-3.5 h-3.5" /> Deploy to Production
              </button>
            )}
          </div>
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-400">{release.description || 'No description.'}</p>
      </div>

      {/* Quality Release Gates Card */}
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 space-y-4">
        <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-primary-600" /> Mandatory Release Gates
        </h3>

        <div className="space-y-3">
          {(release.gates || []).map((gate, idx) => (
            <div key={idx} className="flex items-center justify-between p-4 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                {gate.status === 'passed' ? (
                  <CheckCircle2 className="w-5 h-5 text-green-500" />
                ) : gate.status === 'failed' ? (
                  <XCircle className="w-5 h-5 text-red-500" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-500" />
                )}
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">{gate.name}</div>
                  <div className="text-xs text-slate-500">{gate.notes || 'Pending automated validation'}</div>
                </div>
              </div>
              <span className={`badge ${gate.status === 'passed' ? 'bg-green-100 text-green-800' : gate.status === 'failed' ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-700'}`}>
                {gate.status}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

