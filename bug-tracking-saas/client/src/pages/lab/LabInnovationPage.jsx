import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { format } from 'date-fns'
import { Sparkles, Lightbulb, Check, X, ListTodo, Archive, UserPlus, Eye, Wand2, Link2 } from 'lucide-react'
import { listSuggestions, generateSuggestions, reviewSuggestion, convertSuggestion, listProjects, getAssignees, getCapabilities } from '../../services/labApi'
import { useAuth } from '../../context/AuthContext'
import { Card, AiLabel, Modal, SeverityPill } from '../../components/lab/LabShared'
import EmptyState from '../../components/common/EmptyState'

const STATUSES = [
  { value: 'new', label: 'New' }, { value: 'reviewed', label: 'Reviewed' }, { value: 'accepted', label: 'Accepted' },
  { value: 'rejected', label: 'Rejected' }, { value: 'converted', label: 'Converted to task' },
]
const STATUS_CLS = {
  new: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300', reviewed: 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
  accepted: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300', rejected: 'bg-slate-200 text-slate-500 dark:bg-slate-800', converted: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
}
const EFFORT = { xs: 'XS (hours)', s: 'S (≤1 day)', m: 'M (days)', l: 'L (1–2 weeks)', xl: 'XL (weeks+)' }
const MANAGE = ['org_owner', 'org_admin', 'project_manager', 'qa_lead']
const pname = (u) => (u ? `${u.firstName} ${u.lastName}` : '')

