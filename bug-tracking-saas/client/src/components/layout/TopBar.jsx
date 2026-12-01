import { useState, useEffect, useRef } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { io } from 'socket.io-client'
import {
  Menu,
  Search,
  Bell,
  Plus,
  ChevronDown,
  Sun,
  Moon,
  Bug,
  FolderPlus,
  ClipboardList,
  User,
  Settings,
  LogOut,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Check,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import api from '../../services/api'

const BREADCRUMB_LABELS = {
  dashboard: 'Overview',
  issues: 'Issues',
  projects: 'Projects',
  'my-tasks': 'My Tasks',
  backlog: 'Backlog',
  sprints: 'Sprints',
  board: 'Board',
  'test-plans': 'Test Plans',
  'test-cases': 'Test Cases',
  'test-runs': 'Test Runs',
  'qa-reports': 'QA Reports',
  lab: 'Testing Lab',
  'url-test': 'Website Test',
  'zip-test': 'Upload Project',
  jobs: 'History',
  repositories: 'Repositories',
  'pull-requests': 'Pull Requests',
  builds: 'Builds',
  releases: 'Releases',
  automation: 'Automation Rules',
  'ai-assistant': 'AI Assistant',
  reports: 'Reports & Analytics',
  'knowledge-base': 'Knowledge Base',
  team: 'Team Members',
  integrations: 'Integrations',
  settings: 'Settings',
  profile: 'Profile',
}

function useBreadcrumbs() {
  const { pathname } = useLocation()
  const parts = pathname.split('/').filter(Boolean)
  return parts.map((part, i) => ({
    label: BREADCRUMB_LABELS[part] || part.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    to: '/' + parts.slice(0, i + 1).join('/'),
  }))
}

function useOutsideClick(ref, handler) {
  useEffect(() => {
    const listener = (e) => { if (ref.current && !ref.current.contains(e.target)) handler() }
    document.addEventListener('mousedown', listener)
    return () => document.removeEventListener('mousedown', listener)
  }, [ref, handler])
}

function NotificationBell() {
  const { currentOrg } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useOutsideClick(ref, () => setOpen(false))

  const { data: notifPayload, isLoading: loading } = useQuery({
    queryKey: ['notifications', currentOrg?._id],
    queryFn: async () => {
      const { data } = await api.get('/notifications?limit=20')
      return data.data
    },
    enabled: !!currentOrg?._id,
    refetchInterval: 30000,
  })

  useEffect(() => {
    const token = localStorage.getItem('accessToken')
    if (!token || !currentOrg?._id) return
    const socket = io('/', {
      auth: { token },
      transports: ['websocket', 'polling'],
    })
    socket.on('notification:new', () => {
      queryClient.invalidateQueries({ queryKey: ['notifications', currentOrg._id] })
    })
    return () => {
      socket.disconnect()
    }
  }, [currentOrg?._id, queryClient])

  const notifications = notifPayload?.notifications || []
  const unread = notifPayload?.unreadCount ?? notifications.filter((n) => !n.isRead).length

  const markAllRead = async () => {
    try {
      await api.post('/notifications/mark-all-read')
      queryClient.invalidateQueries({ queryKey: ['notifications', currentOrg?._id] })
    } catch {}
  }

  const handleNotificationClick = async (n) => {
    if (!n.isRead) {
      try {
        await api.patch(`/notifications/${n._id}/read`)
        queryClient.invalidateQueries({ queryKey: ['notifications', currentOrg?._id] })
      } catch {}
    }
    setOpen(false)
    if (n.link) {
      navigate(n.link)
    }
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
        title="Notifications"
      >
        <Bell className="w-5 h-5" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold px-1">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-slate-800">
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">Notifications</span>
            {unread > 0 && (
              <button onClick={markAllRead} className="flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 font-medium">
                <Check className="w-3 h-3" /> Mark all read
              </button>
            )}
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {loading && notifications.length === 0 ? (
              <div className="p-4 text-center text-sm text-slate-400">Loading…</div>
            ) : notifications.length === 0 ? (
              <div className="p-6 text-center">
                <Bell className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                <p className="text-sm text-slate-500 dark:text-slate-400">No notifications yet</p>
              </div>
            ) : (
              notifications.slice(0, 10).map((n) => (
                <div
                  key={n._id}
                  onClick={() => handleNotificationClick(n)}
                  className={`px-4 py-3 text-sm cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors ${!n.isRead ? 'bg-indigo-50/60 dark:bg-indigo-900/15' : ''}`}
                >
                  <div className="flex items-start gap-2">
                    {!n.isRead && <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" />}
                    <div className={!n.isRead ? '' : 'pl-3.5'}>
                      <p className="text-slate-700 dark:text-slate-200 font-medium leading-snug">{n.title}</p>
                      {(n.body || n.message) && (
                        <p className="text-slate-500 dark:text-slate-400 text-xs mt-0.5 line-clamp-2">{n.body || n.message}</p>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800">
            <button
              onClick={() => { navigate('/notifications'); setOpen(false) }}
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 font-medium w-full text-center"
            >
              View all notifications
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function CreateMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const navigate = useNavigate()
  useOutsideClick(ref, () => setOpen(false))

  const items = [
    { label: 'New Issue', icon: Bug, action: () => navigate('/issues/new') },
    { label: 'New Project', icon: FolderPlus, action: () => navigate('/projects?create=true') },
    { label: 'New Test Plan', icon: ClipboardList, action: () => navigate('/test-plans?create=true') },
  ]

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm"
      >
        <Plus className="w-4 h-4" />
        <span className="hidden sm:inline">Create</span>
        <ChevronDown className="w-3.5 h-3.5" />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-2 w-44 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-50 py-1 overflow-hidden">
          {items.map(({ label, icon: Icon, action }) => (
            <button
              key={label}
              onClick={() => { action(); setOpen(false) }}
              className="flex items-center gap-2.5 w-full px-3 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Icon className="w-4 h-4 text-indigo-500" />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function UserMenu() {
  const { user, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const navigate = useNavigate()
  useOutsideClick(ref, () => setOpen(false))

  const handleLogout = async () => {
    setOpen(false)
    await logout()
    navigate('/login')
  }

  const displayName = user?.displayName || `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.name || 'User'

  const getInitials = (name) => {
    if (!name) return 'U'
    const parts = name.trim().split(/\s+/)
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
      >
        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-xs font-bold text-white">
          {user?.avatar ? (
            <img src={user.avatar} alt={displayName} className="w-8 h-8 rounded-full object-cover" />
          ) : (
            getInitials(displayName)
          )}
        </div>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">{displayName}</p>
            <p className="text-xs text-slate-500 truncate">{user?.email}</p>
          </div>
          <div className="py-1">
            <button
              onClick={() => { navigate('/profile'); setOpen(false) }}
              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <User className="w-4 h-4 text-slate-400" />
              Profile
            </button>
            <button
              onClick={() => { navigate('/settings'); setOpen(false) }}
              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Settings className="w-4 h-4 text-slate-400" />
              Settings
            </button>
          </div>
          <div className="py-1 border-t border-slate-100 dark:border-slate-800">
            <button
              onClick={handleLogout}
              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Logout
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function GlobalSearch() {
  const [query, setQuery] = useState('')
  const navigate = useNavigate()

  const handleSubmit = (e) => {
    e.preventDefault()
    if (query.trim()) {
      navigate(`/issues?search=${encodeURIComponent(query.trim())}`)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="relative hidden md:block">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search issues, projects…"
        className="w-64 pl-9 pr-8 py-2 text-sm bg-slate-100 dark:bg-slate-800 border border-transparent focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-900 rounded-lg outline-none text-slate-700 dark:text-slate-200 placeholder-slate-400 transition-all"
      />
      {query && (
        <button
          type="button"
          onClick={() => setQuery('')}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </form>
  )
}

function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))

  const toggle = () => {
    const next = !dark
    setDark(next)
    document.documentElement.classList.toggle('dark', next)
    localStorage.setItem('theme', next ? 'dark' : 'light')
  }

  return (
    <button
      onClick={toggle}
      className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
      title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
    >
      {dark ? <Sun className="w-4.5 h-4.5 w-5 h-5" /> : <Moon className="w-5 h-5" />}
    </button>
  )
}

export default function TopBar({ sidebarCollapsed, onSidebarToggle, onMobileMenuOpen }) {
  const { currentOrg } = useAuth()
  const breadcrumbs = useBreadcrumbs()

  return (
    <header className="h-14 flex items-center gap-3 px-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0 z-30">
      {/* Mobile menu button */}
      <button
        onClick={onMobileMenuOpen}
        className="lg:hidden p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
      >
        <Menu className="w-5 h-5" />
      </button>

      {/* Desktop sidebar toggle */}
      <button
        onClick={() => onSidebarToggle(!sidebarCollapsed)}
        className="hidden lg:flex p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
        title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      >
        {sidebarCollapsed ? <PanelLeftOpen className="w-5 h-5" /> : <PanelLeftClose className="w-5 h-5" />}
      </button>

      {/* Breadcrumbs */}
      <nav className="hidden sm:flex items-center gap-1.5 flex-1 min-w-0">
        {currentOrg && (
          <>
            <span className="text-sm text-slate-500 dark:text-slate-400 font-medium truncate max-w-[120px]">{currentOrg.name}</span>
            {breadcrumbs.length > 0 && <span className="text-slate-300 dark:text-slate-600">/</span>}
          </>
        )}
        {breadcrumbs.map((crumb, i) => (
          <span key={crumb.to} className="flex items-center gap-1.5">
            {i < breadcrumbs.length - 1 ? (
              <>
                <span className="text-sm text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer transition-colors truncate">
                  {crumb.label}
                </span>
                <span className="text-slate-300 dark:text-slate-600">/</span>
              </>
            ) : (
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">{crumb.label}</span>
            )}
          </span>
        ))}
      </nav>

      <div className="flex items-center gap-1.5 ml-auto">
        <GlobalSearch />
        <ThemeToggle />
        <NotificationBell />
        <CreateMenu />
        <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />
        <UserMenu />
      </div>
    </header>
  )
}
