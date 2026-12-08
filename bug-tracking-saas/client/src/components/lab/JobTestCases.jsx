import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { ClipboardCheck, Pencil, Check, X, Play, HelpCircle } from 'lucide-react'
import { getJobTestCases, updateTestCase, executeTestCases } from '../../services/labApi'
import { Card, CheckStatusBadge, AiLabel, Modal } from './LabShared'
import EmptyState from '../common/EmptyState'

const REVIEW = {
  pending_review: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  approved: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  rejected: 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
  not_required: 'bg-slate-100 text-slate-600',
}

function EditCase({ tc, onClose, onSaved }) {
  const [f, setF] = useState(() => ({
    title: tc.title, description: tc.description || '', preconditions: tc.preconditions || '', priority: tc.priority || 'medium',
    expectedResult: tc.steps?.[tc.steps.length - 1]?.expectedResult || '', expectedBehaviorKnown: tc.expectedBehaviorKnown !== false,
  }))
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    try { await updateTestCase(tc._id, f); toast.success('Test case updated'); onSaved() } catch (e) { toast.error(e.message) } finally { setSaving(false) }
  }
  return (
    <Modal open onClose={onClose} title="Edit test case" wide footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button></>}>
      <div className="space-y-4">
        <div><label className="form-label">Title</label><input className="form-input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div><label className="form-label">Priority</label><select className="form-input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{['critical', 'high', 'medium', 'low'].map((p) => <option key={p}>{p}</option>)}</select></div>
          <label className="flex items-center gap-2 text-sm mt-6"><input type="checkbox" checked={f.expectedBehaviorKnown} onChange={(e) => setF({ ...f, expectedBehaviorKnown: e.target.checked })} /> Expected behaviour is known (pass/fail can be judged automatically)</label>
        </div>
        <div><label className="form-label">Description</label><textarea rows={3} className="form-input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        <div><label className="form-label">Preconditions</label><textarea rows={2} className="form-input" value={f.preconditions} onChange={(e) => setF({ ...f, preconditions: e.target.value })} /></div>
        <div><label className="form-label">Expected result</label><textarea rows={2} className="form-input" value={f.expectedResult} onChange={(e) => setF({ ...f, expectedResult: e.target.value })} /></div>
        <div>
          <div className="form-label">Automated steps (allow-listed actions only)</div>
          <ol className="list-decimal list-inside text-xs space-y-1 bg-slate-50 dark:bg-slate-800 rounded-lg p-3">{(tc.steps || []).map((s) => <li key={s.order}>{s.action}</li>)}</ol>
          <p className="text-xs text-slate-500 mt-1">Steps run through a fixed allow-list (goto, click, fill, select, check, expect…). AI output can never run arbitrary code.</p>
        </div>
      </div>
    </Modal>
  )
}

