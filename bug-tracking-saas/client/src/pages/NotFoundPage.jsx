import { Link } from 'react-router-dom'
import { AlertCircle } from 'lucide-react'

export default function NotFoundPage() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="text-center max-w-md">
        <AlertCircle className="w-16 h-16 text-primary-600 mx-auto mb-4" />
        <h1 className="text-4xl font-extrabold text-slate-900 dark:text-white mb-2">404</h1>
        <h2 className="text-lg font-bold text-slate-700 dark:text-slate-300 mb-2">Page Not Found</h2>
        <p className="text-sm text-slate-500 mb-6">The page or resource you are looking for does not exist or has been moved.</p>
        <Link to="/" className="btn-primary inline-flex">
          Return to Dashboard
        </Link>
      </div>
    </div>
  )
}

