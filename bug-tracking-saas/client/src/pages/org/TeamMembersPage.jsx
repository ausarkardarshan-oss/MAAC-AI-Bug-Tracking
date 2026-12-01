import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { UserPlus, Copy, Check, Link2, Trash2, AlertCircle } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import Avatar from '../../components/common/Avatar'
import toast from 'react-hot-toast'

const STATUS_BADGE = {
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  accepted: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
  expired: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
}

export default function TeamMembersPage() {
  const { currentOrg, isOrgAdmin } = useAuth()
  const queryClient = useQueryClient()
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [inviteData, setInviteData] = useState({ email: '', role: 'developer', message: '' })
  const [latestInvite, setLatestInvite] = useState(null)
  const [copiedId, setCopiedId] = useState(null)

  const { data: membersData } = useQuery({
    queryKey: ['org-members', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get(`/organizations/${currentOrg._id}/members`)
      return res.data.data.members
    },
    enabled: !!currentOrg,
  })

  const { data: invitesData } = useQuery({
    queryKey: ['org-invitations', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get(`/organizations/${currentOrg._id}/invitations`)
      return res.data.data.invitations
    },
    enabled: !!currentOrg && isOrgAdmin,
  })

  const inviteMutation = useMutation({
    mutationFn: async (payload) => {
      const res = await api.post(`/organizations/${currentOrg._id}/invitations`, payload)
      return res.data.data
    },
    onSuccess: (data) => {
      const token = data?.invitation?.token
      const url = token ? `${window.location.origin}/accept-invite/${token}` : data?.acceptUrl
      setLatestInvite({
        email: data?.invitation?.email,
        url,
        emailSent: data?.emailSent,
      })
      if (data?.emailSent) {
        toast.success('Invitation email sent!')
      } else {
        toast.success('Invitation created — copy the invite link below (SMTP not configured).')
      }
      setShowInviteModal(false)
      setInviteData({ email: '', role: 'developer', message: '' })
      queryClient.invalidateQueries({ queryKey: ['org-invitations', currentOrg?._id] })
    },
    onError: (err) => toast.error(err.message || 'Failed to send invite'),
  })

  const cancelInviteMutation = useMutation({
    mutationFn: async (inviteId) => {
      await api.delete(`/organizations/${currentOrg._id}/invitations/${inviteId}`)
    },
    onSuccess: () => {
      toast.success('Invitation cancelled')
      queryClient.invalidateQueries({ queryKey: ['org-invitations', currentOrg?._id] })
    },
    onError: (err) => toast.error(err.message || 'Failed to cancel invitation'),
  })

  const copyLink = async (url, id) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedId(id)
      toast.success('Invite link copied to clipboard!')
      setTimeout(() => setCopiedId(null), 2000)
    } catch {
      toast.error('Could not copy automatically — please copy the link manually.')
    }
  }

  const members = membersData || []
  const invitations = invitesData || []

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Team Members</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage organization membership, roles, and pending invitations
          </p>
        </div>
        {isOrgAdmin && (
          <button onClick={() => setShowInviteModal(true)} className="btn-primary">
            <UserPlus className="w-4 h-4" /> Invite Member
          </button>
        )}
      </div>

      {/* Latest Created Invitation Banner */}
      {latestInvite?.url && (
        <div className="rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/60 p-4 flex items-start justify-between gap-4 flex-wrap">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-indigo-900 dark:text-indigo-200">
              <Link2 className="w-4 h-4 shrink-0" />
              Invitation Ready for {latestInvite.email}
            </div>
            {!latestInvite.emailSent && (
              <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                SMTP email is not configured in <code>server/.env</code>. Share this accept link directly with your teammate:
              </p>
            )}
            <code className="block text-xs bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded px-2.5 py-1.5 text-slate-700 dark:text-slate-200 break-all">
              {latestInvite.url}
            </code>
          </div>
          <button
            type="button"
            onClick={() => copyLink(latestInvite.url, 'latest')}
            className="btn-primary text-xs shrink-0"
          >
            {copiedId === 'latest' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedId === 'latest' ? 'Copied' : 'Copy Link'}
          </button>
        </div>
      )}

      {/* Active Members Table */}
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Active Members ({members.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600 dark:text-slate-300">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-xs uppercase font-semibold text-slate-500 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="px-5 py-3.5">User</th>
                <th className="px-5 py-3.5">Email</th>
                <th className="px-5 py-3.5">Role</th>
                <th className="px-5 py-3.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
              {members.map((m) => (
                <tr key={m._id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                  <td className="px-5 py-4 flex items-center gap-3">
                    <Avatar user={m.user} size="sm" />
                    <span className="font-medium text-slate-900 dark:text-white">
                      {m.user?.firstName} {m.user?.lastName}
                    </span>
                  </td>
                  <td className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">{m.user?.email}</td>
                  <td className="px-5 py-4">
                    <span className="badge bg-primary-100 text-primary-800 dark:bg-indigo-950/60 dark:text-indigo-300 capitalize text-xs">
                      {m.role?.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-5 py-4 text-xs text-green-600 dark:text-green-400 font-medium">Active</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invitations */}
      {isOrgAdmin && invitations.length > 0 && (
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Invitations ({invitations.length})</h2>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-700/60">
            {invitations.map((inv) => {
              const inviteUrl = inv.token ? `${window.location.origin}/accept-invite/${inv.token}` : null
              const invStatus = inv.status || 'pending'
              return (
                <div key={inv._id} className="px-5 py-3.5 flex items-center justify-between gap-3 flex-wrap text-sm">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 dark:text-slate-200">{inv.email}</div>
                    <div className="text-xs text-slate-400 capitalize">
                      Role: {inv.role?.replace(/_/g, ' ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`badge capitalize text-xs ${STATUS_BADGE[invStatus] || STATUS_BADGE.pending}`}>
                      {invStatus}
                    </span>
                    {invStatus === 'pending' && inviteUrl && (
                      <button
                        type="button"
                        onClick={() => copyLink(inviteUrl, inv._id)}
                        className="btn-secondary text-xs py-1 px-2.5"
                      >
                        {copiedId === inv._id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedId === inv._id ? 'Copied' : 'Copy Link'}
                      </button>
                    )}
                    {invStatus === 'pending' && (
                      <button
                        type="button"
                        onClick={() => cancelInviteMutation.mutate(inv._id)}
                        disabled={cancelInviteMutation.isPending}
                        className="text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 p-1.5 rounded-lg transition-colors"
                        title="Revoke invitation"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Invite Modal */}
      {showInviteModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 max-w-md w-full">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Invite Team Member</h2>
            <form onSubmit={(e) => { e.preventDefault(); inviteMutation.mutate(inviteData); }} className="space-y-4">
              <div>
                <label className="form-label">Email Address *</label>
                <input
                  type="email"
                  placeholder="colleague@company.com"
                  value={inviteData.email}
                  onChange={(e) => setInviteData({ ...inviteData, email: e.target.value })}
                  className="form-input"
                  required
                />
              </div>
              <div>
                <label className="form-label">Role</label>
                <select
                  value={inviteData.role}
                  onChange={(e) => setInviteData({ ...inviteData, role: e.target.value })}
                  className="form-input text-xs"
                >
                  <option value="developer">Developer</option>
                  <option value="qa_lead">QA Lead / Tester</option>
                  <option value="project_manager">Project Manager</option>
                  <option value="org_admin">Organization Admin</option>
                  <option value="viewer">Viewer</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setShowInviteModal(false)} className="btn-secondary">Cancel</button>
                <button type="submit" disabled={inviteMutation.isPending} className="btn-primary">
                  {inviteMutation.isPending ? 'Sending...' : 'Send Invitation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
