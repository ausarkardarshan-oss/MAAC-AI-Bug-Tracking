import { useState } from 'react'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, ListChecks, Terminal, Wifi, Code2, ExternalLink, FileCode, Download } from 'lucide-react'
import toast from 'react-hot-toast'
import { getChecks, fetchArtifactBlob } from '../../services/labApi'
import { Card, CheckStatusBadge, SeverityPill, ArtifactImage, AiLabel, Modal, fmtMs } from './LabShared'
import EmptyState from '../common/EmptyState'
import Pagination from '../common/Pagination'

const CATEGORIES = ['UI', 'Functional', 'API', 'Performance', 'Security', 'Accessibility', 'Code Quality', 'Build', 'Runtime']
const STATUS_GROUPS = [
  { value: 'failed,warning', label: 'Failures & warnings' },
  { value: '', label: 'All results' },
  { value: 'passed', label: 'Passed' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'needs_review', label: 'Needs review' },
  { value: 'not_tested,skipped', label: 'Not tested' },
]

const Pre = ({ icon: Icon, title, children }) => (
  <div>
    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"><Icon className="h-3.5 w-3.5" /> {title}</div>
    <pre className="text-[11px] leading-relaxed bg-slate-950 text-slate-100 rounded-lg p-3 overflow-x-auto max-h-56 whitespace-pre-wrap break-all">{children}</pre>
  </div>
)

const downloadToolReport = async (artifactId, fileName = 'tool-report.json') => {
  try {
    const res = await fetchArtifactBlob(artifactId)
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  } catch (e) {
    toast.error(e.message || 'Could not download tool report')
  }
}

