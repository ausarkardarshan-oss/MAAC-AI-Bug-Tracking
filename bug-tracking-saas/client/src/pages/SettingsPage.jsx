import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import api from '../services/api'
import toast from 'react-hot-toast'
import {
  Settings,
  Building2,
  User,
  Shield,
  CreditCard,
  Users,
  Save,
  KeyRound,
  CheckCircle2,
  Lock,
  Globe,
  Bell,
  Clock,
  Layers,
  ArrowRight,
  ExternalLink,
  Laptop,
  Loader2,
} from 'lucide-react'

export default function SettingsPage() {
  const { user, updateUser, currentOrg, isOrgAdmin, memberRole, refreshOrganizations } = useAuth()
  const [activeTab, setActiveTab] = useState('org')

  // Org form state
  const [orgName, setOrgName] = useState(currentOrg?.name || '')
  const [description, setDescription] = useState(currentOrg?.description || '')
  const [website, setWebsite] = useState(currentOrg?.website || '')
  const [allowPublicProjects, setAllowPublicProjects] = useState(
    currentOrg?.settings?.allowPublicProjects ?? false
  )
  const [sessionTimeoutMinutes, setSessionTimeoutMinutes] = useState(
    currentOrg?.settings?.sessionTimeoutMinutes || 1440
  )
  const [defaultProjectVisibility, setDefaultProjectVisibility] = useState(
    currentOrg?.settings?.defaultProjectVisibility || 'private'
  )
  const [isSavingOrg, setIsSavingOrg] = useState(false)

  // Profile form state
  const [firstName, setFirstName] = useState(user?.firstName || '')
  const [lastName, setLastName] = useState(user?.lastName || '')
  const [displayName, setDisplayName] = useState(user?.displayName || '')
  const [timezone, setTimezone] = useState(user?.timezone || 'UTC')
  const [locale, setLocale] = useState(user?.locale || 'en')
  const [isSavingProfile, setIsSavingProfile] = useState(false)

  // Password state
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [isChangingPassword, setIsChangingPassword] = useState(false)

  // Sync with currentOrg and user
  useEffect(() => {
    if (currentOrg) {
      setOrgName(currentOrg.name || '')
      setDescription(currentOrg.description || '')
      setWebsite(currentOrg.website || '')
      setAllowPublicProjects(currentOrg.settings?.allowPublicProjects ?? false)
      setSessionTimeoutMinutes(currentOrg.settings?.sessionTimeoutMinutes || 1440)
      setDefaultProjectVisibility(currentOrg.settings?.defaultProjectVisibility || 'private')
    }
  }, [currentOrg])

  useEffect(() => {
    if (user) {
      setFirstName(user.firstName || '')
      setLastName(user.lastName || '')
      setDisplayName(user.displayName || '')
      setTimezone(user.timezone || 'UTC')
      setLocale(user.locale || 'en')
    }
  }, [user])

  const handleOrgSubmit = async (e) => {
    e.preventDefault()
    if (!currentOrg?._id) return
    setIsSavingOrg(true)
    try {
      await api.put(`/organizations/${currentOrg._id}`, {
        name: orgName,
        description,
        website,
        settings: {
          allowPublicProjects,
          sessionTimeoutMinutes: Number(sessionTimeoutMinutes),
          defaultProjectVisibility,
        },
      })
      toast.success('Organization settings saved successfully')
      refreshOrganizations()
    } catch (err) {
      toast.error(err.message || 'Failed to update organization')
    } finally {
      setIsSavingOrg(false)
    }
  }

  const handleProfileSubmit = async (e) => {
    e.preventDefault()
    setIsSavingProfile(true)
    try {
      const { data } = await api.patch('/auth/me', {
        firstName,
        lastName,
        displayName,
        timezone,
        locale,
      })
      updateUser(data.data.user)
      toast.success('Profile details saved')
    } catch (err) {
      toast.error(err.message || 'Failed to update profile')
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleChangePassword = async (e) => {
    e.preventDefault()
    if (!currentPassword || !newPassword) {
      toast.error('Current and new password required')
      return
    }
    if (newPassword.length < 8) {
      toast.error('New password must be at least 8 characters')
      return
    }
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match')
      return
    }

    setIsChangingPassword(true)
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword })
      toast.success('Password updated successfully')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      toast.error(err.message || 'Failed to update password')
    } finally {
      setIsChangingPassword(false)
    }
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-8">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Settings Hub</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Manage workspace settings, organization security policies, and user preferences
        </p>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 dark:border-slate-700/80 gap-2">
        <button
          onClick={() => setActiveTab('org')}
          className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-all ${
            activeTab === 'org'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Building2 className="w-4 h-4" /> Organization Settings
        </button>

        <button
          onClick={() => setActiveTab('account')}
          className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-all ${
            activeTab === 'account'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <User className="w-4 h-4" /> Account & Profile
        </button>

        <button
          onClick={() => setActiveTab('security')}
          className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-all ${
            activeTab === 'security'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <KeyRound className="w-4 h-4" /> Security & Access
        </button>

        <button
          onClick={() => setActiveTab('billing')}
          className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-all ${
            activeTab === 'billing'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <CreditCard className="w-4 h-4" /> Plan & Limits
        </button>
      </div>

      {/* Tab 1: Organization Settings */}
      {activeTab === 'org' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-700/60 mb-6">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">Organization Identity</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Tenant details and project visibility defaults
                </p>
              </div>
              {!isOrgAdmin && (
                <span className="flex items-center gap-1.5 px-3 py-1 bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 text-xs rounded-full border border-amber-200 dark:border-amber-800">
                  <Lock className="w-3.5 h-3.5" /> Read Only (Requires Org Admin)
                </span>
              )}
            </div>

            <form onSubmit={handleOrgSubmit} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                    Organization Name
                  </label>
                  <input
                    type="text"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    disabled={!isOrgAdmin}
                    required
                    className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60 transition-all"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                    Tenant Slug (Immutable Key)
                  </label>
                  <input
                    type="text"
                    value={currentOrg?.slug || ''}
                    disabled
                    className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-mono text-slate-400 cursor-not-allowed"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                  Corporate Website
                </label>
                <input
                  type="url"
                  placeholder="https://acme.com"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  disabled={!isOrgAdmin}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60 transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={!isOrgAdmin}
                  placeholder="Describe your organization's defect tracking scope..."
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60 transition-all"
                />
              </div>

              {/* Policy Settings */}
              <div className="pt-5 border-t border-slate-100 dark:border-slate-700/60 space-y-4">
                <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-200">Security & Visibility Policies</h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                      Session Timeout (Minutes)
                    </label>
                    <input
                      type="number"
                      min={15}
                      max={10080}
                      value={sessionTimeoutMinutes}
                      onChange={(e) => setSessionTimeoutMinutes(e.target.value)}
                      disabled={!isOrgAdmin}
                      className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                      Default Project Visibility
                    </label>
                    <select
                      value={defaultProjectVisibility}
                      onChange={(e) => setDefaultProjectVisibility(e.target.value)}
                      disabled={!isOrgAdmin}
                      className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
                    >
                      <option value="private">Private (Invite only)</option>
                      <option value="internal">Internal (All Org Members)</option>
                      <option value="public">Public (External Access)</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/40 border border-slate-100 dark:border-slate-800 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200">Allow Public Bug Portals</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Enable external customers to report issues without requiring a full team seat
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={allowPublicProjects}
                    onChange={(e) => setAllowPublicProjects(e.target.checked)}
                    disabled={!isOrgAdmin}
                    className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 disabled:opacity-60"
                  />
                </label>
              </div>

              {isOrgAdmin && (
                <div className="pt-4 flex justify-end">
                  <button
                    type="submit"
                    disabled={isSavingOrg}
                    className="flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm disabled:opacity-60"
                  >
                    {isSavingOrg ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    Save Organization Settings
                  </button>
                </div>
              )}
            </form>
          </div>

          {/* Quick Links Card */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Link
              to="/org/members"
              className="flex items-center justify-between p-4 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 dark:hover:border-indigo-500 transition-all group"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-slate-800 dark:text-white">Team Members</h4>
                  <p className="text-xs text-slate-400">Manage invitations and role permissions</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:translate-x-1 transition-transform" />
            </Link>

            <Link
              to="/billing"
              className="flex items-center justify-between p-4 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 dark:hover:border-indigo-500 transition-all group"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-violet-50 dark:bg-violet-900/30 flex items-center justify-center text-violet-600 dark:text-violet-400">
                  <CreditCard className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-slate-800 dark:text-white">Subscription & Billing</h4>
                  <p className="text-xs text-slate-400">Review plan quotas and seat allocation</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:translate-x-1 transition-transform" />
            </Link>
          </div>
        </div>
      )}

      {/* Tab 2: Account & Profile */}
      {activeTab === 'account' && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm">
          <div className="pb-4 border-b border-slate-100 dark:border-slate-700/60 mb-5">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Personal Profile</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Update your identity details, timezone, and preferred language
            </p>
          </div>

          <form onSubmit={handleProfileSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                  First Name
                </label>
                <input
                  type="text"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                  Last Name
                </label>
                <input
                  type="text"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                Display Name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                  Timezone
                </label>
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="UTC">UTC (Coordinated Universal Time)</option>
                  <option value="America/New_York">Eastern Time (US & Canada)</option>
                  <option value="America/Chicago">Central Time (US & Canada)</option>
                  <option value="America/Los_Angeles">Pacific Time (US & Canada)</option>
                  <option value="Asia/Kolkata">India Standard Time (IST)</option>
                  <option value="Europe/London">London, UK</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                  Locale
                </label>
                <select
                  value={locale}
                  onChange={(e) => setLocale(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="en">English (US)</option>
                  <option value="es">Español</option>
                  <option value="fr">Français</option>
                  <option value="de">Deutsch</option>
                </select>
              </div>
            </div>

            <div className="pt-4 flex justify-end">
              <button
                type="submit"
                disabled={isSavingProfile}
                className="flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm disabled:opacity-60"
              >
                {isSavingProfile ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save Profile
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Tab 3: Security & Access */}
      {activeTab === 'security' && (
        <div className="max-w-2xl bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm">
          <div className="pb-4 border-b border-slate-100 dark:border-slate-700/60 mb-5">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Security & Password</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Change your password to keep your account safe
            </p>
          </div>

          <form onSubmit={handleChangePassword} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                Current Password
              </label>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••"
                required
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                New Password
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 characters"
                required
                minLength={8}
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                Confirm New Password
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                required
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="pt-3">
              <button
                type="submit"
                disabled={isChangingPassword}
                className="w-full flex items-center justify-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm disabled:opacity-60"
              >
                {isChangingPassword ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                Change Password
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Tab 4: Plan & Limits */}
      {activeTab === 'billing' && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-700/60">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Active Plan & Quotas</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Current subscription plan and capacity limits
              </p>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700">
              {currentOrg?.plan || 'Free'} Plan
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-700">
              <p className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Seat Limit</p>
              <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
                {currentOrg?.seatLimit || 5} <span className="text-xs font-normal text-slate-400">Users</span>
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-700">
              <p className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Project Limit</p>
              <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
                {currentOrg?.projectLimit || 3} <span className="text-xs font-normal text-slate-400">Active</span>
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-700">
              <p className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Storage Allocation</p>
              <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
                1 <span className="text-xs font-normal text-slate-400">GB</span>
              </p>
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <Link
              to="/billing"
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors"
            >
              <CreditCard className="w-4 h-4" /> Manage Subscription & Invoices
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}

