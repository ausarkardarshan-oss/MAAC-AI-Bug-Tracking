import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { Bug, Copy, UserPlus, Users, FileSpreadsheet, ChevronDown, ChevronRight, Sparkles } from 'lucide-react'
import {
  getPotentialBugs, createBugReports, getAssignees, getAssigneeRecommendations, assignBug, bulkAssignBugs, downloadBugsExcel,
} from '../../services/labApi'
import { Card, SeverityPill, ArtifactImage, AiLabel, Modal, ACTIVE_STATUSES } from './LabShared'
import Badge from '../common/Badge'
import EmptyState from '../common/EmptyState'

const name = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email : 'Unassigned')

function AssignModal({ issue, members, onClose, onDone }) {
  const { data, isLoading } = useQuery({ queryKey: ['lab-reco', issue._id], queryFn: () => getAssigneeRecommendations(issue._id) })
  const recos = data?.data?.data?.recommendations ?? []
  const basis = data?.data?.data?.basis
  const [assignee, setAssignee] = useState('')
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const submit = async (confirmOverwrite = false) => {
    if (!assignee) return toast.error('Choose a developer')
    setBusy(true)
    try {
      const r = await assignBug(issue._id, assignee, confirmOverwrite)
      toast.success(r.data.data.changed ? `Assigned ${issue.identifier}` : 'Already assigned to this person')
      onDone()
    } catch (e) {
      if (e.code === 'ASSIGNMENT_CONFLICT') setConflict(true)
      else toast.error(e.message)
    } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={`Assign ${issue.identifier}`}
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        {conflict
          ? <button className="btn-danger" disabled={busy} onClick={() => submit(true)}>Reassign (replace {name(issue.assignee)})</button>
          : <button className="btn-primary" disabled={busy || !assignee} onClick={() => submit(false)}>Assign</button>}
      </>}>
      <p className="text-sm text-slate-700 dark:text-slate-200 mb-3">{issue.title}</p>
      {issue.assignee && <p className="text-xs text-amber-700 bg-amber-50 dark:bg-amber-950/30 rounded p-2 mb-3">Currently assigned to {name(issue.assignee)}. Reassigning requires confirmation.</p>}
      <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2 flex items-center gap-1"><Sparkles className="h-3.5 w-3.5 text-indigo-500" /> Recommendations (computed from real workload and history)</div>
      {isLoading ? <div className="skeleton h-24 rounded-lg" /> : (
        <div className="space-y-1.5 max-h-56 overflow-y-auto">
          {recos.slice(0, 6).map((r, i) => (
            <label key={r.user._id} className={`flex items-center gap-3 p-2 rounded-lg border cursor-pointer ${assignee === r.user._id ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-700'}`}>
              <input type="radio" name="assignee" checked={assignee === r.user._id} onChange={() => { setAssignee(r.user._id); setConflict(false) }} />
              <div className="flex-1 min-w-0">
                <div className="text-sm text-slate-900 dark:text-white">{name(r.user)} {i === 0 && <span className="text-[10px] ml-1 px-1.5 py-0.5 rounded bg-green-100 text-green-700">best match</span>}</div>
                <div className="text-xs text-slate-500">{r.role.replace('_', ' ')} · {r.reason}</div>
              </div>
              <span className="text-xs text-slate-400">score {r.score}</span>
            </label>
          ))}
        </div>
      )}
      {basis && <p className="text-[11px] text-slate-400 mt-2">{basis}</p>}
      <div className="mt-3">
        <label className="form-label">Or choose any project developer</label>
        <select className="form-input" value={assignee} onChange={(e) => { setAssignee(e.target.value); setConflict(false) }}>
          <option value="">Select…</option>
          {members.map((m) => <option key={m.user._id} value={m.user._id}>{name(m.user)} ({m.role.replace('_', ' ')})</option>)}
        </select>
      </div>
    </Modal>
  )
}

