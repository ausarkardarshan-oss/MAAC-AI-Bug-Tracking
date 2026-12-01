import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { ChevronRight, ChevronDown, FileText, FolderTree, Image as ImageIcon, CheckCircle2 } from 'lucide-react'
import { getCoverage, getPage, approveBaseline } from '../../services/labApi'
import { Card, CheckStatusBadge, SeverityPill, ArtifactImage, Modal, ProgressBar, fmtMs } from './LabShared'
import EmptyState from '../common/EmptyState'

const Counts = ({ t }) => (
  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
    <span>{t.elements} elements</span>
    <span>{t.testCases} tests</span>
    <span className="text-green-600">{t.passed} passed</span>
    <span className="text-red-600">{t.failed} failed</span>
    {t.blocked > 0 && <span className="text-orange-600">{t.blocked} blocked</span>}
    {t.needsReview > 0 && <span className="text-violet-600">{t.needsReview} review</span>}
    <span>{t.notTested} not tested</span>
  </div>
)

const CoveragePct = ({ value }) => (
  <div className="w-28 shrink-0">
    {value == null ? <span className="text-xs text-slate-400">No elements</span> : (
      <>
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 text-right">{value}%</div>
        <ProgressBar percent={value} className="h-1.5 mt-1" />
      </>
    )}
  </div>
)