export function CheckEvidence({ c, onZoom }) {
  const rd = c.rawData || {}
  const isK6 = c.checkType === 'load_test' && rd.requests != null
  const isZap = c.checkType === 'security_scan' && (rd.riskLevel || rd.affectedUrls?.length || rd.evidence?.length)
  const isNewmanSummary = c.checkType === 'api_check' && rd.totalRequests != null
  return (
    <div className="grid lg:grid-cols-5 gap-4 text-sm">
      <div className="lg:col-span-3 space-y-3">
        {c.description && <p className="text-slate-600 dark:text-slate-300 text-xs">{c.description}</p>}
        {rd.executionMode && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300 capitalize">
              Mode: {rd.executionMethodLabel || (rd.executionMode === 'native' ? 'Native host' : rd.executionMode)}{rd.version ? ` v${rd.version}` : ''}
            </span>
            {rd.artifactId && (
              <button type="button" onClick={() => downloadToolReport(rd.artifactId, `${c.checkType}-${c._id}.json`)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800">
                <Download className="h-3 w-3" /> View / Download JSON Report
              </button>
            )}
          </div>
        )}
        {isK6 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            {[
              ['Virtual users', rd.vus],
              ['Duration', `${rd.durationSec}s`],
              ['Requests', rd.requests],
              ['Failed requests', `${rd.failedRequests ?? 0} (${rd.failRatePct ?? 0}%)`],
              ['Avg response', `${rd.avgMs} ms`],
              ['p95 response', `${rd.p95Ms} ms`],
              ['Min / Max', `${rd.minMs ?? 0} / ${rd.maxMs ?? 0} ms`],
              ['Throughput', `${rd.throughputRps} req/s`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 p-2">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">{k}</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">{v}</div>
              </div>
            ))}
          </div>
        )}
        {isNewmanSummary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            {[
              ['Total requests', rd.totalRequests],
              ['Failed requests', rd.failedRequests],
              ['Passed assertions', rd.passedAssertions],
              ['Failed assertions', rd.failedAssertions],
              ['Avg response', `${rd.avgResponseMs} ms`],
              ['Min / Max', `${rd.minResponseMs ?? 0} / ${rd.maxResponseMs ?? 0} ms`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 p-2">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">{k}</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">{v}</div>
              </div>
            ))}
          </div>
        )}
        {isZap && (
          <div className="space-y-2 text-xs">
            {rd.affectedUrls?.length > 0 && (
              <div>
                <div className="font-semibold text-slate-600 dark:text-slate-300 mb-0.5">Affected URLs ({rd.affectedUrls.length})</div>
                <ul className="list-disc list-inside text-slate-600 dark:text-slate-300 space-y-0.5 break-all">
                  {rd.affectedUrls.slice(0, 5).map((u) => <li key={u}>{u}</li>)}
                </ul>
              </div>
            )}
            {rd.evidence?.length > 0 && <Pre icon={Code2} title="Evidence">{rd.evidence.join('\n')}</Pre>}
            {rd.recommendation && <p className="text-slate-600 dark:text-slate-300"><span className="font-semibold">Recommendation:</span> {rd.recommendation}</p>}
          </div>
        )}
        <dl className="grid grid-cols-4 gap-y-1.5 text-xs">
          {c.url && <><dt className="text-slate-500">Page</dt><dd className="col-span-3 break-all"><a className="text-indigo-600 hover:underline inline-flex items-center gap-1" href={c.url} target="_blank" rel="noreferrer noopener">{c.url} <ExternalLink className="h-3 w-3" /></a></dd></>}
          {c.module && <><dt className="text-slate-500">Module</dt><dd className="col-span-3">{c.module}{c.section ? ` › ${c.section}` : ''}</dd></>}
          {c.element?.name || c.element?.selector ? <><dt className="text-slate-500">Element</dt><dd className="col-span-3 font-mono break-all">{c.element.kind ? `${c.element.kind}: ` : ''}{c.element.name || c.element.selector}</dd></> : null}
          {c.viewport && <><dt className="text-slate-500">Viewport</dt><dd className="col-span-3 capitalize">{c.viewport}</dd></>}
          {c.category && <><dt className="text-slate-500">Category</dt><dd className="col-span-3">{c.category}</dd></>}
          {c.durationMs != null && <><dt className="text-slate-500">Duration</dt><dd className="col-span-3">{fmtMs(c.durationMs)}</dd></>}
          {c.sourceFile && <><dt className="text-slate-500">Source</dt><dd className="col-span-3 font-mono inline-flex items-center gap-1"><FileCode className="h-3 w-3" />{c.sourceFile}{c.sourceLine ? `:${c.sourceLine}` : ''}</dd></>}
          {c.expectedResult && <><dt className="text-slate-500">Expected</dt><dd className="col-span-3">{c.expectedResult}</dd></>}
          {c.actualResult && <><dt className="text-slate-500">Actual</dt><dd className="col-span-3 font-medium text-slate-800 dark:text-slate-100">{c.actualResult}</dd></>}
        </dl>
        {c.steps?.length > 0 && (
          <div>
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Steps to reproduce</div>
            <ol className="list-decimal list-inside text-xs text-slate-600 dark:text-slate-300 space-y-0.5">{c.steps.map((s, i) => <li key={i}>{s.replace(/^\d+\.\s*/, '')}</li>)}</ol>
          </div>
        )}
        {c.errorMessage && <Pre icon={Code2} title="Error">{c.errorMessage}</Pre>}
        {c.stackTrace && <Pre icon={Code2} title="Stack trace">{c.stackTrace}</Pre>}
        {c.consoleLogs?.length > 0 && <Pre icon={Terminal} title={`Console (${c.consoleLogs.length})`}>{c.consoleLogs.join('\n')}</Pre>}
        {c.networkErrors?.length > 0 && <Pre icon={Wifi} title={`Network (${c.networkErrors.length})`}>{c.networkErrors.join('\n')}</Pre>}
      </div>
      <div className="lg:col-span-2 space-y-3">
        {c.screenshotArtifact && <ArtifactImage id={c.screenshotArtifact} className="w-full h-48" onClick={() => onZoom?.(c.screenshotArtifact)} />}
        {c.aiAnalysis?.explanation && (
          <div className="rounded-xl border border-fuchsia-200 dark:border-fuchsia-900 bg-fuchsia-50/50 dark:bg-fuchsia-950/20 p-3 space-y-2">
            <AiLabel text={c.aiAnalysis.label || 'AI-assisted suggestion (unverified)'} />
            <p className="text-xs text-slate-700 dark:text-slate-200">{c.aiAnalysis.explanation}</p>
            {c.aiAnalysis.rootCause && <p className="text-xs"><span className="font-semibold">Possible root cause:</span> {c.aiAnalysis.rootCause}</p>}
            {c.aiAnalysis.suggestedFix && <p className="text-xs"><span className="font-semibold">Suggested fix:</span> {c.aiAnalysis.suggestedFix}</p>}
            <p className="text-[10px] text-slate-400">Confidence {c.aiAnalysis.confidence || 'n/a'} · {c.aiAnalysis.model} · prompt {c.aiAnalysis.promptVersion}</p>
          </div>
        )}
      </div>
    </div>
  )
}

