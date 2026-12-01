import { useState, useEffect } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from '../components/layout/Sidebar'
import TopBar from '../components/layout/TopBar'
import { useAuth } from '../context/AuthContext'
import { io } from 'socket.io-client'
import { useQueryClient } from '@tanstack/react-query'

let socket = null

export default function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false)
  const { user, currentOrg } = useAuth()
  const queryClient = useQueryClient()
  const location = useLocation()

  // Initialize Socket.IO
  useEffect(() => {
    const token = localStorage.getItem('accessToken')
    if (!token || !user) return

    socket = io(import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000', {
      auth: { token },
      transports: ['websocket', 'polling'],
    })

    socket.on('connect', () => {
      if (currentOrg) socket.emit('join:org', currentOrg._id)
    })

    socket.on('issue:created', () => {
      queryClient.invalidateQueries({ queryKey: ['issues'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    })

    socket.on('issue:updated', () => {
      queryClient.invalidateQueries({ queryKey: ['issues'] })
    })

    socket.on('issue:transitioned', () => {
      queryClient.invalidateQueries({ queryKey: ['issues'] })
    })

    socket.on('notification:new', () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] })
    })

    socket.on('comment:added', () => {
      queryClient.invalidateQueries({ queryKey: ['comments'] })
    })

    return () => {
      socket?.disconnect()
    }
  }, [user, currentOrg, queryClient])

  // Close mobile sidebar on route change
  useEffect(() => {
    setSidebarMobileOpen(false)
  }, [location.pathname])

  return (
    <div className="flex h-screen bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Mobile sidebar overlay */}
      {sidebarMobileOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/60 md:hidden"
          onClick={() => setSidebarMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <Sidebar
        isOpen={sidebarOpen}
        mobileOpen={sidebarMobileOpen}
        onClose={() => setSidebarMobileOpen(false)}
      />

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <TopBar
          onMenuClick={() => setSidebarMobileOpen(true)}
          onSidebarToggle={() => setSidebarOpen(!sidebarOpen)}
          sidebarOpen={sidebarOpen}
        />

        <main className="flex-1 overflow-y-auto">
          <div className="page-transition">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}

