import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'

const schema = z.object({
  email: z.string().email('Please enter a valid email'),
  password: z.string().min(1, 'Password is required'),
})

export default function LoginPage() {
  const [showPassword, setShowPassword] = useState(false)
  const { login } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const rawRedirect = searchParams.get('redirect')
  const safeRedirect = rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') ? rawRedirect : '/'

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
  })

  const fillCredentials = (email, password) => {
    setValue('email', email, { shouldValidate: true })
    setValue('password', password, { shouldValidate: true })
  }

  const onSubmit = async (data) => {
    try {
      await login(data.email, data.password)
      toast.success('Welcome back!')
      navigate(safeRedirect, { replace: true })
    } catch (err) {
      const msg = err.response?.data?.error?.message 
        || (err.message === 'Network Error' || !err.response 
          ? 'Unable to connect to backend server. Please verify the backend is running on port 5000.' 
          : err.message)
      toast.error(msg)
    }
  }

  return (
    <div>
      <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-1">
        Sign in to your account
      </h2>
      <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
        Defect tracking, QA workflows, and release gating
      </p>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5">
            Email address
          </label>
          <input
            {...register('email')}
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 focus:bg-white transition-all"
          />
          {errors.email && (
            <p className="text-red-500 text-xs mt-1">{errors.email.message}</p>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
              Password
            </label>
            <Link
              to="/forgot-password"
              className="text-xs text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 font-medium transition-colors"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              {...register('password')}
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="••••••••"
              className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 focus:bg-white transition-all pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {errors.password && (
            <p className="text-red-500 text-xs mt-1">{errors.password.message}</p>
          )}
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full bg-indigo-600 hover:bg-indigo-700 text-white py-2.5 px-4 rounded-lg font-medium text-sm transition-colors shadow-sm disabled:opacity-60 flex items-center justify-center gap-2"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Signing in...
            </>
          ) : (
            'Sign in'
          )}
        </button>
      </form>

      {/* Demo credentials quick buttons */}
      <div className="mt-5 p-3.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/90 dark:border-slate-700 rounded-xl">
        <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
          ⚡ Quick Fill Demo Accounts:
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => fillCredentials('admin@maacai.com', 'SuperAdmin@123')}
            className="text-left p-2.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs transition-colors shadow-2xs"
          >
            <div className="font-semibold text-indigo-600 dark:text-indigo-400">Super Admin</div>
            <div className="text-[10px] text-slate-400 truncate">admin@maacai.com</div>
          </button>
          <button
            type="button"
            onClick={() => fillCredentials('owner@maacai.com', 'Password@123')}
            className="text-left p-2.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs transition-colors shadow-2xs"
          >
            <div className="font-semibold text-emerald-600 dark:text-emerald-400">Org Owner</div>
            <div className="text-[10px] text-slate-400 truncate">owner@maacai.com</div>
          </button>
          <button
            type="button"
            onClick={() => fillCredentials('developer@maacai.com', 'Demo@123')}
            className="text-left p-2.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs transition-colors shadow-2xs"
          >
            <div className="font-semibold text-blue-600 dark:text-blue-400">Developer</div>
            <div className="text-[10px] text-slate-400 truncate">developer@maacai.com</div>
          </button>
          <button
            type="button"
            onClick={() => fillCredentials('qa@maacai.com', 'Password@123')}
            className="text-left p-2.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs transition-colors shadow-2xs"
          >
            <div className="font-semibold text-amber-600 dark:text-amber-400">QA Lead</div>
            <div className="text-[10px] text-slate-400 truncate">qa@maacai.com</div>
          </button>
        </div>
      </div>

      <p className="mt-5 text-center text-xs text-slate-500 dark:text-slate-400">
        Don't have an account?{' '}
        <Link
          to={rawRedirect ? `/register?redirect=${encodeURIComponent(rawRedirect)}` : '/register'}
          className="text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 font-semibold transition-colors"
        >
          Sign up free
        </Link>
      </p>
    </div>
  )
}