export default function JobTestCases({ jobId, job, canRun, canReview }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { data, isLoading } = useQuery({ queryKey: ['lab-cases', jobId], queryFn: () => getJobTestCases(jobId) })
  const cases = data?.data?.data?.testCases ?? []
  const [sel, setSel] = useState([])
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const refresh = () => qc.invalidateQueries({ queryKey: ['lab-cases', jobId] })

  const review = async (tc, reviewStatus) => {
    try { await updateTestCase(tc._id, { reviewStatus }); toast.success(reviewStatus === 'approved' ? 'Approved' : 'Rejected'); refresh() } catch (e) { toast.error(e.message) }
  }
  const run = async (ids) => {
    if (!ids.length) return toast.error('Select test cases to execute')
    setBusy(true)
    try {
      const r = await executeTestCases(ids)
      toast.success(`Executing ${ids.length} test case(s) in a new run`)
      navigate(`/lab/jobs/${r.data.data.job._id}`)
    } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  const runnable = cases.filter((c) => c.reviewStatus !== 'rejected').map((c) => c._id)

  if (isLoading) return <div className="skeleton h-48 rounded-2xl" />
  if (!cases.length) {
    let reason = "AI test cases are created when 'AI test scenarios' is in scope and GEMINI_API_KEY is configured. Rule-based checks are listed under Findings."
    if (job?.config?.aiPageLimit === 0 || job?.config?.mode === 'rerun') {
      reason = "This run had Pages sent to Gemini = 0 (for example, a rerun of failed checks), so new AI scenarios were not generated. Click 'Run again' or start a new website test."
    } else if (['timeout', 'cancelled'].includes(job?.status)) {
      reason = `The run stopped (${job.status}) after ${Math.round((job.executionTimeout || 0) / 60)} min before AI scenario generation completed. Click 'Run again' or increase Max execution time.`
    } else if (job?.aiStatus === 'not_configured') {
      reason = 'GEMINI_API_KEY is not configured on the server. Rule-based checks are listed under Findings.'
    } else if (job?.aiMessage) {
      reason = job.aiMessage
    }
    return <EmptyState compact icon={ClipboardCheck} title="No generated test cases" description={reason} />
  }
  return (
    <Card title={`Generated test cases (${cases.length})`} icon={ClipboardCheck} bodyClass="p-0"
      actions={canRun && (
        <>
          <button className="btn-secondary text-xs flex items-center gap-1" disabled={busy || !sel.length} onClick={() => run(sel)}><Play className="h-3.5 w-3.5" /> Execute selected ({sel.length})</button>
          <button className="btn-primary text-xs flex items-center gap-1" disabled={busy || !runnable.length} onClick={() => run(runnable)}><Play className="h-3.5 w-3.5" /> Execute all</button>
        </>
      )}>
      <div className="px-5 py-2 border-b border-slate-100 dark:border-slate-800"><AiLabel text="Generated by Gemini from the real page inventory. Review before relying on them." /></div>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {cases.map((tc) => (
          <li key={tc._id} className="px-5 py-3 flex items-start gap-3">
            {canRun && <input type="checkbox" className="mt-1" disabled={tc.reviewStatus === 'rejected'} checked={sel.includes(tc._id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, tc._id] : s.filter((x) => x !== tc._id)))} aria-label={`Select ${tc.title}`} />}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-medium text-slate-900 dark:text-white">{tc.title}</span>
                <span className={`text-[11px] px-1.5 py-0.5 rounded ${REVIEW[tc.reviewStatus] || REVIEW.not_required}`}>{(tc.reviewStatus || '').replace('_', ' ')}</span>
                <span className="text-[11px] text-slate-400 capitalize">{tc.priority} · {tc.type}</span>
                {tc.expectedBehaviorKnown === false && <span className="inline-flex items-center gap-1 text-[11px] text-violet-600"><HelpCircle className="h-3 w-3" /> Expected behaviour unknown</span>}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">{tc.sourceModule} · <span className="break-all">{tc.sourceUrl}</span></p>
              {tc.description && <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{tc.description}</p>}
              <ol className="list-decimal list-inside text-xs text-slate-500 mt-1.5 space-y-0.5">{(tc.steps || []).slice(0, 6).map((s) => <li key={s.order}>{s.action}</li>)}</ol>
            </div>
            <div className="flex flex-col items-end gap-2 shrink-0">
              {tc.lastExecution ? <CheckStatusBadge status={tc.lastExecution.status} /> : <CheckStatusBadge status="not_tested" />}
              <div className="flex gap-1">
                {canRun && <button title="Edit" className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => setEditing(tc)}><Pencil className="h-3.5 w-3.5" /></button>}
                {canReview && tc.reviewStatus !== 'approved' && <button title="Approve" className="p-1.5 rounded hover:bg-green-50 text-green-600" onClick={() => review(tc, 'approved')}><Check className="h-3.5 w-3.5" /></button>}
                {canReview && tc.reviewStatus !== 'rejected' && <button title="Reject" className="p-1.5 rounded hover:bg-red-50 text-red-600" onClick={() => review(tc, 'rejected')}><X className="h-3.5 w-3.5" /></button>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {editing && <EditCase tc={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh() }} />}
    </Card>
  )
}