export default function JobBugs({ job, canBugs, canAssign }) {
  const qc = useQueryClient()
  const finished = !ACTIVE_STATUSES.includes(job.status)
  const { data, isLoading } = useQuery({ queryKey: ['lab-potential-bugs', job._id], queryFn: () => getPotentialBugs(job._id), enabled: finished })
  const potential = data?.data?.data?.potentialBugs ?? []
  const { data: memRes } = useQuery({ queryKey: ['lab-assignees'], queryFn: getAssignees, staleTime: 60000 })
  const members = memRes?.data?.data?.members ?? []
  const [sel, setSel] = useState([])
  const [assignee, setAssignee] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(null)
  const [assigning, setAssigning] = useState(null)
  const [bulkSel, setBulkSel] = useState([])
  const [bulkTo, setBulkTo] = useState('')
  const created = job.detectedBugs || []

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['lab-job', job._id] })
    qc.invalidateQueries({ queryKey: ['lab-potential-bugs', job._id] })
  }
  const create = async () => {
    if (!sel.length) return toast.error('Select at least one finding')
    setBusy(true)
    try {
      const r = await createBugReports(job._id, { selectedCheckIds: sel, ...(assignee && { assignee }) })
      const n = r.data.data.count
      toast.success(n ? `Created ${n} bug(s) in the issue tracker` : r.data.data.message || 'Nothing created')
      setSel([])
      refresh()
    } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  const bulkAssign = async (confirmOverwrite = false) => {
    if (!bulkSel.length || !bulkTo) return toast.error('Select bugs and a developer')
    try {
      const r = await bulkAssignBugs(bulkSel, bulkTo, confirmOverwrite)
      const res = r.data.data.results
      const conflicts = res.filter((x) => x.status === 'conflict').length
      toast.success(`${res.filter((x) => x.status === 'assigned').length} assigned${conflicts ? `, ${conflicts} already assigned to someone else` : ''}`)
      if (conflicts && window.confirm(`${conflicts} bug(s) already have a different assignee. Reassign them?`)) return bulkAssign(true)
      setBulkSel([])
      refresh()
    } catch (e) { toast.error(e.message) }
  }
  const exportJob = async () => {
    try { const r = await downloadBugsExcel({ job: job._id }); toast.success(`Exported ${r.count} bug(s)`) } catch (e) { toast.error(e.message || 'Export failed') }
  }

  return (
    <div className="space-y-6">
      <Card title={`Bugs filed from this run (${created.length})`} icon={Bug} bodyClass="p-0"
        actions={<>
          <button onClick={exportJob} className="btn-secondary text-xs flex items-center gap-1" disabled={!created.length}><FileSpreadsheet className="h-3.5 w-3.5" /> Export to Excel</button>
          {canAssign && created.length > 0 && (
            <>
              <select className="form-input py-1 text-xs w-auto" value={bulkTo} onChange={(e) => setBulkTo(e.target.value)} aria-label="Bulk assign to">
                <option value="">Assign selected to…</option>
                {members.map((m) => <option key={m.user._id} value={m.user._id}>{name(m.user)}</option>)}
              </select>
              <button onClick={() => bulkAssign(false)} disabled={!bulkSel.length || !bulkTo} className="btn-primary text-xs flex items-center gap-1"><Users className="h-3.5 w-3.5" /> Assign ({bulkSel.length})</button>
            </>
          )}
        </>}>
        {created.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No bugs filed yet. Select findings below to create them in the issue tracker.</p> : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {created.map((b) => (
              <li key={b._id} className="px-5 py-3 flex items-center gap-3">
                {canAssign && <input type="checkbox" checked={bulkSel.includes(b._id)} onChange={(e) => setBulkSel((s) => (e.target.checked ? [...s, b._id] : s.filter((x) => x !== b._id)))} aria-label={`Select ${b.identifier}`} />}
                <Link to={`/issues/${b._id}`} className="font-mono text-xs text-indigo-600 hover:underline">{b.identifier}</Link>
                <span className="text-sm text-slate-800 dark:text-slate-100 truncate flex-1">{b.title}</span>
                <Badge type="severity" value={b.severity} />
                <Badge type="status" value={b.status} />
                <span className="text-xs text-slate-500 w-32 truncate text-right">{name(b.assignee)}</span>
                {canAssign && <button onClick={() => setAssigning(b)} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800" title="Assign developer"><UserPlus className="h-4 w-4" /></button>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`Potential bugs from failed checks (${potential.length})`} icon={Bug} bodyClass="p-0"
        actions={canBugs && finished && potential.length > 0 && (
          <>
            <select className="form-input py-1 text-xs w-auto" value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Assign new bugs to">
              <option value="">Assign to (optional)</option>
              {members.map((m) => <option key={m.user._id} value={m.user._id}>{name(m.user)}</option>)}
            </select>
            <button className="btn-secondary text-xs" onClick={() => setSel(sel.length === potential.length ? [] : potential.map((p) => p.checkId))}>{sel.length === potential.length ? 'Clear' : 'Select all'}</button>
            <button className="btn-primary text-xs flex items-center gap-1" disabled={busy || !sel.length} onClick={create}><Bug className="h-3.5 w-3.5" /> Create {sel.length || ''} bug(s)</button>
          </>
        )}>
        {!finished ? <p className="px-5 py-6 text-sm text-slate-500">Bugs can be created once the run finishes.</p>
          : isLoading ? <div className="p-5"><div className="skeleton h-32 rounded-xl" /></div>
            : potential.length === 0 ? <EmptyState compact icon={Bug} title="No unconverted failures" description="Every failed check is either converted to a bug or this run had no failures." />
              : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {potential.map((b) => {
                    const isOpen = open === b.checkId
                    return (
                      <li key={b.checkId} className="px-5 py-3">
                        <div className="flex items-start gap-3">
                          {canBugs && <input type="checkbox" className="mt-1" checked={sel.includes(b.checkId)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, b.checkId] : s.filter((x) => x !== b.checkId)))} aria-label={`Select ${b.title}`} />}
                          <button className="flex-1 min-w-0 text-left" onClick={() => setOpen(isOpen ? null : b.checkId)}>
                            <div className="flex items-center gap-2 flex-wrap">
                              {isOpen ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
                              <SeverityPill severity={b.severity} />
                              <span className="text-sm font-medium text-slate-900 dark:text-white">{b.title}</span>
                              <span className="text-[11px] text-slate-400">{b.category}</span>
                              {b.aiAssisted && <AiLabel text="From AI scenario" />}
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5 ml-6 break-all">{b.module ? `${b.module} · ` : ''}{b.url}</p>
                          </button>
                        </div>
                        {b.duplicateCandidates?.length > 0 && (
                          <div className="ml-10 mt-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/20 p-2 text-xs">
                            <div className="font-semibold text-amber-800 dark:text-amber-200 flex items-center gap-1 mb-1"><Copy className="h-3.5 w-3.5" /> Possible duplicates. Review before creating.</div>
                            {b.duplicateCandidates.map((d) => (
                              <div key={d._id} className="flex items-center gap-2">
                                <Link to={`/issues/${d._id}`} className="font-mono text-indigo-600 hover:underline">{d.identifier}</Link>
                                <span className="truncate flex-1">{d.title}</span>
                                <span className="font-semibold">{d.similarityScore}% similar</span>
                                <span className="text-amber-700/80 hidden md:inline">({(d.matchReasons || []).join(', ')})</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {isOpen && (
                          <div className="ml-10 mt-3 grid md:grid-cols-3 gap-4 text-xs">
                            <div className="md:col-span-2 space-y-2">
                              <div><span className="font-semibold">Steps to reproduce</span><ol className="list-decimal list-inside mt-1 space-y-0.5 text-slate-600 dark:text-slate-300">{(b.stepsToReproduce || []).map((s, i) => <li key={i}>{String(s).replace(/^\d+\.\s*/, '')}</li>)}</ol></div>
                              <div><span className="font-semibold">Expected:</span> {b.expectedResult}</div>
                              <div><span className="font-semibold">Actual:</span> {b.actualResult}</div>
                              {b.errorMessage && <pre className="bg-slate-950 text-slate-100 rounded p-2 whitespace-pre-wrap break-all max-h-40 overflow-auto">{b.errorMessage}</pre>}
                              {b.aiAnalysis && (
                                <div className="rounded-lg border border-fuchsia-200 dark:border-fuchsia-900 p-2 space-y-1">
                                  <AiLabel />
                                  <p>{b.aiAnalysis.explanation}</p>
                                  {b.aiAnalysis.suggestedFix && <p><span className="font-semibold">Suggested fix:</span> {b.aiAnalysis.suggestedFix}</p>}
                                </div>
                              )}
                            </div>
                            {b.screenshotArtifact && <ArtifactImage id={b.screenshotArtifact} className="w-full h-40" />}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
      </Card>
      {assigning && <AssignModal issue={assigning} members={members} onClose={() => setAssigning(null)} onDone={() => { setAssigning(null); refresh() }} />}
    </div>
  )
}