export default function LabInnovationPage() {
  const { currentOrg } = useAuth()
  const canManage = MANAGE.includes(currentOrg?.memberRole)
  const qc = useQueryClient()
  const [project, setProject] = useState('')
  const [status, setStatus] = useState('new,reviewed,accepted')
  const [detail, setDetail] = useState(null)
  const [generating, setGenerating] = useState(false)
  const { data: pr } = useQuery({ queryKey: ['projects-list', currentOrg?._id], queryFn: listProjects, enabled: !!currentOrg })
  const projects = pr?.data?.data?.projects ?? []
  useEffect(() => { if (!project && projects.length) setProject(projects[0]._id) }, [projects, project])
  const { data: capRes } = useQuery({ queryKey: ['lab-capabilities'], queryFn: getCapabilities, staleTime: 60000 })
  const aiOn = capRes?.data?.data?.ai?.configured
  const { data: memRes } = useQuery({ queryKey: ['lab-assignees'], queryFn: getAssignees, staleTime: 60000 })
  const members = memRes?.data?.data?.members ?? []
  const key = ['lab-ideas', project, status]
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => listSuggestions({ project, status, limit: 60 }), enabled: !!project })
  const ideas = data?.data?.data?.suggestions ?? []
  const counts = data?.data?.data?.counts ?? {}
  const refresh = () => qc.invalidateQueries({ queryKey: ['lab-ideas'] })

  const generate = async () => {
    setGenerating(true)
    try {
      const r = await generateSuggestions(project)
      const d = r.data.data
      toast.success(`Gemini produced ${d.suggestions.length} suggestion(s)${d.rejected ? `, ${d.rejected} rejected by validation` : ''}`)
      refresh()
    } catch (e) { toast.error(e.message) } finally { setGenerating(false) }
  }
  const setIdeaStatus = async (s, st) => {
    try { await reviewSuggestion(s._id, { status: st }); toast.success(`Marked ${st}`); refresh(); setDetail(null) } catch (e) { toast.error(e.message) }
  }
  const assign = async (s, assignee) => {
    try { await reviewSuggestion(s._id, { assignee }); toast.success(assignee ? 'Developer assigned' : 'Assignee cleared'); refresh() } catch (e) { toast.error(e.message) }
  }
  const convert = async (s, type) => {
    try {
      const r = await convertSuggestion(s._id, { type, ...(s.assignee?._id && { assignee: s.assignee._id }) })
      toast.success(`Created ${r.data.data.issue.identifier} in the project backlog`)
      refresh(); setDetail(null)
    } catch (e) { toast.error(e.message) }
  }

  const Actions = ({ s, compact }) => (canManage && s.status !== 'converted' ? (
    <div className="flex flex-wrap gap-1.5">
      {!compact && s.status !== 'reviewed' && <button className="btn-secondary text-xs" onClick={() => setIdeaStatus(s, 'reviewed')}>Mark reviewed</button>}
      {s.status !== 'accepted' && <button className="btn-secondary text-xs flex items-center gap-1 text-green-700" onClick={() => setIdeaStatus(s, 'accepted')}><Check className="h-3.5 w-3.5" /> Accept</button>}
      {s.status !== 'rejected' && <button className="btn-secondary text-xs flex items-center gap-1 text-red-600" onClick={() => setIdeaStatus(s, 'rejected')}><X className="h-3.5 w-3.5" /> Reject</button>}
      <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => convert(s, 'task')}><ListTodo className="h-3.5 w-3.5" /> Create task</button>
      <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => convert(s, s.category === 'feature' ? 'feature' : 'improvement')}><Archive className="h-3.5 w-3.5" /> Add to backlog</button>
    </div>
  ) : null)

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-xl bg-fuchsia-100 dark:bg-fuchsia-900/40 flex items-center justify-center"><Sparkles className="h-5 w-5 text-fuchsia-600" /></div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">AI Innovation Hub</h1>
            <p className="text-sm text-slate-500">Improvement ideas from Gemini, grounded in this project's real test evidence. They are recommendations, not confirmed bugs, and never change your code.</p>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <select className="form-input w-auto" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">{projects.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}</select>
          {canManage && <button className="btn-primary flex items-center gap-2" disabled={generating || !project || aiOn === false} onClick={generate} title={aiOn === false ? 'Set GEMINI_API_KEY on the server' : ''}><Wand2 className="h-4 w-4" /> {generating ? 'Analysing with Gemini…' : 'Generate suggestions'}</button>}
        </div>
      </div>
      {aiOn === false && <p className="text-xs rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 p-3">Gemini is not configured on the server (GEMINI_API_KEY). Existing suggestions are still listed, but new ones cannot be generated.</p>}

      <div className="flex gap-1.5 flex-wrap">
        {[{ value: 'new,reviewed,accepted', label: 'Open' }, ...STATUSES, { value: '', label: 'All' }].map((s) => (
          <button key={s.label} onClick={() => setStatus(s.value)} className={`px-3 py-1.5 rounded-full text-xs border ${status === s.value ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>
            {s.label}{s.value && !s.value.includes(',') && counts[s.value] != null ? ` (${counts[s.value]})` : ''}
          </button>
        ))}
      </div>

      {isLoading ? <div className="skeleton h-64 rounded-2xl" /> : ideas.length === 0 ? (
        <Card><EmptyState compact icon={Lightbulb} title="No suggestions here" description="Run a test on this project, then generate suggestions. Gemini receives only real check results, page data and health metrics." /></Card>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {ideas.map((s) => (
            <Card key={s._id} bodyClass="p-5 flex flex-col h-full">
              <div className="flex items-center gap-2 flex-wrap mb-2">
                <span className={`text-[11px] px-2 py-0.5 rounded-full ${STATUS_CLS[s.status]}`}>{STATUSES.find((x) => x.value === s.status)?.label}</span>
                <SeverityPill severity={s.priority} />
                <span className="text-[11px] text-slate-400 capitalize">{s.category.replace('_', ' ')}</span>
              </div>
              <h3 className="font-semibold text-slate-900 dark:text-white text-sm">{s.title}</h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 line-clamp-3">{s.description}</p>
              <dl className="text-xs mt-3 grid grid-cols-2 gap-y-1 text-slate-500">
                <dt>Effort</dt><dd className="text-slate-700 dark:text-slate-200">{EFFORT[s.effort]}</dd>
                <dt>AI confidence</dt><dd className="text-slate-700 dark:text-slate-200 capitalize">{s.confidence}</dd>
                <dt>Evidence</dt><dd className="text-slate-700 dark:text-slate-200">{s.evidence?.length || 0} item(s)</dd>
                {s.relatedModule && <><dt>Module</dt><dd className="text-slate-700 dark:text-slate-200">{s.relatedModule}</dd></>}
              </dl>
              <div className="mt-auto pt-4 space-y-2">
                {s.convertedIssue && <Link to={`/issues/${s.convertedIssue._id}`} className="text-xs text-indigo-600 hover:underline flex items-center gap-1"><Link2 className="h-3 w-3" /> {s.convertedIssue.identifier}: {s.convertedIssue.status}</Link>}
                {canManage && s.status !== 'converted' && (
                  <select className="form-input py-1 text-xs" value={s.assignee?._id || ''} onChange={(e) => assign(s, e.target.value || null)} aria-label="Assign developer">
                    <option value="">{s.assignee ? '— clear assignee —' : 'Assign developer…'}</option>
                    {members.map((m) => <option key={m.user._id} value={m.user._id}>{pname(m.user)}</option>)}
                  </select>
                )}
                {!canManage && s.assignee && <p className="text-xs text-slate-500 flex items-center gap-1"><UserPlus className="h-3 w-3" /> {pname(s.assignee)}</p>}
                <div className="flex items-center justify-between gap-2">
                  <button className="text-xs text-indigo-600 hover:underline flex items-center gap-1" onClick={() => setDetail(s)}><Eye className="h-3.5 w-3.5" /> View details</button>
                  <span className="text-[10px] text-slate-400">{format(new Date(s.createdAt), 'dd MMM yyyy')}</span>
                </div>
                <Actions s={s} compact />
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={!!detail} onClose={() => setDetail(null)} title={detail?.title || ''} wide footer={detail && <Actions s={detail} />}>
        {detail && (
          <div className="space-y-4 text-sm">
            <AiLabel text={detail.label} />
            <p className="text-slate-700 dark:text-slate-200 whitespace-pre-line">{detail.description}</p>
            {detail.rationale && <div><div className="text-xs font-semibold text-slate-500 mb-1">Why it is recommended</div><p>{detail.rationale}</p></div>}
            {detail.expectedBenefit && <div><div className="text-xs font-semibold text-slate-500 mb-1">Expected benefit</div><p>{detail.expectedBenefit}</p></div>}
            <div className="grid sm:grid-cols-4 gap-3 text-xs">
              <div><div className="text-slate-500">Priority</div><SeverityPill severity={detail.priority} /></div>
              <div><div className="text-slate-500">Effort</div>{EFFORT[detail.effort]}</div>
              <div><div className="text-slate-500">AI confidence</div><span className="capitalize">{detail.confidence}</span></div>
              <div><div className="text-slate-500">Model</div>{detail.model} · {detail.promptVersion}</div>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 mb-1">Supporting evidence (validated against real test data)</div>
              {detail.evidence?.length ? (
                <ul className="space-y-1 text-xs">
                  {detail.evidence.map((e, i) => (
                    <li key={i} className="flex gap-2"><span className="px-1.5 rounded bg-slate-100 dark:bg-slate-800 font-mono">{e.kind}</span>
                      {e.kind === 'check' && detail.job ? <Link className="text-indigo-600 hover:underline" to={`/lab/jobs/${detail.job}?tab=findings`}>{e.summary || e.ref}</Link> : <span>{e.summary || e.ref}</span>}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-xs text-slate-500">No evidence could be linked. This suggestion is ungrounded and its confidence is forced to low.</p>}
            </div>
            {detail.relatedUrl && <p className="text-xs">Related page: <a className="text-indigo-600 break-all" href={detail.relatedUrl} target="_blank" rel="noreferrer noopener">{detail.relatedUrl}</a></p>}
            {detail.reviewedBy && <p className="text-xs text-slate-500">Reviewed by {pname(detail.reviewedBy)} {detail.reviewedAt && format(new Date(detail.reviewedAt), 'dd MMM yyyy')}</p>}
          </div>
        )}
      </Modal>
    </div>
  )
}
