import { useEffect, useMemo, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import {
  Globe, ShieldCheck, Lock, Settings2, Layers, Monitor, Tablet, Smartphone, Gauge, ShieldAlert, FileJson,
  Sparkles, AlertTriangle, CheckCircle2, XCircle, Play, ChevronLeft, Info, RefreshCw, Terminal, KeyRound, ChevronDown, ChevronRight,
} from 'lucide-react'
import { startUrlTest, getCapabilities, checkTools, listProjects, listTestPlans, uploadCollection, uploadEnvironment } from '../../services/labApi'
import { useAuth } from '../../context/AuthContext'
import { Card } from '../../components/lab/LabShared'
import { useQueryClient } from '@tanstack/react-query'

const SCOPES = [
  { value: 'page', label: 'Page checks', desc: 'Load, HTTP status, redirects, title/h1, assets, console & network errors, load time', locked: true },
  { value: 'elements', label: 'Element testing', desc: 'Links, buttons, inputs, dropdowns, toggles, tabs, accordions, menus — safe interactions only' },
  { value: 'forms', label: 'Form validation', desc: 'Empty submit, required fields, invalid email, min/max values' },
  { value: 'responsive', label: 'Responsive layout', desc: 'Overflow, off-screen controls, overlap, small text, mobile navigation' },
  { value: 'accessibility', label: 'Accessibility (axe-core)', desc: 'WCAG 2.1 A/AA rules, labels, ARIA, contrast, keyboard focus' },
  { value: 'security_headers', label: 'Security headers', desc: 'CSP, HSTS, X-Content-Type-Options, framing, cookies, version disclosure' },
  { value: 'ai_scenarios', label: 'AI test scenarios (Gemini)', desc: 'Gemini proposes scenarios from the real element inventory; they are executed and need human review' },
]
const VIEWPORTS = [
  { value: 'desktop', label: 'Desktop', icon: Monitor, size: '1366×768' },
  { value: 'tablet', label: 'Tablet', icon: Tablet, size: '768×1024' },
  { value: 'mobile', label: 'Mobile', icon: Smartphone, size: '375×812' },
]
const ENVIRONMENTS = ['production', 'staging', 'testing', 'qa', 'development']

const Field = ({ label, hint, error, children, required }) => (
  <div>
    <label className="form-label">{label}{required && <span className="text-red-500"> *</span>}</label>
    {children}
    {hint && !error && <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{hint}</p>}
    {error && <p className="form-error">{error}</p>}
  </div>
)

const Toggle = ({ checked, onChange, label, desc, disabled }) => (
  <label className={`flex items-start gap-3 p-3 rounded-xl border transition-colors ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'} ${checked ? 'border-indigo-300 bg-indigo-50/60 dark:border-indigo-700 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'}`}>
    <input type="checkbox" className="mt-0.5 h-4 w-4 rounded text-indigo-600" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <span>
      <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">{label}</span>
      {desc && <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">{desc}</span>}
    </span>
  </label>
)

const Cap = ({ ok, label, hint }) => (
  <div className="flex items-center gap-2 text-xs" title={hint}>
    {ok ? <CheckCircle2 className="h-3.5 w-3.5 text-green-500" /> : <XCircle className="h-3.5 w-3.5 text-slate-400" />}
    <span className={ok ? 'text-slate-700 dark:text-slate-200' : 'text-slate-400'}>{label}</span>
  </div>
)

export default function LabUrlTestPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { currentOrg } = useAuth()
  const [submitting, setSubmitting] = useState(false)
  const [checkingTools, setCheckingTools] = useState(false)
  const [openInstall, setOpenInstall] = useState({})
  const [errors, setErrors] = useState({})
  const [collection, setCollection] = useState(null)
  const [environment, setEnvironment] = useState(null)
  const [form, setForm] = useState({
    testingProjectName: '', targetUrl: '', project: '', testPlan: '', targetEnvironment: 'staging', browser: 'chromium',
    authRequired: false, loginUrl: '', username: '', password: '',
    scope: ['page', 'elements', 'forms', 'responsive', 'accessibility', 'security_headers', 'ai_scenarios'],
    maxPages: 10, maxDepth: 2, viewports: ['desktop', 'tablet', 'mobile'], aiPageLimit: 5, maxElementTestsPerPage: 40,
    allowFormSubmission: false, visualRegression: false, routes: '', executionTimeout: '',
    tools: [], vus: 5, durationSec: 20, loadTestAuthorized: false, authorizationConfirmed: false,
  })
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  const toggleIn = (k, v, on) => setForm((f) => ({ ...f, [k]: on ? [...new Set([...f[k], v])] : f[k].filter((x) => x !== v) }))

  const { data: capRes } = useQuery({ queryKey: ['lab-capabilities'], queryFn: () => getCapabilities(false), staleTime: 60000 })
  const caps = capRes?.data?.data
  const recheckTools = async () => {
    setCheckingTools(true)
    try {
      const r = await checkTools()
      qc.setQueryData(['lab-capabilities'], r)
      toast.success('Tool availability refreshed')
    } catch (err) {
      toast.error(err.message || 'Could not refresh tool availability')
    } finally {
      setCheckingTools(false)
    }
  }
  const { data: projectsRes } = useQuery({ queryKey: ['projects-list', currentOrg?._id], queryFn: listProjects, enabled: !!currentOrg })
  const projects = projectsRes?.data?.data?.projects ?? []
  const { data: plansRes } = useQuery({ queryKey: ['test-plans-list', currentOrg?._id, form.project], queryFn: () => listTestPlans(form.project), enabled: !!form.project })
  const testPlans = (plansRes?.data?.data?.testPlans ?? []).filter((p) => !form.project || String(p.project?._id || p.project) === form.project)

  useEffect(() => { if (!form.project && projects.length === 1) set('project', projects[0]._id) }, [projects, form.project])
  useEffect(() => { if (form.targetEnvironment === 'production' && form.allowFormSubmission) set('allowFormSubmission', false) }, [form.targetEnvironment, form.allowFormSubmission])

  const host = useMemo(() => { try { return new URL(form.targetUrl).hostname } catch { return '' } }, [form.targetUrl])
  const needsLoadAuth = form.tools.some((t) => ['k6', 'zap_baseline'].includes(t))
  // Same formula as server/services/lab/timeEstimate.js (the server applies it when no limit is entered)
  const estimate = useMemo(() => {
    const s = new Set(form.scope.length ? form.scope : ['page', 'elements', 'forms', 'responsive', 'accessibility', 'security_headers', 'ai_scenarios'])
    const pages = Math.max(1, Number(form.maxPages) || 1)
    let perPage = 30
    if (s.has('elements')) perPage += Number(form.maxElementTestsPerPage) || 0
    if (s.has('forms')) perPage += 15
    if (s.has('responsive')) perPage += 10 * Math.max(1, form.viewports.length)
    if (s.has('accessibility')) perPage += 10
    const aiPages = s.has('ai_scenarios') && caps?.ai?.configured !== false ? Math.min(pages, Math.max(0, Number(form.aiPageLimit) || 0)) : 0
    let tools = 0
    if (form.tools.includes('k6')) tools += (Number(form.durationSec) || 20) + 60
    if (form.tools.includes('zap_baseline')) tools += 330
    if (form.tools.includes('newman')) tools += 120
    return Math.min(3600, Math.max(180, 120 + pages * perPage + aiPages * 120 + tools))
  }, [form.scope, form.maxPages, form.maxElementTestsPerPage, form.viewports, form.aiPageLimit, form.tools, form.durationSec, caps])
  const limitTooLow = Number(form.executionTimeout) > 0 && Number(form.executionTimeout) * 60 < estimate

  const validate = () => {
    const e = {}
    if (!form.project) e.project = 'Select the project these results belong to'
    let u
    try { u = new URL(form.targetUrl) } catch { e.targetUrl = 'Enter a full URL, e.g. https://staging.example.com' }
    if (u && !['http:', 'https:'].includes(u.protocol)) e.targetUrl = 'Only http:// and https:// URLs can be tested'
    if (form.authRequired) {
      if (!form.loginUrl) e.loginUrl = 'Login URL is required'
      if (!form.username) e.username = 'Test username is required'
      if (!form.password) e.password = 'Test password is required'
    }
    if (form.tools.includes('newman') && !collection) e.collection = 'Upload a Postman collection'
    if (needsLoadAuth && !form.loadTestAuthorized) e.loadTestAuthorized = 'Confirm authorization for load/security scanning'
    if (!form.authorizationConfirmed) e.authorizationConfirmed = 'You must confirm you own or are authorized to test this website'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const onCollection = async (file) => {
    if (!file) return
    try {
      const r = await uploadCollection(file)
      setCollection(r.data.data.collection)
      toast.success(`Collection "${r.data.data.collection.name}" uploaded`)
    } catch (err) { toast.error(err.message || 'Collection upload failed') }
  }

  const onEnvironment = async (file) => {
    if (!file) return
    try {
      const r = await uploadEnvironment(file)
      setEnvironment(r.data.data.environment)
      toast.success(`Environment "${r.data.data.environment.name}" encrypted & uploaded`)
    } catch (err) { toast.error(err.message || 'Environment upload failed') }
  }

  const submit = async (ev) => {
    ev.preventDefault()
    if (!validate()) { toast.error('Please fix the highlighted fields'); return }
    setSubmitting(true)
    try {
      const body = {
        project: form.project, testingProjectName: form.testingProjectName.trim() || undefined, targetUrl: form.targetUrl.trim(),
        targetEnvironment: form.targetEnvironment, browser: form.browser, testPlan: form.testPlan || undefined,
        authRequired: form.authRequired, scope: form.scope, maxPages: Number(form.maxPages), maxDepth: Number(form.maxDepth),
        viewports: form.viewports.length ? form.viewports : ['desktop'], aiPageLimit: Number(form.aiPageLimit),
        maxElementTestsPerPage: Number(form.maxElementTestsPerPage), allowFormSubmission: form.allowFormSubmission,
        visualRegression: form.visualRegression, routes: form.routes.split(/[\n,]/).map((r) => r.trim()).filter(Boolean),
        tools: form.tools, authorizationConfirmed: form.authorizationConfirmed,
      }
      if (form.authRequired) Object.assign(body, { loginUrl: form.loginUrl.trim(), testCredentials: { username: form.username, password: form.password } })
      if (form.executionTimeout) body.executionTimeout = Number(form.executionTimeout) * 60
      if (form.tools.includes('k6')) body.performance = { vus: Number(form.vus), durationSec: Number(form.durationSec) }
      if (form.tools.includes('newman')) {
        body.postmanCollectionId = collection?._id
        if (environment?._id) body.postmanEnvironmentId = environment._id
      }
      if (needsLoadAuth) body.loadTestAuthorized = form.loadTestAuthorized
      const res = await startUrlTest(body)
      setForm((f) => ({ ...f, password: '' })) // never keep the secret in memory longer than needed
      toast.success('Website testing queued')
      navigate(`/lab/jobs/${res.data.data.job._id}`)
    } catch (err) {
      const details = err.details?.length ? `: ${err.details.map((d) => `${d.field} ${d.message}`).join('; ')}` : ''
      toast.error(`${err.message || 'Could not start testing'}${details}`)
    } finally {
      setSubmitting(false)
    }
  }

  const TOOL_STATUS_BADGE = {
    available: { label: 'Available', cls: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' },
    not_installed: { label: 'Not Installed', cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' },
    docker_unavailable: { label: 'Docker Unavailable', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' },
    configuration_required: { label: 'Configuration Required', cls: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300' },
  }

  const toolRow = (key, label, desc, Icon) => {
    const t = caps?.tools?.[key]
    const checked = form.tools.includes(key)
    const needsConfig = key === 'newman' && checked && !collection
    const effectiveStatus = needsConfig ? 'configuration_required' : (t?.status || (t?.available ? 'available' : 'not_installed'))
    const badge = TOOL_STATUS_BADGE[effectiveStatus] || TOOL_STATUS_BADGE.not_installed
    const available = Boolean(t?.available)
    const showGuide = Boolean(openInstall[key])
    const modeLabel = t?.executionMethodLabel
      || (t?.executionMode === 'docker' ? 'Docker' : t?.executionMode === 'native' ? (caps?.os === 'win32' ? 'Native Windows' : 'Native') : 'Unavailable')
    const lastCheck = t?.lastCheckedAt ? new Date(t.lastCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'

    return (
      <div className={`rounded-xl border p-3 space-y-2.5 transition-colors ${checked ? 'border-indigo-300 bg-indigo-50/40 dark:border-indigo-700 dark:bg-indigo-950/20' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60'}`}>
        <label className={`flex items-start gap-2.5 ${!available && caps ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
          <input type="checkbox" className="mt-0.5 h-4 w-4 rounded text-indigo-600" checked={checked} disabled={caps ? !available : false}
            onChange={(e) => toggleIn('tools', key, e.target.checked)} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="flex items-center gap-1.5 text-sm font-medium text-slate-800 dark:text-slate-100">
                <Icon className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" /> {label}
              </span>
              {caps && <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${badge.cls}`}>{badge.label}</span>}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{desc}</p>
          </div>
        </label>

        {t && (
          <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] pt-2 border-t border-slate-100 dark:border-slate-800">
            <dt className="text-slate-500 dark:text-slate-400">Status</dt>
            <dd className="text-right font-medium text-slate-700 dark:text-slate-200">{t.installed ? 'Installed' : 'Not Installed'}</dd>
            <dt className="text-slate-500 dark:text-slate-400">Mode</dt>
            <dd className="text-right font-medium text-slate-700 dark:text-slate-200">{modeLabel}</dd>
            <dt className="text-slate-500 dark:text-slate-400">Version</dt>
            <dd className="text-right font-mono text-slate-700 dark:text-slate-200">{t.version ? `v${t.version}` : '—'}</dd>
            <dt className="text-slate-500 dark:text-slate-400">Checked</dt>
            <dd className="text-right text-slate-600 dark:text-slate-300">{lastCheck}</dd>
            <dt className="text-slate-500 dark:text-slate-400 col-span-2">Executable path</dt>
            <dd className="col-span-2 font-mono text-[10px] text-slate-600 dark:text-slate-300 truncate bg-slate-50 dark:bg-slate-800/80 px-2 py-1 rounded" title={t.executablePath || 'Not found'}>
              {t.executablePath || 'Not found on worker host'}
            </dd>
          </dl>
        )}

        {t?.missingRequirement && (
          <p className="text-[11px] text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/30 rounded-lg px-2 py-1">{t.missingRequirement}</p>
        )}

        {t && (
          <div>
            <button type="button" onClick={() => setOpenInstall((o) => ({ ...o, [key]: !o[key] }))}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline">
              {showGuide ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              {t.available ? 'Setup & execution details' : 'Installation instructions'}
            </button>
            {(showGuide || !t.available) && t.installInstructions && (
              <div className="mt-1.5 rounded-lg bg-slate-950 text-slate-200 p-2 text-[10px] font-mono space-y-1 overflow-x-auto">
                <div className="text-slate-400 font-sans">OS: {t.installInstructions.os} · Native:</div>
                {t.installInstructions.nativeCommands.map((cmd) => <div key={cmd} className="select-all">$ {cmd}</div>)}
                <div className="text-slate-400 font-sans pt-1">Docker option:</div>
                <div className="select-all">$ {t.installInstructions.dockerCommand}</div>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <Link to="/lab" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-indigo-600 mb-3"><ChevronLeft className="h-4 w-4" /> Testing Lab</Link>
      <div className="flex items-start justify-between gap-4 mb-6 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-xl bg-indigo-100 dark:bg-indigo-900/40 flex items-center justify-center"><Globe className="h-5 w-5 text-indigo-600 dark:text-indigo-400" /></div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">Test a Website</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">Crawl the site, test every reachable page and element with Playwright, and record evidence for each finding.</p>
          </div>
        </div>
      </div>

      <form onSubmit={submit} className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card title="Target" icon={Globe}>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Testing project name" hint="Shown in history and reports">
                <input className="form-input" value={form.testingProjectName} onChange={(e) => set('testingProjectName', e.target.value)} placeholder={host || 'Marketing site — release 2.4'} maxLength={300} />
              </Field>
              <Field label="Website URL" required error={errors.targetUrl} hint="Private, internal and cloud-metadata addresses are blocked">
                <input className="form-input" type="url" value={form.targetUrl} onChange={(e) => set('targetUrl', e.target.value)} placeholder="https://staging.example.com" required />
              </Field>
              <Field label="Project" required error={errors.project}>
                <select className="form-input" value={form.project} onChange={(e) => setForm((f) => ({ ...f, project: e.target.value, testPlan: '' }))}>
                  <option value="">Select project…</option>
                  {projects.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.key})</option>)}
                </select>
              </Field>
              <Field label="Link to test plan" hint="Optional — results are added to a Test Run">
                <select className="form-input" value={form.testPlan} onChange={(e) => set('testPlan', e.target.value)} disabled={!form.project}>
                  <option value="">None</option>
                  {testPlans.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
                </select>
              </Field>
              <Field label="Target environment">
                <select className="form-input" value={form.targetEnvironment} onChange={(e) => set('targetEnvironment', e.target.value)}>
                  {ENVIRONMENTS.map((e) => <option key={e} value={e}>{e[0].toUpperCase() + e.slice(1)}</option>)}
                </select>
              </Field>
              <Field label="Browser" hint="Chromium is installed by default; Firefox/WebKit need `npx playwright install`">
                <select className="form-input" value={form.browser} onChange={(e) => set('browser', e.target.value)}>
                  <option value="chromium">Chromium</option><option value="firefox">Firefox</option><option value="webkit">WebKit (Safari)</option>
                </select>
              </Field>
            </div>
          </Card>

          <Card title="Authentication" icon={Lock}>
            <Toggle checked={form.authRequired} onChange={(v) => set('authRequired', v)} label="The site requires login" desc="Use a dedicated test account — never a real user's credentials" />
            {form.authRequired && (
              <div className="grid sm:grid-cols-3 gap-4 mt-4">
                <Field label="Login URL" required error={errors.loginUrl}><input className="form-input" value={form.loginUrl} onChange={(e) => set('loginUrl', e.target.value)} placeholder="/login" /></Field>
                <Field label="Test email / username" required error={errors.username}><input className="form-input" autoComplete="off" value={form.username} onChange={(e) => set('username', e.target.value)} /></Field>
                <Field label="Test password" required error={errors.password} hint="Encrypted at rest, masked in screenshots, redacted from logs">
                  <input className="form-input" type="password" autoComplete="new-password" value={form.password} onChange={(e) => set('password', e.target.value)} />
                </Field>
              </div>
            )}
          </Card>

          <Card title="Testing scope" icon={Layers}>
            <div className="grid sm:grid-cols-2 gap-3">
              {SCOPES.map((s) => (
                <Toggle key={s.value} checked={form.scope.includes(s.value)} disabled={s.locked || (s.value === 'ai_scenarios' && caps && !caps.ai?.configured)}
                  onChange={(on) => toggleIn('scope', s.value, on)} label={s.label}
                  desc={s.value === 'ai_scenarios' && caps && !caps.ai?.configured ? 'GEMINI_API_KEY is not configured on the server' : s.desc} />
              ))}
            </div>
            <div className="mt-4 space-y-3">
              <Toggle checked={form.allowFormSubmission} onChange={(v) => set('allowFormSubmission', v)} disabled={form.targetEnvironment === 'production'}
                label="Allow form submission with test data" desc={form.targetEnvironment === 'production' ? 'Disabled for production targets' : 'Submits non-password forms with obvious test values. Destructive buttons are never clicked.'} />
              <Toggle checked={form.visualRegression} onChange={(v) => set('visualRegression', v)} label="Visual regression" desc="Compare desktop, tablet and mobile screenshots (the selected viewports) against approved baselines — approve one per viewport from any run's Coverage tab" />
            </div>
          </Card>

          <Card title="Advanced tools (optional)" icon={Settings2} actions={(
            <button type="button" onClick={recheckTools} disabled={checkingTools}
              className="btn-secondary text-xs py-1 px-2.5 flex items-center gap-1.5">
              <RefreshCw className={`h-3.5 w-3.5 ${checkingTools ? 'animate-spin' : ''}`} />
              {checkingTools ? 'Checking…' : 'Check Again'}
            </button>
          )}>
            {caps?.runtimes && (
              <div className="mb-3 flex flex-wrap gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">OS: <strong>{caps.os}</strong></span>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">Node: <strong>v{caps.runtimes.node?.version}</strong></span>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">npm: <strong>{caps.runtimes.npm?.available ? `v${caps.runtimes.npm.version}` : 'missing'}</strong></span>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">Java: <strong>{caps.runtimes.java?.available ? caps.runtimes.java.version || 'installed' : 'missing'}</strong></span>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">Docker: <strong>{caps.docker ? 'running' : 'unavailable (native fallback active)'}</strong></span>
              </div>
            )}
            <div className="grid sm:grid-cols-3 gap-3">
              {toolRow('k6', 'k6 load test', 'Virtual users hitting the start URL', Gauge)}
              {toolRow('zap_baseline', 'OWASP ZAP baseline', 'Passive scan — no active attacks', ShieldAlert)}
              {toolRow('newman', 'Postman / Newman', 'Run an API collection', FileJson)}
            </div>
            {form.tools.includes('k6') && (
              <div className="grid grid-cols-2 gap-4 mt-4">
                <Field label="Virtual users (1–50)"><input type="number" min={1} max={50} className="form-input" value={form.vus} onChange={(e) => set('vus', e.target.value)} /></Field>
                <Field label="Duration seconds (5–120)"><input type="number" min={5} max={120} className="form-input" value={form.durationSec} onChange={(e) => set('durationSec', e.target.value)} /></Field>
              </div>
            )}
            {form.tools.includes('newman') && (
              <div className="grid sm:grid-cols-2 gap-4 mt-4">
                <Field label="Postman collection (v2 JSON)" required error={errors.collection} hint="Every request host is SSRF-checked before Newman runs">
                  <input type="file" accept=".json,application/json" onChange={(e) => onCollection(e.target.files?.[0])} className="text-sm text-slate-700 dark:text-slate-200" />
                  {collection && <p className="text-xs text-green-600 dark:text-green-400 mt-1">Uploaded: {collection.name}</p>}
                </Field>
                <Field label="Postman environment (optional JSON)" hint="Encrypted at rest (AES-256-GCM); secret values are redacted from all logs and reports">
                  <input type="file" accept=".json,application/json" onChange={(e) => onEnvironment(e.target.files?.[0])} className="text-sm text-slate-700 dark:text-slate-200" />
                  {environment && (
                    <p className="text-xs text-green-600 dark:text-green-400 mt-1 flex items-center gap-1">
                      <KeyRound className="h-3 w-3" /> {environment.name} ({environment.variableCount} vars, {environment.secretCount} secret)
                    </p>
                  )}
                </Field>
              </div>
            )}
            {needsLoadAuth && (
              <div className="mt-4">
                <Toggle checked={form.loadTestAuthorized} onChange={(v) => set('loadTestAuthorized', v)} label="I have explicit permission to load test / security scan this target"
                  desc="Never run these against third-party or shared production systems without written permission." />
                {errors.loadTestAuthorized && <p className="form-error">{errors.loadTestAuthorized}</p>}
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Crawl limits" icon={Settings2}>
            <div className="space-y-4">
              <Field label={`Maximum pages: ${form.maxPages}`}><input type="range" min={1} max={100} value={form.maxPages} onChange={(e) => set('maxPages', e.target.value)} className="w-full accent-indigo-600" /></Field>
              <Field label={`Maximum crawl depth: ${form.maxDepth}`} hint="0 = only the start URL"><input type="range" min={0} max={5} value={form.maxDepth} onChange={(e) => set('maxDepth', e.target.value)} className="w-full accent-indigo-600" /></Field>
              <Field label="Element interactions per page"><input type="number" min={0} max={200} className="form-input" value={form.maxElementTestsPerPage} onChange={(e) => set('maxElementTestsPerPage', e.target.value)} /></Field>
              {form.scope.includes('ai_scenarios') && (
                <Field label="Pages sent to Gemini" hint="Each page = 1 AI request; keeps API usage bounded"><input type="number" min={0} max={20} className="form-input" value={form.aiPageLimit} onChange={(e) => set('aiPageLimit', e.target.value)} /></Field>
              )}
              <Field label="Extra routes (SPA)" hint="One per line, e.g. /dashboard — for routes not linked with <a href>">
                <textarea rows={3} className="form-input font-mono text-xs" value={form.routes} onChange={(e) => set('routes', e.target.value)} placeholder={'/dashboard\n/settings'} />
              </Field>
              <Field label="Max execution time (minutes)" hint={`Leave empty for the default ≈ ${Math.ceil(estimate / 60)} min, based on pages, scope, viewports, AI pages and tools selected`}>
                <input type="number" min={1} max={60} className="form-input" value={form.executionTimeout} onChange={(e) => set('executionTimeout', e.target.value)} placeholder={String(Math.ceil(estimate / 60))} />
                {limitTooLow && (
                  <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                    Below the ≈ {Math.ceil(estimate / 60)} min this configuration usually needs. The run may stop early and later steps (AI scenarios, k6, ZAP) may not run.
                  </p>
                )}
              </Field>
            </div>
          </Card>

          <Card title="Viewports" icon={Monitor}>
            <div className="grid grid-cols-3 gap-2">
              {VIEWPORTS.map(({ value, label, icon: Icon, size }) => {
                const on = form.viewports.includes(value)
                return (
                  <button type="button" key={value} onClick={() => toggleIn('viewports', value, !on)} aria-pressed={on}
                    className={`p-2.5 rounded-xl border text-center transition-colors ${on ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 dark:border-indigo-700' : 'border-slate-200 dark:border-slate-700'}`}>
                    <Icon className={`h-5 w-5 mx-auto ${on ? 'text-indigo-600' : 'text-slate-400'}`} />
                    <span className="block text-xs font-medium mt-1 text-slate-700 dark:text-slate-200">{label}</span>
                    <span className="block text-[10px] text-slate-400">{size}</span>
                  </button>
                )
              })}
            </div>
          </Card>

          <Card title="Worker capabilities" icon={Info} actions={(
            <button type="button" onClick={recheckTools} disabled={checkingTools} className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1">
              <RefreshCw className={`h-3 w-3 ${checkingTools ? 'animate-spin' : ''}`} /> Check availability
            </button>
          )}>
            {caps ? (
              <div className="space-y-1.5">
                <Cap ok={caps.playwright} label="Playwright browser engine" />
                <Cap ok={caps.axe} label="axe-core accessibility" />
                <Cap ok={caps.ai?.configured} label={caps.ai?.configured ? `Gemini (${caps.ai.model})` : 'Gemini AI (not configured)'} />
                <Cap ok={caps.docker} label={caps.docker ? 'Docker engine (containers & ZIP sandbox)' : 'Docker unavailable (ZIP sandbox disabled)'} />
                <Cap ok={caps.tools?.k6?.available} label={`k6 Load Test (${caps.tools?.k6?.available ? (caps.tools.k6.executionMethodLabel || caps.tools.k6.executionMode) : caps.tools?.k6?.status?.replace('_', ' ') || 'unavailable'})`} />
                <Cap ok={caps.tools?.zap_baseline?.available} label={`OWASP ZAP (${caps.tools?.zap_baseline?.available ? (caps.tools.zap_baseline.executionMethodLabel || caps.tools.zap_baseline.executionMode) : caps.tools?.zap_baseline?.status?.replace('_', ' ') || 'unavailable'})`} />
                <Cap ok={caps.tools?.newman?.available} label={`Postman / Newman (${caps.tools?.newman?.available ? (caps.tools.newman.executionMethodLabel || caps.tools.newman.executionMode) : caps.tools?.newman?.status?.replace('_', ' ') || 'unavailable'})`} />
                <Cap ok={caps.smtp} label="SMTP email reports" />
              </div>
            ) : <div className="skeleton h-24 rounded-lg" />}
          </Card>

          <section className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3">
            <div className="flex gap-2 text-amber-800 dark:text-amber-200 text-sm font-semibold"><ShieldCheck className="h-4 w-4 mt-0.5" /> Authorization</div>
            <p className="text-xs text-amber-800/90 dark:text-amber-200/80">
              The crawler stays on <strong>{host || 'the target site'}</strong>, honours robots.txt, never visits logout/delete/checkout routes and never activates destructive buttons.
              Testing a site you do not own or have permission to test may be illegal.
            </p>
            <label className="flex items-start gap-2 text-sm text-amber-900 dark:text-amber-100 cursor-pointer">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={form.authorizationConfirmed} onChange={(e) => set('authorizationConfirmed', e.target.checked)} />
              I own this website or have explicit permission to test it.
            </label>
            {errors.authorizationConfirmed && <p className="form-error">{errors.authorizationConfirmed}</p>}
            {form.targetEnvironment === 'production' && (
              <p className="flex gap-1.5 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> Production target: forms will not be submitted.</p>
            )}
          </section>

          <button type="submit" disabled={submitting || (caps && !caps.playwright)} className="btn-primary w-full flex items-center justify-center gap-2 py-3 disabled:opacity-60">
            {submitting ? 'Starting…' : <><Play className="h-4 w-4" /> Start Website Testing</>}
          </button>
          {caps && !caps.playwright && <p className="text-xs text-red-600">Playwright is not installed on the worker: run <code>npm install playwright && npx playwright install chromium</code> in <code>server/</code>.</p>}
          {form.scope.includes('ai_scenarios') && caps?.ai?.configured && (
            <p className="text-xs text-slate-500 flex gap-1.5"><Sparkles className="h-3.5 w-3.5 text-fuchsia-500 shrink-0 mt-0.5" /> AI scenarios are stored as draft test cases pending review. Their results are labelled AI-generated.</p>
          )}
        </div>
      </form>
    </div>
  )
}