function PageDetail({ jobId, pageId, onClose, canReview }) {
  const { data, isLoading, refetch } = useQuery({ queryKey: ['lab-page', jobId, pageId], queryFn: () => getPage(jobId, pageId), enabled: !!pageId })
  const page = data?.data?.data?.page
  const checks = data?.data?.data?.checks ?? []
  const viewportShots = data?.data?.data?.viewportShots ?? {}
  const baselines = data?.data?.data?.baselines ?? []
  const [filter, setFilter] = useState('all')
  const [vp, setVp] = useState('desktop')
  const elements = (page?.elements ?? []).filter((e) => filter === 'all' || e.testStatus === filter)
  const availableVps = ['desktop', 'tablet', 'mobile'].filter((v) => viewportShots[v])
  const activeVp = viewportShots[vp] ? vp : (availableVps[0] || 'desktop')
  const shotId = viewportShots[activeVp] || page?.screenshotArtifact
  const baseline = baselines.find((b) => b.viewport === activeVp)

  const approve = async () => {
    try {
      await approveBaseline(shotId)
      toast.success(`Approved as the ${activeVp} visual baseline for this page`)
      refetch()
    } catch (e) { toast.error(e.message) }
  }

  return (
    <Modal open={!!pageId} onClose={onClose} title={page ? (page.title || page.path) : 'Page'} wide>
      {isLoading || !page ? <div className="skeleton h-64 rounded-xl" /> : (
        <div className="space-y-5">
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              {availableVps.length > 1 && (
                <div className="flex gap-1 mb-2" role="tablist" aria-label="Screenshot viewport">
                  {availableVps.map((v) => (
                    <button key={v} role="tab" aria-selected={activeVp === v} onClick={() => setVp(v)}
                      className={`px-2.5 py-1 rounded-md text-xs capitalize ${activeVp === v ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                      {v}{baselines.some((b) => b.viewport === v) ? ' ✓' : ''}
                    </button>
                  ))}
                </div>
              )}
              {shotId ? <ArtifactImage key={shotId} id={shotId} className="w-full h-56" /> : <div className="h-56 rounded-lg bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-xs text-slate-400"><ImageIcon className="h-4 w-4 mr-1" /> No screenshot</div>}
              {shotId && (
                <div className="flex items-center gap-2 mt-2 flex-wrap">
                  {canReview && (
                    <button onClick={approve} disabled={baseline?.artifact === shotId} className="btn-secondary text-xs flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5" /> {baseline?.artifact === shotId ? `Current ${activeVp} baseline` : `Approve as ${activeVp} baseline`}
                    </button>
                  )}
                  <span className="text-xs text-slate-500">
                    {baseline ? `Baseline approved ${new Date(baseline.approvedAt).toLocaleDateString()}` : `No ${activeVp} baseline yet`}
                  </span>
                </div>
              )}
            </div>
            <dl className="text-sm grid grid-cols-3 gap-y-2">
              <dt className="text-slate-500">URL</dt><dd className="col-span-2 break-all"><a href={page.url} target="_blank" rel="noreferrer noopener" className="text-indigo-600 hover:underline">{page.url}</a></dd>
              <dt className="text-slate-500">Module</dt><dd className="col-span-2">{page.module}</dd>
              <dt className="text-slate-500">Status</dt><dd className="col-span-2"><CheckStatusBadge status={page.status} /> {page.skipReason && <span className="text-xs text-slate-500 ml-1">{page.skipReason}</span>}</dd>
              <dt className="text-slate-500">HTTP</dt><dd className="col-span-2">{page.httpStatus ?? '—'}</dd>
              <dt className="text-slate-500">Load time</dt><dd className="col-span-2">{fmtMs(page.loadMs)}</dd>
              <dt className="text-slate-500">Found via</dt><dd className="col-span-2 capitalize">{page.source} (depth {page.depth})</dd>
              {page.redirectChain?.length > 0 && <><dt className="text-slate-500">Redirects</dt><dd className="col-span-2 text-xs break-all">{page.redirectChain.join(' → ')}</dd></>}
              <dt className="text-slate-500">Sections</dt><dd className="col-span-2 text-xs">{page.sections?.map((s) => s.label || s.tag).join(', ') || '—'}</dd>
            </dl>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
              <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">Interactive elements ({page.elements?.length || 0})</h4>
              <select className="form-input py-1 text-xs w-auto" value={filter} onChange={(e) => setFilter(e.target.value)}>
                {['all', 'passed', 'failed', 'needs_review', 'not_tested'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
              </select>
            </div>
            <div className="max-h-72 overflow-y-auto border border-slate-100 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
              {elements.length === 0 && <p className="p-4 text-xs text-slate-400">No elements in this filter.</p>}
              {elements.map((e, i) => (
                <div key={i} className="px-3 py-2 flex items-start gap-3 text-xs">
                  <CheckStatusBadge status={e.testStatus} />
                  <div className="min-w-0 flex-1">
                    <div className="text-slate-800 dark:text-slate-100"><span className="font-mono text-slate-400">{e.kind}</span> {e.name || <em className="text-slate-400">no accessible name</em>} <span className="text-slate-400">· {e.section}</span></div>
                    {e.skipReason && <div className="text-slate-500 mt-0.5">{e.skipReason}</div>}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100 mb-2">Checks on this page ({checks.length})</h4>
            <div className="max-h-72 overflow-y-auto border border-slate-100 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
              {checks.map((c) => (
                <div key={c._id} className="px-3 py-2 flex items-center gap-2 text-xs">
                  <CheckStatusBadge status={c.status} />
                  {['failed', 'warning'].includes(c.status) && <SeverityPill severity={c.severity} />}
                  <span className="text-slate-800 dark:text-slate-100 truncate">{c.name}</span>
                  {c.viewport && c.viewport !== 'desktop' && <span className="text-slate-400">({c.viewport})</span>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

export default function JobCoverage({ jobId, canReview, live = false }) {
  // Only poll while the job is still running; a finished job's coverage doesn't change.
  const { data, isLoading } = useQuery({ queryKey: ['lab-coverage', jobId], queryFn: () => getCoverage(jobId), refetchInterval: live ? 10000 : false })
  const cov = data?.data?.data
  const [open, setOpen] = useState({})
  const [pageId, setPageId] = useState(null)

  if (isLoading) return <div className="skeleton h-64 rounded-2xl" />
  if (!cov?.modules?.length) return <EmptyState compact icon={FolderTree} title="No pages yet" description="Pages appear here as the crawler discovers and tests them." />

  const c = cov.coverage || {}
  return (
    <div className="space-y-4">
      <Card title="Coverage summary" icon={FolderTree}>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-center">
          {[['Pages', c.pages], ['Elements discovered', c.elementsDiscovered], ['Elements tested', c.elementsTested], ['Not tested', c.notTested], ['Element coverage', c.elementsDiscovered ? `${c.percent}%` : '—']].map(([l, v]) => (
            <div key={l}><div className="text-xl font-bold text-slate-900 dark:text-white">{v ?? 0}</div><div className="text-xs text-slate-500">{l}</div></div>
          ))}
        </div>
        <p className="text-xs text-slate-500 mt-4">
          Coverage counts elements that were actually exercised. External links, hidden/disabled controls, file inputs and anything over the per-page limit are listed as <strong>not tested</strong> with the reason. They are never counted as passed.
        </p>
      </Card>

      <Card title={<span className="truncate">Website · {cov.website}</span>} icon={FolderTree} bodyClass="p-2">
        {cov.modules.map((m) => {
          const isOpen = open[m.name] ?? cov.modules.length <= 6
          return (
            <div key={m.name} className="rounded-xl">
              <button onClick={() => setOpen((o) => ({ ...o, [m.name]: !isOpen }))} className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-xl text-left">
                {isOpen ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-sm text-slate-900 dark:text-white">{m.name} <span className="text-xs text-slate-400 font-normal">· {m.totals.pages} page(s)</span></div>
                  <Counts t={m.totals} />
                </div>
                <CoveragePct value={m.coveragePercent} />
              </button>
              {isOpen && (
                <div className="ml-7 border-l border-slate-200 dark:border-slate-700 pl-2 mb-2">
                  {m.pages.map((p) => (
                    <button key={p._id} onClick={() => setPageId(p._id)} className="w-full flex items-center gap-3 px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-lg text-left">
                      <FileText className="h-4 w-4 text-slate-400 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm text-slate-800 dark:text-slate-100 truncate flex items-center gap-2">
                          <span className="truncate">{p.title || p.path}</span> <span className="text-xs text-slate-400 truncate">{p.path}</span>
                        </div>
                        {p.skipReason ? <p className="text-xs text-slate-500">{p.skipReason}</p> : <Counts t={p.counts || {}} />}
                      </div>
                      <CheckStatusBadge status={p.status} />
                      <CoveragePct value={p.coveragePercent} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </Card>
      <PageDetail jobId={jobId} pageId={pageId} onClose={() => setPageId(null)} canReview={canReview} />
    </div>
  )
}
