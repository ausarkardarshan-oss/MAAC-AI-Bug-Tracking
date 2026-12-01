import { useState, useEffect, useRef } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard,
  FolderOpen,
  Bug,
  Zap,
  ClipboardList,
  TestTube,
  PlayCircle,
  Tag,
  TrendingUp,
  BookOpen,
  Users,
  Plug,
  Settings,
  Building2,
  Shield,
  CreditCard,
  FileText,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  FlaskConical,
  Globe,
  Upload,
  History,
  BarChart2,
  HeartPulse,
  Sparkles,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'

const NAV_SECTIONS = [
  {
    label: 'WORKSPACE',
    items: [
      { label: 'Overview', icon: LayoutDashboard, to: '/' },
      { label: 'Projects', icon: FolderOpen, to: '/projects' },
      { label: 'Issues', icon: Bug, to: '/issues' },
      { label: 'Sprints', icon: Zap, to: '/sprints' },
    ],
  },
  {
    label: 'QUALITY',
    items: [
      { label: 'Test Plans', icon: ClipboardList, to: '/test-plans' },
      { label: 'Test Cases', icon: TestTube, to: '/test-cases' },
      { label: 'Test Runs', icon: PlayCircle, to: '/test-runs' },
    ],
  },
  {
    label: 'DEVELOPMENT',
    items: [
      { label: 'Releases', icon: Tag, to: '/releases' },
      { label: 'Integrations', icon: Plug, to: '/integrations' },
    ],
  },
  {
    label: 'MANAGEMENT',
    items: [
      { label: 'Reports & Analytics', icon: TrendingUp, to: '/reports' },
      { label: 'Knowledge Base', icon: BookOpen, to: '/knowledge' },
      { label: 'Team Members', icon: Users, to: '/org/members' },
    ],
  },
  {
    label: 'TESTING LAB',
    items: [
      { label: 'Testing Overview', icon: FlaskConical, to: '/lab' },
      { label: 'Test a Website', icon: Globe, to: '/lab/url-test' },
      { label: 'Upload Project', icon: Upload, to: '/lab/zip-test' },
      { label: 'Testing History', icon: History, to: '/lab/jobs' },
      { label: 'Lab Reports', icon: BarChart2, to: '/lab/reports' },
      { label: 'Health Score', icon: HeartPulse, to: '/lab/health' },
      { label: 'AI Innovation Hub', icon: Sparkles, to: '/lab/innovation' },
    ],
  },
  {
    label: 'ADMINISTRATION',
    adminOnly: true,
    items: [
      { label: 'App Settings', icon: Settings, to: '/settings' },
      { label: 'Workspace & Org', icon: Building2, to: '/org/settings' },
      { label: 'Billing', icon: CreditCard, to: '/billing' },
      { label: 'Audit Logs', icon: FileText, to: '/audit-logs' },
      { label: 'Platform Admin', icon: Shield, to: '/admin', superAdminOnly: true },
    ],
  },
]

function NavItem({ item, collapsed }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.to}
      end={item.to === '/'}
      className={({ isActive }) =>
        `group flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
          isActive
            ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 font-semibold'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
        } ${collapsed ? 'justify-center px-2' : ''}`
      }
      title={collapsed ? item.label : undefined}
    >
      {({ isActive }) => (
        <>
          <Icon
            className={`w-4 h-4 shrink-0 transition-colors ${
              isActive
                ? 'text-indigo-600 dark:text-indigo-400'
                : 'text-slate-400 group-hover:text-slate-600 dark:text-slate-500 dark:group-hover:text-slate-300'
            }`}
          />
          {!collapsed && <span className="truncate">{item.label}</span>}
        </>
      )}
    </NavLink>
  )
}

function SectionGroup({ section, collapsed, isAdmin, isSuperAdmin }) {
  const [open, setOpen] = useState(true)

  if (section.adminOnly && !isAdmin) return null

  const visibleItems = section.items.filter((item) => !item.superAdminOnly || isSuperAdmin)

  if (collapsed) {
    return (
      <div className="flex flex-col gap-1 py-1.5 border-t border-slate-100 dark:border-slate-800">
        {visibleItems.map((item) => (
          <NavItem key={item.to} item={item} collapsed />
        ))}
      </div>
    )
  }

  return (
    <div className="py-1.5 border-t border-slate-100 dark:border-slate-800">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center justify-between w-full px-3 py-1 mb-0.5 group"
      >
        <span className="text-[10px] font-bold tracking-wider text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-400 uppercase transition-colors">
          {section.label}
        </span>
        {open ? (
          <ChevronDown className="w-3 h-3 text-slate-400" />
        ) : (
          <ChevronRight className="w-3 h-3 text-slate-400" />
        )}
      </button>
      {open && (
        <div className="flex flex-col gap-0.5">
          {visibleItems.map((item) => (
            <NavItem key={item.to} item={item} collapsed={false} />
          ))}
        </div>
      )}
    </div>
  )
}