export default function JobFindings({ jobId, live, initialCategory = '', initialStatus }) {
  const [status, setStatus] = useState(initialStatus ?? 'failed,warning')
  const [category, setCategory] = useState(initialCategory)
  const [severity, setSeverity] = useState('')
  const [origin, setOrigin] = useState('')
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState(null)
  const [zoom, setZoom] = useState(null)
  const params = { page, limit: 25, ...(status && { status }), ...(category && { category }), ...(severity && { severity }), ...(origin && { origin }) }
  const { data, isLoading } = useQuery({ queryKey: ['lab-checks', jobId, params], queryFn: () => getChecks(jobId, params), placeholderData: keepPreviousData, refetchInterval: live ? 5000 : false })
  const checks = data?.data?.data?.checks ?? []
  const meta = data?.data?.meta
  const reset = (fn) => (e) => { fn(e.target.value); setPage(1) }

  return (
    <Card title="Test results & evidence" icon={ListChecks} bodyClass="p-0"
      actions={(
        <>
          <select className="form-input py-1 text-xs w-auto" value={status} onChange={reset(setStatus)}>{STATUS_GROUPS.map((s) => <option key={s.label} value={s.value}>{s.label}</option>)}</select>
          <select className="form-input py-1 text-xs w-auto" value={category} onChange={reset(setCategory)}><option value="">All categories</option>{category.includes(',') && <option value={category}>{category.replace(',', ' + ')}</option>}{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
          <select className="form-input py-1 text-xs w-auto" value={severity} onChange={reset(setSeverity)}><option value="">Any severity</option>{['critical', 'high', 'medium', 'low', 'info'].map((s) => <option key={s}>{s}</option>)}</select>
          <select className="form-input py-1 text-xs w-auto" value={origin} onChange={reset(setOrigin)}><option value="">Rule + AI</option><option value="rule">Rule-based</option><option value="ai_generated">AI-generated scenarios</option></select>
        </>
      )}>
      {isLoading ? <div className="p-5"><div className="skeleton h-40 rounded-xl" /></div> : checks.length === 0 ? (
        <EmptyState compact icon={ListChecks} title="No results in this filter" description={status === 'failed,warning' ? 'No failures recorded (yet).' : 'Try another filter.'} />
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {checks.map((c) => {
            const open = openId === c._id
            return (
              <li key={c._id}>
                <button onClick={() => setOpenId(open ? null : c._id)} className="w-full flex items-center gap-3 px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left">
                  {open ? <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" /> : <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />}
                  <CheckStatusBadge status={c.status} />
                  {['failed', 'warning'].includes(c.status) && <SeverityPill severity={c.severity} />}
                  <span className="text-sm text-slate-800 dark:text-slate-100 truncate flex-1">{c.name}</span>
                  {c.origin === 'ai_generated' && <AiLabel text="AI scenario" />}
                  {c.linkedIssue && <span className="text-[11px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">bug filed</span>}
                  <span className="text-xs text-slate-400 hidden md:inline">{c.category}</span>
                </button>
                {open && <div className="px-5 pb-5 pt-1 bg-slate-50/60 dark:bg-slate-900/40"><CheckEvidence c={c} onZoom={setZoom} /></div>}
              </li>
            )
          })}
        </ul>
      )}
      {meta && meta.pages > 1 && <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800"><Pagination page={page} totalPages={meta.pages} total={meta.total} limit={meta.limit} onPageChange={setPage} showLimitSelector={false} /></div>}
      <Modal open={!!zoom} onClose={() => setZoom(null)} title="Screenshot evidence" wide>{zoom && <ArtifactImage id={zoom} className="w-full" />}</Modal>
    </Card>
  )
}
