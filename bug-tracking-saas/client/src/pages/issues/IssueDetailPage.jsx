import { useState } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Bug, ArrowLeft, Send, Sparkles, Paperclip, Clock, CheckCircle2,
  AlertTriangle, User, Calendar, Tag, Shield, MessageSquare, History, FileText, Loader2, Flag,
  FlaskConical, RotateCw
} from 'lucide-react'
import { format } from 'date-fns'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { rerunJob } from '../../services/labApi'
import { useAuth } from '../../context/AuthContext'
import Badge from '../../components/common/Badge'
import Avatar from '../../components/common/Avatar'
import AIFixAssistant from '../../components/issues/AIFixAssistant'

export default function IssueDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user, currentOrg, memberRole } = useAuth()
  const queryClient = useQueryClient()

  const [activeTab, setActiveTab] = useState('comments') // comments | history | attachments
  const [newComment, setNewComment] = useState('')
  const [isInternalComment, setIsInternalComment] = useState(false)
  const [resolutionReason, setResolutionReason] = useState('')
  const [transitioningTo, setTransitioningTo] = useState(null)

  // Fetch Issue Details
  const { data: issueData, isLoading } = useQuery({
    queryKey: ['issue', id],
    queryFn: async () => {
      const res = await api.get(`/issues/${id}`)
      return res.data.data.issue
    },
  })

  // Fetch Comments
  const { data: commentsData } = useQuery({
    queryKey: ['comments', id],
    queryFn: async () => {
      const res = await api.get(`/issues/${id}/comments`)
      return res.data.data.comments
    },
  })

  // Fetch History
  const { data: historyData } = useQuery({
    queryKey: ['history', id],
    queryFn: async () => {
      const res = await api.get(`/issues/${id}/history`)
      return res.data.data.history
    },
    enabled: activeTab === 'history',
  })

  // Fetch Attachments
  const { data: attachmentsData } = useQuery({
    queryKey: ['attachments', id],
    queryFn: async () => {
      const res = await api.get(`/issues/${id}/attachments`)
      return res.data.data.attachments
    },
    enabled: activeTab === 'attachments',
  })

  // Status transition mutation
  const transitionMutation = useMutation({
    mutationFn: async ({ status, comment, resolutionReason }) => {
      const res = await api.post(`/issues/${id}/transitions`, { status, comment, resolutionReason })
      return res.data
    },
    onSuccess: () => {
      toast.success('Status updated!')
      queryClient.invalidateQueries({ queryKey: ['issue', id] })
      queryClient.invalidateQueries({ queryKey: ['comments', id] })
      queryClient.invalidateQueries({ queryKey: ['history', id] })
      setTransitioningTo(null)
      setResolutionReason('')
    },
    onError: (err) => {
      toast.error(err.message || 'Transition failed')
    },
  })

  // Add Comment mutation
  const commentMutation = useMutation({
    mutationFn: async ({ body, isInternal }) => {
      const res = await api.post(`/issues/${id}/comments`, { body, isInternal })
      return res.data
    },
    onSuccess: () => {
      setNewComment('')
      toast.success('Comment added')
      queryClient.invalidateQueries({ queryKey: ['comments', id] })
      queryClient.invalidateQueries({ queryKey: ['history', id] })
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to add comment')
    },
  })

  // QA Retest in Lab mutation
  const retestMutation = useMutation({
    mutationFn: async (labJobId) => {
      const res = await rerunJob(labJobId)
      return res.data.data.job
    },
    onSuccess: (newJob) => {
      toast.success('Automated QA retest started!')
      if (newJob?._id) navigate(`/lab/jobs/${newJob._id}`)
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to start QA retest')
    },
  })

  // AI Suggestion mutation
  const aiSuggestMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post(`/ai/issues/${id}/suggest`)
      return res.data.data
    },
    onSuccess: (data) => {
      if (!data.configured) {
        toast(data.message, { icon: 'ℹ️' })
      } else {
        toast.success('AI recommendations generated!')
      }
    },
    onError: (err) => {
      toast.error(err.message || 'AI request failed')
    },
  })

  const issue = issueData
  const comments = commentsData || []
  const history = historyData || []
  const attachments = attachmentsData || []

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-primary-500" />
      </div>
    )
  }

  if (!issue) {
    return (
      <div className="p-6 text-center">
        <p className="text-slate-500">Issue not found</p>
        <Link to="/issues" className="btn-primary mt-4 inline-flex">Back to Issues</Link>
      </div>
    )
  }

  const allowedNextStatuses = {
    intake: ['new'],
    new: ['triaged', 'assigned', 'closed'],
    triaged: ['assigned', 'investigation', 'closed'],
    assigned: ['in_progress', 'investigation', 'closed'],
    in_progress: ['in_review', 'assigned', 'investigation'],
    in_review: ['in_progress', 'ready_for_qa', 'investigation'],
    ready_for_qa: ['verified', 'in_progress'],
    verified: ['resolved', 'ready_for_qa'],
    resolved: ['closed', 'reopened'],
    closed: ['reopened'],
    reopened: ['assigned', 'investigation', 'in_progress'],
    investigation: ['assigned', 'in_progress', 'closed'],
  }[issue.status] || []

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Back button & Actions */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <Link to="/issues" className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
          <ArrowLeft className="w-4 h-4" /> Back to Issues
        </Link>
        <div className="flex items-center gap-2 flex-wrap">
          {issue.labJob && (
            <>
              <Link
                to={`/lab/jobs/${issue.labJob._id}`}
                className="btn-secondary text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800"
              >
                <FlaskConical className="w-4 h-4" /> View Lab Run
              </Link>
              <button
                onClick={() => retestMutation.mutate(issue.labJob._id)}
                disabled={retestMutation.isPending}
                className="btn-primary"
              >
                {retestMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />}
                Retest in Lab
              </button>
            </>
          )}
          <button
            onClick={() => aiSuggestMutation.mutate()}
            disabled={aiSuggestMutation.isPending}
            className="btn-secondary text-primary-600 dark:text-primary-400 border-primary-200 dark:border-primary-800"
          >
            {aiSuggestMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            AI Triage Assist
          </button>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Details, Reproduction, Tabs */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 space-y-4">
            <div className="flex items-center gap-3">
              <span className="font-mono text-sm font-bold text-primary-600 dark:text-primary-400 bg-primary-50 dark:bg-primary-950/50 px-2.5 py-1 rounded-md border border-primary-200 dark:border-primary-800">
                {issue.identifier}
              </span>
              <span className="text-xs uppercase font-semibold text-slate-400 tracking-wider">
                {issue.type}
              </span>
              {issue.isConfidential && (
                <span className="badge bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400 flex items-center gap-1">
                  <Shield className="w-3 h-3" /> Confidential
                </span>
              )}
            </div>

            <h1 className="text-xl font-bold text-slate-900 dark:text-white leading-tight">
              {issue.title}
            </h1>

            {issue.description && (
              <div className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap pt-2 border-t border-slate-100 dark:border-slate-700/60">
                {issue.description}
              </div>
            )}

            {/* QA Reproduction Steps */}
            {(issue.stepsToReproduce || issue.expectedResult || issue.actualResult) && (
              <div className="pt-4 border-t border-slate-100 dark:border-slate-700/60 space-y-3">
                <h3 className="text-xs font-semibold uppercase text-slate-400 tracking-wider">Reproduction Details</h3>
                {issue.stepsToReproduce && (
                  <div>
                    <span className="text-xs font-semibold text-slate-500">Steps to Reproduce:</span>
                    <pre className="mt-1 p-3 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 rounded-lg whitespace-pre-wrap font-mono">
                      {issue.stepsToReproduce}
                    </pre>
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {issue.expectedResult && (
                    <div className="p-3 bg-green-50/50 dark:bg-green-950/20 border border-green-200/50 dark:border-green-900/40 rounded-lg">
                      <span className="font-semibold text-green-700 dark:text-green-400">Expected Result:</span>
                      <p className="mt-1 text-slate-700 dark:text-slate-300">{issue.expectedResult}</p>
                    </div>
                  )}
                  {issue.actualResult && (
                    <div className="p-3 bg-red-50/50 dark:bg-red-950/20 border border-red-200/50 dark:border-red-900/40 rounded-lg">
                      <span className="font-semibold text-red-700 dark:text-red-400">Actual Result:</span>
                      <p className="mt-1 text-slate-700 dark:text-slate-300">{issue.actualResult}</p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* AI Fix Assistant (bugs and security issues) */}
          <AIFixAssistant issueId={issue._id} issueType={issue.type} />

          {/* Tabs: Comments, History, Attachments */}
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
            <div className="flex border-b border-slate-200 dark:border-slate-700">
              <button
                onClick={() => setActiveTab('comments')}
                className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 transition-colors ${
                  activeTab === 'comments'
                    ? 'border-primary-600 text-primary-600 dark:text-primary-400'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                <MessageSquare className="w-4 h-4" /> Comments ({comments.length})
              </button>
              <button
                onClick={() => setActiveTab('history')}
                className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 transition-colors ${
                  activeTab === 'history'
                    ? 'border-primary-600 text-primary-600 dark:text-primary-400'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                <History className="w-4 h-4" /> Activity
              </button>
              <button
                onClick={() => setActiveTab('attachments')}
                className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 transition-colors ${
                  activeTab === 'attachments'
                    ? 'border-primary-600 text-primary-600 dark:text-primary-400'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                <Paperclip className="w-4 h-4" /> Attachments
              </button>
            </div>

            <div className="p-5">
              {activeTab === 'comments' && (
                <div className="space-y-4">
                  {/* Comments list */}
                  <div className="space-y-3">
                    {comments.length === 0 ? (
                      <p className="text-sm text-slate-400 text-center py-6">No comments yet. Start the discussion below.</p>
                    ) : (
                      comments.map((c) => (
                        <div
                          key={c._id}
                          className={`p-4 rounded-lg border text-sm ${
                            c.isInternal
                              ? 'bg-amber-50/40 dark:bg-amber-950/20 border-amber-200/60 dark:border-amber-900/40'
                              : 'bg-slate-50 dark:bg-slate-900/40 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <Avatar user={c.author} size="sm" />
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {c.author?.firstName} {c.author?.lastName}
                              </span>
                              {c.isInternal && (
                                <span className="badge bg-amber-100 text-amber-800 text-xs">Internal Only</span>
                              )}
                            </div>
                            <span className="text-xs text-slate-400">
                              {format(new Date(c.createdAt), 'MMM d, h:mm a')}
                            </span>
                          </div>
                          <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{c.body}</p>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Add comment box */}
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-700 space-y-3">
                    <textarea
                      value={newComment}
                      onChange={(e) => setNewComment(e.target.value)}
                      placeholder="Add a comment or mention @team..."
                      rows={3}
                      className="form-input text-sm"
                    />
                    <div className="flex items-center justify-between">
                      {memberRole !== 'customer' && (
                        <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={isInternalComment}
                            onChange={(e) => setIsInternalComment(e.target.checked)}
                            className="rounded text-amber-600"
                          />
                          Internal comment (Hidden from customer portal)
                        </label>
                      )}
                      <button
                        onClick={() => commentMutation.mutate({ body: newComment, isInternal: isInternalComment })}
                        disabled={!newComment.trim() || commentMutation.isPending}
                        className="btn-primary"
                      >
                        {commentMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                        Post Comment
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'history' && (
                <div className="space-y-3">
                  {history.length === 0 ? (
                    <p className="text-sm text-slate-400 text-center py-6">No activity history recorded yet.</p>
                  ) : (
                    history.map((h) => (
                      <div key={h._id} className="flex items-start gap-3 text-xs border-b border-slate-100 dark:border-slate-700/50 pb-2.5 last:border-0">
                        <Avatar user={h.actor} size="sm" />
                        <div className="flex-1">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {h.actor?.firstName} {h.actor?.lastName}
                          </span>{' '}
                          <span className="text-slate-500">
                            {h.action?.replace(/_/g, ' ')}
                          </span>
                          {h.changes?.map((ch, idx) => (
                            <div key={idx} className="text-slate-500 mt-0.5">
                              {ch.field}: <span className="line-through">{String(ch.oldValue || 'none')}</span> → <span className="font-medium text-slate-700 dark:text-slate-300">{String(ch.newValue)}</span>
                            </div>
                          ))}
                        </div>
                        <span className="text-slate-400 shrink-0">
                          {format(new Date(h.createdAt), 'MMM d, h:mm a')}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === 'attachments' && (
                <div className="space-y-3">
                  {attachments.length === 0 ? (
                    <p className="text-sm text-slate-400 text-center py-6">No attachments uploaded for this issue.</p>
                  ) : (
                    attachments.map((att) => (
                      <div key={att._id} className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-900 rounded-lg">
                        <div className="flex items-center gap-2">
                          <FileText className="w-4 h-4 text-primary-500" />
                          <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{att.originalName}</span>
                          <span className="text-xs text-slate-400">({(att.size / 1024).toFixed(1)} KB)</span>
                        </div>
                        <a href={att.url} target="_blank" rel="noreferrer" className="text-xs text-primary-600 hover:underline">
                          Download
                        </a>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Status Transition, Metadata Side Panel */}
        <div className="space-y-6">
          {/* Status Transitions Card */}
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Workflow Status</h3>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">Current:</span>
              <Badge type="status" value={issue.status} />
            </div>

            {allowedNextStatuses.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-700/60">
                <span className="text-xs font-semibold text-slate-500 block mb-2">Allowed Transitions:</span>
                <div className="flex flex-wrap gap-2">
                  {allowedNextStatuses.map((st) => (
                    <button
                      key={st}
                      onClick={() => setTransitioningTo(st)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-primary-500 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-primary-600 transition-colors"
                    >
                      → {st.replace(/_/g, ' ')}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Transition confirmation box */}
            {transitioningTo && (
              <div className="p-3 bg-primary-50 dark:bg-primary-950/40 border border-primary-200 dark:border-primary-800 rounded-lg space-y-2 mt-3">
                <span className="text-xs font-semibold text-primary-900 dark:text-primary-300">
                  Confirm transition to "{transitioningTo.replace(/_/g, ' ')}"?
                </span>

                {transitioningTo === 'closed' && issue.severity === 'critical' && (
                  <div>
                    <label className="block text-xs font-medium text-red-600 mb-1">
                      Resolution reason required for critical bugs:
                    </label>
                    <input
                      type="text"
                      placeholder="Root cause fixed & verified in build v..."
                      value={resolutionReason}
                      onChange={(e) => setResolutionReason(e.target.value)}
                      className="form-input text-xs"
                    />
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    onClick={() => { setTransitioningTo(null); setResolutionReason(''); }}
                    className="px-2.5 py-1 text-xs text-slate-600 hover:text-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => transitionMutation.mutate({ status: transitioningTo, resolutionReason })}
                    disabled={transitionMutation.isPending}
                    className="btn-primary text-xs py-1 px-3"
                  >
                    {transitionMutation.isPending ? 'Updating...' : 'Confirm'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Properties Panel */}
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 text-sm">
            <h3 className="font-bold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-700 pb-2">
              Properties
            </h3>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 text-xs flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5" /> Severity</span>
              <Badge type="severity" value={issue.severity} />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 text-xs flex items-center gap-1.5"><Flag className="w-3.5 h-3.5" /> Priority</span>
              <Badge type="priority" value={issue.priority} />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 text-xs flex items-center gap-1.5"><User className="w-3.5 h-3.5" /> Assignee</span>
              {issue.assignee ? (
                <div className="flex items-center gap-1.5">
                  <Avatar user={issue.assignee} size="sm" />
                  <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    {issue.assignee.firstName} {issue.assignee.lastName}
                  </span>
                </div>
              ) : (
                <span className="text-xs text-slate-400">Unassigned</span>
              )}
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 text-xs flex items-center gap-1.5"><User className="w-3.5 h-3.5" /> Reporter</span>
              <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                {issue.reporter?.firstName} {issue.reporter?.lastName}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 text-xs flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" /> Created</span>
              <span className="text-xs text-slate-600 dark:text-slate-400">
                {format(new Date(issue.createdAt), 'MMM d, yyyy')}
              </span>
            </div>

            {issue.resolvedAt && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500 text-xs flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" /> Resolved</span>
                <span className="text-xs text-green-600 font-medium">
                  {format(new Date(issue.resolvedAt), 'MMM d, yyyy')}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
