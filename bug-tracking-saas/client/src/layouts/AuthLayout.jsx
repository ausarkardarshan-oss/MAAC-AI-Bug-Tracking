import { Outlet } from 'react-router-dom'
import { Bug } from 'lucide-react'

export default function AuthLayout() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Brand Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-12 h-12 bg-indigo-600 rounded-xl mb-3 shadow-md shadow-indigo-600/25 text-white">
            <Bug className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            MAAC AI
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Defect Lifecycle & QA Management Platform
          </p>
        </div>

        {/* Clean Light Auth Card */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-7 sm:p-8 shadow-sm sm:shadow-md">
          <Outlet />
        </div>

        {/* Footer */}
        <p className="text-center text-xs text-slate-400 dark:text-slate-500 mt-6">
          © 2026 MAAC AI Inc. Enterprise Defect Tracking & Quality Assurance.
        </p>
      </div>
    </div>
  )
}
