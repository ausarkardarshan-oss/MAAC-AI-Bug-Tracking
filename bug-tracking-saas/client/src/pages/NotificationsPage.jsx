import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Bell, CheckCheck } from 'lucide-react'
import { format } from 'date-fns'
import api from '../services/api'
import { useAuth } from '../context/AuthContext'
import Avatar from '../components/common/Avatar'
import toast from 'react-hot-toast'

export default function NotificationsPage() {
  const { currentOrg } = useAuth()
  const queryClient = useQueryClient()

  const { data: notifPayload, isLoading } = useQuery({
    queryKey: ['notifications', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/notifications', { params: { limit: 50 } })
      return res.data.data
    },
    enabled: !!currentOrg?._id,
  })

  const markReadMutation = useMutation({
    mutationFn: async (id) => {
      await api.patch(`/notifications/${id}/read`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications', currentOrg?._id] })
    },
  })

  const markAllReadMutation = useMutation({
    mutationFn: async () => {
      await api.post('/notifications/mark-all-read')
    },
    onSuccess: () => {
      toast.success('All marked as read')
      queryClient.invalidateQueries({ queryKey: ['notifications', currentOrg?._id] })
    },
  })

  const notifications = notifPayload?.notifications || []
  const unreadCount = notifPayload?.unreadCount ?? notifications.filter((n) => !n.isRead).length

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Notifications</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Real-time assignment updates, status transitions, and Automated Testing Lab alerts
          </p>
        </div>
        {unreadCount > 0 && (
          <button
            onClick={() => markAllReadMutation.mutate()}
            disabled={markAllReadMutation.isPending}
            className="btn-secondary text-xs"
          >
            <CheckCheck className="w-3.5 h-3.5" /> Mark all read ({unreadCount})
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm divide-y divide-slate-100 dark:divide-slate-700/60">
        {isLoading ? (
          <div className="p-8 text-center text-slate-400">Loading notifications...</div>
        ) : notifications.length === 0 ? (
          <div className="p-12 text-center text-slate-400">
            <Bell className="w-8 h-8 mx-auto mb-2 opacity-30" />
            <p className="text-sm">You are all caught up!</p>
          </div>
        ) : (
          notifications.map((n) => (
            <div
              key={n._id}
              onClick={() => {
                if (!n.isRead) markReadMutation.mutate(n._id)
              }}
              className={`p-4 flex items-start gap-3.5 transition-colors cursor-pointer ${
                !n.isRead
                  ? 'bg-indigo-50/40 dark:bg-indigo-950/30 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-700/20'
              }`}
            >
              <Avatar user={n.actor} size="sm" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  {!n.isRead && <span className="w-2 h-2 rounded-full bg-indigo-500 shrink-0" />}
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {n.title}
                  </span>
                </div>
                {(n.body || n.message) && (
                  <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{n.body || n.message}</div>
                )}
                <div className="text-[11px] text-slate-400 mt-1.5">{format(new Date(n.createdAt), 'MMM d, h:mm a')}</div>
              </div>
              {n.link && (
                <Link
                  to={n.link}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (!n.isRead) markReadMutation.mutate(n._id)
                  }}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
                >
                  View →
                </Link>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}
