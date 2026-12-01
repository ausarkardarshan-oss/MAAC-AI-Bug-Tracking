import { useState, useEffect } from 'react'
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom'
import { Bug, Send, Search, CheckCircle2, AlertCircle, ArrowLeft, Clock, ShieldCheck, Loader2 } from 'lucide-react'
import axios from 'axios'
import toast from 'react-hot-toast'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1'

export default function CustomerPortalPage() {
  const { orgSlug } = useParams()
  if (!orgSlug) return <PortalOrgPicker />
  return <OrgPortal orgSlug={orgSlug} />
}

// Shown at bare /portal: no org is assumed; the customer enters their organization's portal ID.
function PortalOrgPicker() {
  const navigate = useNavigate()
  const [slug, setSlug] = useState('')
  const go = (e) => {
    e.preventDefault()
    const s = slug.trim().toLowerCase()
    if (s) navigate(`/portal/${encodeURIComponent(s)}`)
  }
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
      <form onSubmit={go} className="bg-white border border-slate-200 rounded-2xl p-8 shadow-sm w-full max-w-md space-y-4">
        <div className="w-11 h-11 rounded-xl bg-indigo-600 flex items-center justify-center text-white">
          <Bug className="w-6 h-6" />
        </div>
        <h1 className="text-lg font-bold text-slate-900">Customer Defect Portal</h1>
        <p className="text-sm text-slate-600">Enter the portal ID your vendor gave you (e.g. <span className="font-mono">your-company</span>).</p>
        <input
          type="text"
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          placeholder="organization-id"
          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
          autoFocus
        />
        <button type="submit" className="btn-primary w-full py-2.5">Continue</button>
        <Link to="/login" className="block text-center text-xs text-indigo-600 hover:text-indigo-800">Team Sign In &rarr;</Link>
      </form>
    </div>
  )
}

