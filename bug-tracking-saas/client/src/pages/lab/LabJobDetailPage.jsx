import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { format } from 'date-fns'
import {
  ChevronLeft, Globe, Upload, Ban, RotateCw, RefreshCw, Terminal, Sparkles, LayoutDashboard, FolderTree, ListChecks,
  ClipboardCheck, Bug, Mail, CheckCircle2, Circle, Loader2, Package, AlertTriangle, ExternalLink, PieChart,
} from 'lucide-react'
import JobAllure from '../../components/lab/JobAllure'
import { getJob, getLogs, cancelJob, rerunJob } from '../../services/labApi'
import { useAuth } from '../../context/AuthContext'
import {
  Card, JobStatusBadge, ProgressBar, AiLabel, PHASES, ACTIVE_STATUSES, useLabSocket, fmtMs, jobLabel,
} from '../../components/lab/LabShared'
import JobCoverage from '../../components/lab/JobCoverage'
import JobFindings from '../../components/lab/JobFindings'
import JobTestCases from '../../components/lab/JobTestCases'
import JobBugs from '../../components/lab/JobBugs'
import JobReport from '../../components/lab/JobReport'
import { PageLoader } from '../../components/common/LoadingSpinner'
import EmptyState from '../../components/common/EmptyState'

// Mirrors server/middleware/labPermissions.js — the server enforces it, this only hides unusable buttons.
const ROLES = {
  run: ['org_owner', 'org_admin', 'project_manager', 'developer', 'qa_lead'],
  bugs: ['org_owner', 'org_admin', 'project_manager', 'developer', 'qa_lead'],
  assign: ['org_owner', 'org_admin', 'project_manager', 'qa_lead'],
  report: ['org_owner', 'org_admin', 'project_manager', 'qa_lead'],
  review: ['org_owner', 'org_admin', 'project_manager', 'qa_lead'],
}

const Stat = ({ label, value, tone = 'slate', hint }) => {
  const tones = { slate: 'text-slate-900 dark:text-white', green: 'text-green-600', red: 'text-red-600', orange: 'text-orange-600', violet: 'text-violet-600', indigo: 'text-indigo-600' }
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5" title={hint}>
      <div className={`text-2xl font-bold ${tones[tone]}`}>{value}</div>
      <div className="text-xs text-slate-500 mt-0.5">{label}</div>
    </div>
  )
}