function OrgSelector({ collapsed, currentOrg, organizations, switchOrganization }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  if (!currentOrg) return null

  const initials = currentOrg.name?.slice(0, 2).toUpperCase() || 'OR'

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-2.5 w-full px-2.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border border-slate-200/70 dark:border-slate-700/60 transition-colors ${
          collapsed ? 'justify-center p-2' : ''
        }`}
      >
        <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center shrink-0 shadow-2xs">
          <span className="text-[11px] font-bold text-white">{initials}</span>
        </div>
        {!collapsed && (
          <>
            <div className="flex-1 min-w-0 text-left">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                {currentOrg.name}
              </p>
              <p className="text-[10px] text-slate-500 capitalize">
                {currentOrg.memberRole?.replace('_', ' ')}
              </p>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </>
        )}
      </button>

      {open && organizations.length > 1 && (
        <div
          className={`absolute z-50 mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl py-1 overflow-hidden ${
            collapsed ? 'left-full ml-2 top-0 w-52' : 'left-0 right-0'
          }`}
        >
          {organizations.map((org) => (
            <button
              key={org._id}
              onClick={() => {
                switchOrganization(org)
                setOpen(false)
              }}
              className={`flex items-center gap-2.5 w-full px-3 py-2 text-xs text-left transition-colors ${
                org._id === currentOrg._id
                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 font-semibold'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <div className="w-6 h-6 rounded-md bg-indigo-600 flex items-center justify-center shrink-0">
                <span className="text-[10px] font-bold text-white">
                  {org.name?.slice(0, 2).toUpperCase()}
                </span>
              </div>
              <span className="truncate">{org.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default function Sidebar({
  isOpen = true,
  collapsed: propCollapsed,
  onCollapse,
  mobileOpen,
  onMobileClose,
  onClose,
}) {
  const { user, currentOrg, organizations, switchOrganization, logout, isOrgAdmin, isSuperAdmin } =
    useAuth()
  const navigate = useNavigate()
  const isAdmin = isOrgAdmin || isSuperAdmin

  // Support both isOpen and collapsed prop contracts
  const collapsed = propCollapsed !== undefined ? propCollapsed : !isOpen
  const handleToggle = onCollapse ? () => onCollapse(!collapsed) : () => {}
  const closeMobile = onMobileClose || onClose || (() => {})

  const displayName =
    user?.displayName || `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || 'User'

  const getInitials = (name) => {
    if (!name) return 'U'
    const parts = name.trim().split(/\s+/)
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
  }

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  const sidebarContent = (
    <aside
      className={`flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 transition-all duration-200 select-none ${
        collapsed ? 'w-16' : 'w-64'
      }`}
    >
      {/* Brand Header */}
      <div
        className={`flex items-center border-b border-slate-200 dark:border-slate-800 h-14 px-3.5 shrink-0 ${
          collapsed ? 'justify-center' : 'justify-between'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white shadow-sm shadow-indigo-600/20 shrink-0">
            <Bug className="w-4 h-4" />
          </div>
          {!collapsed && (
            <div className="flex items-center gap-1.5">
              <span className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                MAAC AI
              </span>
              <span className="text-[10px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 px-1.5 py-0.5 rounded border border-indigo-200/80 dark:border-indigo-800">
                PRO
              </span>
            </div>
          )}
        </div>

        {!collapsed && onCollapse && (
          <button
            onClick={handleToggle}
            className="hidden lg:flex p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-300 transition-colors"
            title="Collapse sidebar"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Organization Selector */}
      <div className="px-3 pt-3 pb-2 shrink-0">
        <OrgSelector
          collapsed={collapsed}
          currentOrg={currentOrg}
          organizations={organizations}
          switchOrganization={switchOrganization}
        />
      </div>

      {/* Navigation List */}
      <nav className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1">
        {NAV_SECTIONS.map((section) => (
          <SectionGroup
            key={section.label}
            section={section}
            collapsed={collapsed}
            isAdmin={isAdmin}
            isSuperAdmin={isSuperAdmin}
          />
        ))}
      </nav>

      {/* User Profile Footer */}
      <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 p-2.5 bg-slate-50/60 dark:bg-slate-900/60">
        <div
          className={`flex items-center gap-2.5 px-2 py-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors ${
            collapsed ? 'justify-center' : ''
          }`}
        >
          <div className="w-8 h-8 rounded-full bg-indigo-600 flex items-center justify-center shrink-0 text-xs font-bold text-white shadow-2xs">
            {user?.avatar ? (
              <img
                src={user.avatar}
                alt={displayName}
                className="w-8 h-8 rounded-full object-cover"
              />
            ) : (
              getInitials(displayName)
            )}
          </div>

          {!collapsed && (
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                {displayName}
              </p>
              <p className="text-[11px] text-slate-500 truncate">{user?.email}</p>
            </div>
          )}

          {!collapsed && (
            <button
              onClick={handleLogout}
              title="Logout"
              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </aside>
  )

  return (
    <>
      {/* Desktop sidebar */}
      <div className="hidden lg:flex h-full">{sidebarContent}</div>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-xs"
            onClick={closeMobile}
          />
          <div className="relative z-50 flex h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  )
}
