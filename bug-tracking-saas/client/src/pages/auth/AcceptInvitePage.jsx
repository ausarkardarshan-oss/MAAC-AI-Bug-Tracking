import { useParams, useNavigate } from 'react-router-dom'
import { Loader2, CheckCircle, XCircle } from 'lucide-react'
import { useState, useEffect, useRef } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'

export default function AcceptInvitePage() {
  const { token } = useParams()
  const navigate = useNavigate()
  const { isAuthenticated, refreshOrganizations } = useAuth()
  const [status, setStatus] = useState('loading') // loading | success | error
  const [message, setMessage] = useState('')
  const attemptedRef = useRef(false)

  useEffect(() => {
    if (!isAuthenticated) {
      navigate(`/login?redirect=${encodeURIComponent(`/accept-invite/${token}`)}`, { replace: true })
      return
    }
    if (attemptedRef.current) return
    attemptedRef.current = true

    const accept = async () => {
      try {
        const { data } = await api.post(`/auth/accept-invite/${token}`)
        const joinedOrg = data.data.organization
        if (joinedOrg?._id) {
          localStorage.setItem('currentOrgId', joinedOrg._id)
        }
        await refreshOrganizations()
        setStatus('success')
        const msg = `You've joined ${joinedOrg?.name || 'the organization'}!`
        setMessage(msg)
        toast.success(msg)
        setTimeout(() => {
          window.location.href = '/'
        }, 1200)
      } catch (err) {
        setStatus('error')
        setMessage(err.message || 'Invalid or expired invitation')
      }
    }
    accept()
  }, [token, isAuthenticated, navigate, refreshOrganizations])

  return (
    <div className="text-center py-2">
      {status === 'loading' && (
        <>
          <Loader2 className="w-10 h-10 text-indigo-600 dark:text-indigo-400 animate-spin mx-auto mb-4" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">Accepting invitation...</h2>
        </>
      )}
      {status === 'success' && (
        <>
          <CheckCircle className="w-10 h-10 text-green-600 dark:text-green-400 mx-auto mb-4" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">{message}</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">Redirecting to dashboard...</p>
        </>
      )}
      {status === 'error' && (
        <>
          <XCircle className="w-10 h-10 text-red-500 dark:text-red-400 mx-auto mb-4" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">Invitation Error</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">{message}</p>
          <button
            onClick={() => navigate('/')}
            className="mt-4 text-indigo-600 dark:text-indigo-400 text-sm font-semibold hover:underline"
          >
            Go to dashboard
          </button>
        </>
      )}
    </div>
  )
}