function PhaseStepper({ phase, status }) {
  const idx = PHASES.findIndex((p) => p.key === phase)
  const done = !ACTIVE_STATUSES.includes(status)
  return (
    <ol className="grid grid-cols-3 md:grid-cols-6 gap-2">
      {PHASES.map((p, i) => {
        const state = done || i < idx ? 'done' : i === idx ? 'active' : 'todo'
        return (
          <li key={p.key} className={`flex items-center gap-1.5 text-xs rounded-lg px-2 py-1.5 ${state === 'active' ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 font-medium' : state === 'done' ? 'text-green-700 dark:text-green-400' : 'text-slate-400'}`}>
            {state === 'done' ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : state === 'active' ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" /> : <Circle className="h-3.5 w-3.5 shrink-0" />}
            <span className="truncate">{p.label}</span>
          </li>
        )
      })}
    </ol>
  )
}

export default function LabJobDetailPage() {
  const { jobId } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { currentOrg } = useAuth()
  const role = currentOrg?.memberRole
  const can = (k) => ROLES[k].includes(role)
  const [search] = useSearchParams()
  const [tab, setTab] = useState(search.get('tab') || 'overview')
  const [liveProgress, setLiveProgress] = useState(null)
  const [liveLogs, setLiveLogs] = useState([])
  const [busy, setBusy] = useState(false)

  const { data, isLoading, error } = useQuery({
    queryKey: ['lab-job', jobId],
    queryFn: () => getJob(jobId),
    refetchInterval: (q) => (ACTIVE_STATUSES.includes(q.state.data?.data?.data?.job?.status) ? 4000 : false),
  })
  const job = data?.data?.data?.job
  const checks = data?.data?.data?.checks ?? []
  const active = ACTIVE_STATUSES.includes(job?.status)

  const { data: logRes } = useQuery({ queryKey: ['lab-logs', jobId], queryFn: () => getLogs(jobId), enabled: can('run'), refetchInterval: active ? 6000 : false })
  const logs = useMemo(() => {
    const stored = logRes?.data?.data?.logs ?? []
    const seen = new Set(stored.map((l) => l.message))
    return [...stored, ...liveLogs.filter((l) => !seen.has(l.message))].slice(-300)
  }, [logRes, liveLogs])

  // live updates (Socket.IO); polling above is the fallback
  const handlers = useRef({})
  handlers.current = {
    'lab:job:progress': (p) => { if (p?.jobId === jobId) setLiveProgress((cur) => ({ ...(cur || {}), ...p.progress })) },
    'lab:job:log': (p) => { if (p?.jobId === jobId) setLiveLogs((l) => [...l.slice(-200), { at: new Date().toISOString(), level: p.level, message: p.message }]) },
    'lab:job:status': (p) => {
      if (p?.jobId !== jobId) return
      qc.invalidateQueries({ queryKey: ['lab-job', jobId] })
      if (!ACTIVE_STATUSES.includes(p.status)) ['lab-coverage', 'lab-checks', 'lab-cases', 'lab-potential-bugs', 'lab-logs'].forEach((k) => qc.invalidateQueries({ queryKey: [k, jobId] }))
    },
    'lab:bugs:created': (p) => { if (p?.jobId === jobId) qc.invalidateQueries({ queryKey: ['lab-job', jobId] }) },
  }
  useLabSocket(currentOrg?._id, handlers)
  useEffect(() => { if (!active) setLiveProgress(null) }, [active])

  const logBox = useRef(null)
  useEffect(() => { if (logBox.current) logBox.current.scrollTop = logBox.current.scrollHeight }, [logs.length])

  if (isLoading) return <PageLoader label="Loading testing run…" />
  if (error || !job) return <EmptyState title="Testing run not found" description={error?.message || 'It may belong to another organization.'} action={{ label: 'Back to history', onClick: () => navigate('/lab/jobs') }} />

  const progress = { ...(job.progress || {}), ...(liveProgress || {}) }
  const isWeb = job.jobType === 'website_url'
  const counts = {
    passed: checks.filter((c) => c.status === 'passed').length,
    failed: checks.filter((c) => c.status === 'failed').length,
    warning: checks.filter((c) => c.status === 'warning').length,
    blocked: checks.filter((c) => c.status === 'blocked').length,
    review: checks.filter((c) => c.status === 'needs_review').length,
    notTested: checks.filter((c) => ['not_tested', 'skipped'].includes(c.status)).length,
  }
  const judged = counts.passed + counts.failed + counts.warning

  const onCancel = async () => {
    if (!window.confirm('Stop this testing run? Results collected so far are kept.')) return
    setBusy(true)
    try { const r = await cancelJob(jobId); toast.success(r.data.data.immediate ? 'Cancelled' : 'Stopping… the current step is being aborted'); qc.invalidateQueries({ queryKey: ['lab-job', jobId] }) } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  const onRerun = async (onlyFailed) => {
    setBusy(true)
    try { const r = await rerunJob(jobId, onlyFailed); toast.success(onlyFailed ? 'Re-testing failed pages and test cases' : 'Run queued again'); navigate(`/lab/jobs/${r.data.data.job._id}`) } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }

  const TABS = [
    { key: 'overview', label: 'Overview', icon: LayoutDashboard },
    ...(isWeb ? [{ key: 'coverage', label: 'Coverage', icon: FolderTree }] : []),
    { key: 'findings', label: 'Findings', icon: ListChecks, count: counts.failed + counts.warning },
    ...(isWeb ? [{ key: 'cases', label: 'Test cases', icon: ClipboardCheck }] : []),
    { key: 'bugs', label: 'Bugs', icon: Bug, count: job.detectedBugs?.length || 0 },
    { key: 'report', label: 'Report & email', icon: Mail },
    { key: 'allure', label: 'Allure report', icon: PieChart },
  ]

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      <Link to="/lab/jobs" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-indigo-600"><ChevronLeft className="h-4 w-4" /> Testing history</Link>

      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3 min-w-0">
          <div className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 ${isWeb ? 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600' : 'bg-purple-100 dark:bg-purple-900/40 text-purple-600'}`}>{isWeb ? <Globe className="h-5 w-5" /> : <Upload className="h-5 w-5" />}</div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap"><h1 className="text-xl font-bold text-slate-900 dark:text-white truncate">{jobLabel(job)}</h1><JobStatusBadge status={job.status} /></div>
            <p className="text-sm text-slate-500 mt-0.5 flex flex-wrap gap-x-3">
              {isWeb ? <a href={job.targetUrl} target="_blank" rel="noreferrer noopener" className="hover:text-indigo-600 inline-flex items-center gap-1 break-all">{job.targetUrl} <ExternalLink className="h-3 w-3" /></a> : <span>{job.zipFileName}</span>}
              <span>{job.project?.name}</span>
              <span className="capitalize">{job.targetEnvironment}</span>
              {isWeb && <span className="capitalize">{job.browser}</span>}
              {job.config?.mode && job.config.mode !== 'crawl' && <span className="text-indigo-600">{job.config.mode === 'rerun' ? 'Rerun of failed tests' : 'Selected test cases'}</span>}
              {job.parentJob && <Link className="text-indigo-600 hover:underline" to={`/lab/jobs/${job.parentJob}`}>parent run</Link>}
            </p>
            {job.statusMessage && <p className="text-xs text-slate-500 mt-1">{job.statusMessage}</p>}
          </div>
        </div>
        {can('run') && (
          <div className="flex gap-2 flex-wrap">
            {data?.data?.data?.canCancel && <button disabled={busy} onClick={onCancel} className="btn-danger text-sm flex items-center gap-1.5"><Ban className="h-4 w-4" /> Stop test</button>}
            {!active && (job.failedTests > 0) && isWeb && <button disabled={busy} onClick={() => onRerun(true)} className="btn-secondary text-sm flex items-center gap-1.5"><RotateCw className="h-4 w-4" /> Rerun failed</button>}
            {!active && <button disabled={busy} onClick={() => onRerun(false)} className="btn-secondary text-sm flex items-center gap-1.5"><RefreshCw className="h-4 w-4" /> Run again</button>}
          </div>
        )}
      </div>

      {active && (
        <Card>
          <div className="space-y-3">
            <PhaseStepper phase={progress.phase} status={job.status} />
            <ProgressBar percent={progress.percent} />
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
              <span>{progress.percent || 0}%</span>
              {isWeb && <span>Pages discovered: <strong className="text-slate-700 dark:text-slate-200">{progress.pagesDiscovered || 0}</strong></span>}
              {isWeb && <span>Pages tested: <strong className="text-slate-700 dark:text-slate-200">{progress.pagesTested || 0}</strong> / {job.config?.maxPages}</span>}
              {progress.currentPage && <span className="truncate max-w-full">Now: <span className="font-mono">{progress.currentPage}</span></span>}
            </div>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-3 md:grid-cols-7 gap-3">
        <Stat label="Executed checks" value={job.totalTests || judged + counts.blocked + counts.review} />
        <Stat label="Passed" value={job.passedTests ?? counts.passed} tone="green" />
        <Stat label="Failed / warnings" value={job.failedTests ?? counts.failed + counts.warning} tone="red" />
        <Stat label="Blocked" value={job.blockedTests ?? counts.blocked} tone="orange" />
        <Stat label="Needs review" value={counts.review} tone="violet" hint="Executed, but expected behaviour is unknown — never counted as passed" />
        <Stat label="Pass rate" value={judged ? `${job.passRate ?? Math.round((counts.passed / judged) * 100)}%` : '—'} tone="indigo" hint="passed ÷ (passed + failed + warnings)" />
        {isWeb ? <Stat label="Element coverage" value={job.coverage?.elementsDiscovered ? `${job.coverage.percent}%` : '—'} hint={`${job.coverage?.elementsTested || 0} of ${job.coverage?.elementsDiscovered || 0} elements exercised`} />
          : <Stat label="Duration" value={fmtMs(job.durationMs)} />}
      </div>

      <nav className="flex gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto" role="tablist">
        {TABS.map(({ key, label, icon: Icon, count }) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 text-sm whitespace-nowrap border-b-2 -mb-px transition-colors ${tab === key ? 'border-indigo-600 text-indigo-700 dark:text-indigo-300 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
            <Icon className="h-4 w-4" /> {label}{count ? <span className="ml-1 text-[11px] px-1.5 rounded-full bg-slate-100 dark:bg-slate-800">{count}</span> : null}
          </button>
        ))}
      </nav>

      {tab === 'overview' && (
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <Card title="AI analysis" icon={Sparkles}>
              {job.aiSummary?.summary ? (
                <div className="space-y-3">
                  <AiLabel text="AI-generated summary (counts come from executed tests)" />
                  <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line">{job.aiSummary.summary}</p>
                  {job.aiSummary.riskAreas?.length > 0 && <div><div className="text-xs font-semibold mb-1">Risk areas</div><ul className="list-disc list-inside text-xs text-slate-600 dark:text-slate-300 space-y-0.5">{job.aiSummary.riskAreas.map((r) => <li key={r}>{r}</li>)}</ul></div>}
                  {job.aiSummary.recommendedTests?.length > 0 && <div><div className="text-xs font-semibold mb-1">Recommended additional tests (suggestions only)</div><ul className="list-disc list-inside text-xs text-slate-600 dark:text-slate-300 space-y-0.5">{job.aiSummary.recommendedTests.map((r) => <li key={r}>{r}</li>)}</ul></div>}
                  <p className="text-[11px] text-slate-400">{job.aiSummary.model} · prompt {job.aiSummary.promptVersion} · {job.aiUsage?.totalTokens || 0} tokens in {job.aiUsage?.requests || 0} request(s)</p>
                </div>
              ) : (
                <div className="text-sm text-slate-500 flex gap-2">
                  {job.aiStatus === 'not_configured' || job.aiStatus === 'failed' ? <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" /> : null}
                  <span>{job.aiMessage || (active ? 'AI analysis runs after the tests finish.' : `AI status: ${job.aiStatus}`)}</span>
                </div>
              )}
            </Card>

            {!isWeb && job.projectAnalysis && (
              <Card title="Project analysis" icon={Package}>
                <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
                  <div><dt className="text-xs text-slate-500">Technology</dt><dd className="capitalize">{job.projectAnalysis.technology || '—'}</dd></div>
                  <div><dt className="text-xs text-slate-500">Source / test files</dt><dd>{job.projectAnalysis.sourceFiles ?? '—'} / {job.projectAnalysis.testFiles ?? '—'}</dd></div>
                  <div><dt className="text-xs text-slate-500">Test script</dt><dd className="font-mono text-xs">{job.projectAnalysis.testScript || 'none found'}</dd></div>
                  <div><dt className="text-xs text-slate-500">Build / start script</dt><dd className="font-mono text-xs">{job.projectAnalysis.buildScript || '—'} / {job.projectAnalysis.startScript || '—'}</dd></div>
                  <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Sandbox</dt><dd className="text-xs">{job.sandboxAvailable ? 'Executed in the isolated Docker sandbox (non-root, no network for project code)' : 'Docker sandbox unavailable: only static analysis ran. Install/build/test stages are recorded as not tested.'}</dd></div>
                  {job.projectAnalysis.dependencies?.length > 0 && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Dependencies</dt><dd className="text-xs text-slate-600 dark:text-slate-300">{job.projectAnalysis.dependencies.join(', ')}</dd></div>}
                  {job.projectAnalysis.analysisNotes && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Notes</dt><dd className="text-xs whitespace-pre-line">{job.projectAnalysis.analysisNotes}</dd></div>}
                </dl>
              </Card>
            )}

            {can('run') && (
              <Card title="Execution log" icon={Terminal} bodyClass="p-0">
                <div ref={logBox} className="bg-slate-950 text-slate-200 font-mono text-[11px] leading-relaxed p-4 max-h-80 overflow-y-auto rounded-b-2xl">
                  {logs.length === 0 ? <span className="text-slate-500">No log entries yet.</span> : logs.map((l, i) => (
                    <div key={i} className={l.level === 'error' ? 'text-red-400' : l.level === 'warn' ? 'text-amber-300' : ''}>
                      <span className="text-slate-500">{format(new Date(l.at), 'HH:mm:ss')}</span> {l.message}
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {isWeb && (job.config?.tools?.length > 0) && (
              <Card title="Advanced tools" icon={Package} actions={(
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setTab('findings')} className="btn-secondary text-xs py-1 px-2.5">View Test Report</button>
                  {can('run') && logBox.current && <button type="button" onClick={() => logBox.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} className="btn-secondary text-xs py-1 px-2.5">View Execution Logs</button>}
                  {!active && can('run') && <button type="button" disabled={busy} onClick={() => onRerun(false)} className="btn-secondary text-xs py-1 px-2.5">Retry</button>}
                </div>
              )}>
                <div className="grid sm:grid-cols-3 gap-3 text-xs">
                  {job.config.tools.map((toolKey) => {
                    const meta = {
                      k6: { label: 'k6 Load Test', type: 'load_test' },
                      zap_baseline: { label: 'OWASP ZAP Baseline', type: 'security_scan' },
                      newman: { label: 'Postman / Newman', type: 'api_check' },
                    }[toolKey] || { label: toolKey, type: '' }
                    const related = checks.filter((c) => c.checkType === meta.type)
                    const isRunningNow = active && String(progress.currentPage || '').startsWith(toolKey)
                    let label = 'Queued'
                    let badgeCls = 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    if (isRunningNow) {
                      label = 'Running'
                      badgeCls = 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300'
                    } else if (related.some((c) => c.status === 'blocked' || c.status === 'failed')) {
                      label = related.some((c) => c.status === 'blocked') ? 'Execution Failed' : 'Completed (Issues)'
                      badgeCls = 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                    } else if (related.some((c) => c.status === 'not_tested')) {
                      label = 'Not Installed'
                      badgeCls = 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                    } else if (related.length > 0) {
                      label = 'Completed'
                      badgeCls = 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                    }
                    const latest = related[related.length - 1]
                    return (
                      <div key={toolKey} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">{meta.label}</span>
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${badgeCls}`}>{label}</span>
                        </div>
                        <p className="text-slate-500 dark:text-slate-400 line-clamp-2">{latest?.actualResult || latest?.errorMessage || (active ? 'Waiting in pipeline…' : `${related.length} check(s)`) }</p>
                      </div>
                    )
                  })}
                </div>
              </Card>
            )}
          </div>

          <div className="space-y-6">
            <Card title="Run details">
              <dl className="text-sm space-y-2">
                {[
                  ['Created by', job.createdBy ? `${job.createdBy.firstName} ${job.createdBy.lastName}` : '—'],
                  ['Queued', job.queuedAt && format(new Date(job.queuedAt), 'dd MMM yyyy HH:mm')],
                  ['Started', job.startedAt && format(new Date(job.startedAt), 'HH:mm:ss')],
                  ['Finished', job.completedAt && format(new Date(job.completedAt), 'HH:mm:ss')],
                  ['Duration', fmtMs(job.durationMs)],
                  ['Time limit', `${Math.round((job.executionTimeout || 0) / 60)} min`],
                  ...(isWeb ? [
                    ['Scope', (job.config?.scope || []).join(', ') || (job.testingTypes || []).join(', ')],
                    ['Limits', `${job.config?.maxPages} pages · depth ${job.config?.maxDepth}`],
                    ['Viewports', (job.config?.viewports || []).join(', ')],
                    ['Login', job.config?.authRequired ? 'Test account (password encrypted, hidden)' : 'Not required'],
                    ['Form submission', job.config?.allowFormSubmission ? 'Allowed (test data)' : 'Disabled'],
                    ['Extra tools', (job.config?.tools || []).join(', ') || 'none'],
                  ] : []),
                  ['Authorization', job.authorization?.confirmed ? `Confirmed ${job.authorization.confirmedAt ? format(new Date(job.authorization.confirmedAt), 'dd MMM HH:mm') : ''}` : '—'],
                  ['Linked test run', job.linkedTestRun ? <Link key="tr" className="text-indigo-600 hover:underline" to="/test-runs">View in Test Runs</Link> : '—'],
                ].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-slate-500 shrink-0">{k}</dt><dd className="text-right text-slate-800 dark:text-slate-200 break-words min-w-0">{v || '—'}</dd></div>)}
              </dl>
            </Card>
            {job.errorLog && can('run') && (
              <Card title="Error" icon={AlertTriangle}><pre className="text-[11px] whitespace-pre-wrap break-all text-red-700 dark:text-red-300 max-h-60 overflow-auto">{job.errorLog}</pre></Card>
            )}
          </div>
        </div>
      )}
      {tab === 'coverage' && <JobCoverage jobId={jobId} canReview={can('review')} live={active} />}
      {tab === 'findings' && <JobFindings jobId={jobId} live={active} initialCategory={search.get('category') || ''} initialStatus={search.get('category') ? '' : undefined} />}
      {tab === 'cases' && <JobTestCases jobId={jobId} job={job} canRun={can('run')} canReview={can('review')} />}
      {tab === 'bugs' && <JobBugs job={job} canBugs={can('bugs')} canAssign={can('assign')} />}
      {tab === 'report' && <JobReport job={job} canReport={can('report')} />}
      {tab === 'allure' && <JobAllure jobId={jobId} jobActive={active} />}
    </div>
  )
}