function OrgPortal({ orgSlug }) {
  const [searchParams] = useSearchParams()
  const initialTicketId = searchParams.get('ticketId') || ''

  const [activeTab, setActiveTab] = useState(initialTicketId ? 'track' : 'report')
  const [portalInfo, setPortalInfo] = useState(null)
  const [loadingInfo, setLoadingInfo] = useState(true)

  // Report Form state
  const [form, setForm] = useState({
    customerName: '',
    customerEmail: '',
    projectKey: '',
    title: '',
    description: '',
    stepsToReproduce: '',
    expectedResult: '',
    actualResult: '',
    severity: 'medium',
    environment: {
      browser: '',
      os: '',
      device: '',
    },
  })
  const [submitting, setSubmitting] = useState(false)
  const [submittedTicket, setSubmittedTicket] = useState(null)

  // Track Ticket state
  const [ticketSearch, setTicketSearch] = useState(initialTicketId)
  const [trackingLoading, setTrackingLoading] = useState(false)
  const [trackedTicket, setTrackedTicket] = useState(null)
  const [trackError, setTrackError] = useState(null)

  useEffect(() => {
    // Fetch portal branding & active projects
    axios.get(`${API_BASE}/portal/${orgSlug}/info`)
      .then((res) => {
        setPortalInfo(res.data.data)
        if (res.data.data.projects?.length > 0) {
          setForm((prev) => ({ ...prev, projectKey: res.data.data.projects[0].key }))
        }
      })
      .catch(() => {
        // Fallback info if slug not found
        setPortalInfo({ organization: { name: 'Support Portal', slug: orgSlug }, projects: [] })
      })
      .finally(() => setLoadingInfo(false))

    // Auto-search if ticketId in query params
    if (initialTicketId) {
      handleLookupTicket(initialTicketId)
    }
  }, [orgSlug, initialTicketId])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!form.customerEmail || !form.title) {
      toast.error('Email and Title are required')
      return
    }

    setSubmitting(true)
    try {
      const res = await axios.post(`${API_BASE}/portal/${orgSlug}/submit`, form)
      setSubmittedTicket(res.data.data)
      toast.success('Bug report submitted successfully')
      setForm({
        customerName: '',
        customerEmail: '',
        projectKey: portalInfo?.projects?.[0]?.key || '',
        title: '',
        description: '',
        stepsToReproduce: '',
        expectedResult: '',
        actualResult: '',
        severity: 'medium',
        environment: { browser: '', os: '', device: '' },
      })
    } catch (err) {
      toast.error(err.response?.data?.error?.message || 'Failed to submit report')
    } finally {
      setSubmitting(false)
    }
  }

  const handleLookupTicket = async (idToSearch) => {
    const id = idToSearch || ticketSearch
    if (!id || !id.trim()) return

    setTrackingLoading(true)
    setTrackError(null)
    setTrackedTicket(null)

    try {
      const res = await axios.get(`${API_BASE}/portal/${orgSlug}/ticket/${encodeURIComponent(id.trim())}`)
      setTrackedTicket(res.data.data.ticket)
    } catch (err) {
      setTrackError(err.response?.data?.error?.message || 'Ticket not found. Check your tracking ID.')
    } finally {
      setTrackingLoading(false)
    }
  }

  const statusBadge = (st) => {
    const map = {
      intake: { bg: 'bg-slate-100 text-slate-700', label: 'Under Review' },
      new: { bg: 'bg-blue-100 text-blue-800', label: 'Accepted' },
      triaged: { bg: 'bg-purple-100 text-purple-800', label: 'Triaged' },
      in_progress: { bg: 'bg-indigo-100 text-indigo-800', label: 'In Progress' },
      ready_for_qa: { bg: 'bg-cyan-100 text-cyan-800', label: 'In QA Verification' },
      verified: { bg: 'bg-teal-100 text-teal-800', label: 'Verified' },
      resolved: { bg: 'bg-green-100 text-green-800', label: 'Resolved' },
      closed: { bg: 'bg-slate-100 text-slate-600', label: 'Closed' },
    }
    const cfg = map[st] || { bg: 'bg-slate-100 text-slate-700', label: st }
    return <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${cfg.bg}`}>{cfg.label}</span>
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-white font-bold text-sm shadow-sm">
              <Bug className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-base leading-tight text-slate-900">
                {portalInfo?.organization?.name || 'Customer Defect Portal'}
              </h1>
              <p className="text-xs text-slate-500">Public Defect &amp; Feedback Intake</p>
            </div>
          </div>
          <Link
            to="/login"
            className="text-xs font-medium text-indigo-600 hover:text-indigo-800 transition-colors flex items-center gap-1.5"
          >
            Team Sign In &rarr;
          </Link>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-8">
        {/* Navigation Tabs */}
        <div className="flex gap-2 border-b border-slate-200 pb-3 mb-6">
          <button
            onClick={() => { setActiveTab('report'); setSubmittedTicket(null) }}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'report'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-200/60'
            }`}
          >
            Submit Bug Report
          </button>
          <button
            onClick={() => setActiveTab('track')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'track'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-200/60'
            }`}
          >
            Track Ticket Status
          </button>
        </div>

        {/* Tab 1: Submit Form */}
        {activeTab === 'report' && (
          <div>
            {submittedTicket ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-xl mx-auto shadow-sm">
                <div className="w-14 h-14 bg-green-50 text-green-600 rounded-full flex items-center justify-center mx-auto mb-4">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h2 className="text-xl font-bold text-slate-900 mb-2">Report Submitted!</h2>
                <p className="text-sm text-slate-600 mb-6">
                  Thank you for reporting this issue. Our engineering team has been notified.
                </p>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-left mb-6 space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-500">Issue Key:</span>
                    <span className="font-mono font-bold text-slate-800">{submittedTicket.identifier}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-500">Tracking ID:</span>
                    <span className="font-mono text-indigo-600 break-all">{submittedTicket.customerTicketId}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-500">Status:</span>
                    <span className="font-semibold text-slate-700 capitalize">{submittedTicket.status}</span>
                  </div>
                </div>
                <div className="flex justify-center gap-3">
                  <button
                    onClick={() => {
                      setTicketSearch(submittedTicket.customerTicketId)
                      setActiveTab('track')
                      handleLookupTicket(submittedTicket.customerTicketId)
                    }}
                    className="btn-primary"
                  >
                    Track This Issue
                  </button>
                  <button
                    onClick={() => setSubmittedTicket(null)}
                    className="btn-secondary"
                  >
                    Submit Another Report
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Your Name</label>
                    <input
                      type="text"
                      placeholder="Jane Doe"
                      value={form.customerName}
                      onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Your Email *</label>
                    <input
                      type="email"
                      placeholder="jane@example.com"
                      value={form.customerEmail}
                      onChange={(e) => setForm({ ...form, customerEmail: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Severity / Impact</label>
                    <select
                      value={form.severity}
                      onChange={(e) => setForm({ ...form, severity: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                    >
                      <option value="low">Low — Minor cosmetic flaw or inconvenience</option>
                      <option value="medium">Medium — Feature works with workaround</option>
                      <option value="high">High — Important workflow impaired</option>
                      <option value="critical">Critical — Complete system or data loss</option>
                    </select>
                  </div>
                  {portalInfo?.projects?.length > 1 && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Affected Component</label>
                      <select
                        value={form.projectKey}
                        onChange={(e) => setForm({ ...form, projectKey: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                      >
                        {portalInfo.projects.map((p) => (
                          <option key={p.key} value={p.key}>{p.name} ({p.key})</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Issue Summary / Title *</label>
                  <input
                    type="text"
                    placeholder="e.g. Export button hangs indefinitely on Chrome macOS"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Detailed Description</label>
                  <textarea
                    rows={4}
                    placeholder="Describe what occurred, context, and any specific error messages..."
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 font-sans"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Steps to Reproduce</label>
                  <textarea
                    rows={3}
                    placeholder="1. Navigate to Settings&#10;2. Click on Profile tab&#10;3. Click Save Changes"
                    value={form.stepsToReproduce}
                    onChange={(e) => setForm({ ...form, stepsToReproduce: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Browser</label>
                    <input
                      type="text"
                      placeholder="e.g. Chrome 124"
                      value={form.environment.browser}
                      onChange={(e) => setForm({ ...form, environment: { ...form.environment, browser: e.target.value } })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Operating System</label>
                    <input
                      type="text"
                      placeholder="e.g. Windows 11, macOS Sonoma"
                      value={form.environment.os}
                      onChange={(e) => setForm({ ...form, environment: { ...form.environment, os: e.target.value } })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Device</label>
                    <input
                      type="text"
                      placeholder="e.g. Desktop / iPhone 15"
                      value={form.environment.device}
                      onChange={(e) => setForm({ ...form, environment: { ...form.environment, device: e.target.value } })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <ShieldCheck className="w-4 h-4 text-slate-500" />
                    <span>Your contact details are protected and never shared publicly.</span>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="btn-primary px-6 py-2.5 flex items-center gap-2"
                  >
                    {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    <span>Submit Report</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Tab 2: Track Ticket */}
        {activeTab === 'track' && (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Enter your Tracking Token or Issue Key
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="e.g. CLOUD-001 or 3fa85f64-5717-4562-b3fc-2c963f66afa6"
                    value={ticketSearch}
                    onChange={(e) => setTicketSearch(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleLookupTicket()}
                    className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 font-mono"
                  />
                </div>
                <button
                  onClick={() => handleLookupTicket()}
                  disabled={trackingLoading}
                  className="btn-primary px-5 py-2.5 flex items-center gap-2 shrink-0"
                >
                  {trackingLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  <span>Look Up</span>
                </button>
              </div>
            </div>

            {trackError && (
              <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800 flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{trackError}</span>
              </div>
            )}

            {trackedTicket && (
              <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
                <div className="flex items-start justify-between flex-wrap gap-2 pb-4 border-b border-slate-100">
                  <div>
                    <span className="font-mono text-xs font-bold text-slate-400">{trackedTicket.identifier}</span>
                    <h2 className="text-lg font-bold text-slate-900 mt-0.5">{trackedTicket.title}</h2>
                  </div>
                  <div>{statusBadge(trackedTicket.status)}</div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                  <div className="bg-slate-50 rounded-lg p-3">
                    <span className="text-slate-400 block mb-0.5">Reported On</span>
                    <span className="font-medium text-slate-700">
                      {new Date(trackedTicket.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-3">
                    <span className="text-slate-400 block mb-0.5">Last Updated</span>
                    <span className="font-medium text-slate-700">
                      {new Date(trackedTicket.updatedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-3">
                    <span className="text-slate-400 block mb-0.5">Severity</span>
                    <span className="font-medium capitalize text-slate-700">{trackedTicket.severity}</span>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-3">
                    <span className="text-slate-400 block mb-0.5">Resolved Date</span>
                    <span className="font-medium text-slate-700">
                      {trackedTicket.resolvedAt ? new Date(trackedTicket.resolvedAt).toLocaleDateString() : 'Pending'}
                    </span>
                  </div>
                </div>

                {trackedTicket.resolutionReason && (
                  <div className="bg-green-50 border border-green-200 rounded-xl p-4 text-xs text-green-900">
                    <span className="font-semibold block mb-1">Resolution Summary:</span>
                    <p>{trackedTicket.resolutionReason}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  )
}

