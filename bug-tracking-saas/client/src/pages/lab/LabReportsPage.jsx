import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { format } from 'date-fns'
import { FileSpreadsheet, Filter, Mail, Download, CheckCircle2, XCircle, MinusCircle } from 'lucide-react'
import api from '../../services/api'
import { downloadBugsExcel, getEmailHistory, listProjects, getAssignees, listJobs } from '../../services/labApi'
import { useAuth } from '../../context/AuthContext'
import { Card, jobLabel } from '../../components/lab/LabShared'
import Badge from '../../components/common/Badge'
import Pagination from '../../components/common/Pagination'

const SEVERITIES = ['critical', 'high', 'medium', 'low']
const RESULT = { sent: [CheckCircle2, 'text-green-600'], failed: [XCircle, 'text-red-600'], skipped: [MinusCircle, 'text-slate-400'] }
const REPORT_ROLES = ['org_owner', 'org_admin', 'project_manager', 'qa_lead']

export default function LabReportsPage() {
  const { currentOrg } = useAuth()
  const canReport = REPORT_ROLES.includes(currentOrg?.memberRole)
  const [f, setF] = useState({ project: '', assignee: '', job: '', severity: [], status: '' })
  const [sel, setSel] = useState([])
  const [page, setPage] = useState(1)
  const [histPage, setHistPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const set = (k, v) => { setF((x) => ({ ...x, [k]: v })); setSel([]); setPage(1) }

  const { data: pr } = useQuery({ queryKey: ['projects-list', currentOrg?._id], queryFn: listProjects, enabled: !!currentOrg })
  const projects = pr?.data?.data?.projects ?? []
  const { data: mr } = useQuery({ queryKey: ['lab-assignees'], queryFn: getAssignees, staleTime: 60000 })
  const members = mr?.data?.data?.members ?? []
  const { data: jr } = useQuery({ queryKey: ['lab-jobs-for-report', f.project], queryFn: () => listJobs({ limit: 50, ...(f.project && { project: f.project }) }) })
  const jobs = jr?.data?.data?.jobs ?? []
  const selectedJob = jobs.find((j) => j._id === f.job)

  // Preview: run-scoped bugs come from the job itself; otherwise the issue list with the same filters as the export
  const params = { page, limit: 20, type: 'bug', ...(f.project && { project: f.project }), ...(f.assignee && { assignee: f.assignee }), ...(f.severity.length && { severity: f.severity.join(',') }), ...(f.status && { status: f.status }) }
  const { data: ir, isLoading } = useQuery({ queryKey: ['report-issues', params], queryFn: () => api.get('/issues', { params }), enabled: !f.job, placeholderData: keepPreviousData })
  const { data: jobRes } = useQuery({ queryKey: ['lab-job', f.job], queryFn: () => api.get(`/lab/jobs/${f.job}`), enabled: !!f.job })
  let rows = f.job ? (jobRes?.data?.data?.job?.detectedBugs ?? []) : (ir?.data?.data?.issues ?? [])
  if (f.job) rows = rows.filter((b) => (!f.severity.length || f.severity.includes(b.severity)) && (!f.assignee || String(b.assignee?._id) === f.assignee) && (!f.status || b.status === f.status))
  const meta = f.job ? null : ir?.data?.meta

  const { data: hr } = useQuery({ queryKey: ['lab-email-history-all', histPage], queryFn: () => getEmailHistory({ page: histPage, limit: 15 }), enabled: canReport })
  const history = hr?.data?.data?.history ?? []
  const hmeta = hr?.data?.meta

  const exportNow = async () => {
    setBusy(true)
    try {
      const body = sel.length ? { ids: sel } : { ...(f.project && { project: f.project }), ...(f.assignee && { assignee: f.assignee }), ...(f.job && { job: f.job }), ...(f.severity.length && { severity: f.severity.join(',') }), ...(f.status && { status: f.status }) }
      const r = await downloadBugsExcel(body)
      toast.success(r.count ? `Exported ${r.count} bug(s) to ${r.fileName}` : 'Exported. No bugs matched these filters.')
    } catch (e) { toast.error(e.message || 'Export failed') } finally { setBusy(false) }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <div className="h-11 w-11 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center"><FileSpreadsheet className="h-5 w-5 text-emerald-600" /></div>
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Lab Reports</h1>
          <p className="text-sm text-slate-500">Export real bug data to Excel and review report emails.</p>
        </div>
      </div>

      <Card title="Excel bug export" icon={Filter}
        actions={<button onClick={exportNow} disabled={busy} className="btn-primary text-sm flex items-center gap-1.5"><Download className="h-4 w-4" /> {busy ? 'Building…' : sel.length ? `Export ${sel.length} selected` : 'Export filtered bugs'}</button>}>
        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div><label className="form-label">Project</label><select className="form-input" value={f.project} onChange={(e) => { set('project', e.target.value); set('job', '') }}><option value="">All projects</option>{projects.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}</select></div>
          <div><label className="form-label">Testing run</label><select className="form-input" value={f.job} onChange={(e) => set('job', e.target.value)}><option value="">Any run</option>{jobs.map((j) => <option key={j._id} value={j._id}>{jobLabel(j)} · {format(new Date(j.createdAt), 'dd MMM HH:mm')}</option>)}</select></div>
          <div><label className="form-label">Developer</label><select className="form-input" value={f.assignee} onChange={(e) => set('assignee', e.target.value)}><option value="">Anyone</option>{members.map((m) => <option key={m.user._id} value={m.user._id}>{m.user.firstName} {m.user.lastName}</option>)}</select></div>
          <div><label className="form-label">Status</label><select className="form-input" value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">Any status</option>{['new', 'assigned', 'in_progress', 'in_review', 'resolved', 'closed', 'reopened'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></div>
          <div>
            <div className="form-label">Severity</div>
            <div className="flex flex-wrap gap-1.5">
              {SEVERITIES.map((s) => { const on = f.severity.includes(s); return <button type="button" key={s} onClick={() => set('severity', on ? f.severity.filter((x) => x !== s) : [...f.severity, s])} aria-pressed={on} className={`px-2 py-1 rounded text-xs border capitalize ${on ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200 dark:border-slate-700'}`}>{s}</button> })}
            </div>
          </div>
        </div>
        <p className="text-xs text-slate-500 mt-3">Columns: Bug ID, title, description, project, page/module, URL, severity, priority, category, steps, expected/actual, assignee, status, test case & run IDs, created date, screenshot reference. The workbook also has Summary and Findings sheets.{selectedJob ? ` Scoped to run "${jobLabel(selectedJob)}".` : ''}</p>

        <div className="mt-4 border border-slate-100 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 w-8"><input type="checkbox" aria-label="Select all on page" checked={rows.length > 0 && rows.every((r) => sel.includes(r._id))} onChange={(e) => setSel(e.target.checked ? [...new Set([...sel, ...rows.map((r) => r._id)])] : sel.filter((id) => !rows.some((r) => r._id === id)))} /></th>
                {['Bug', 'Title', 'Severity', 'Status', 'Assignee'].map((h) => <th key={h} className="text-left font-medium px-3 py-2">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {isLoading && !f.job ? <tr><td colSpan={6} className="p-4"><div className="skeleton h-10 rounded" /></td></tr>
                : rows.length === 0 ? <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400 text-sm">No bugs match these filters</td></tr>
                  : rows.map((b) => (
                    <tr key={b._id}>
                      <td className="px-3 py-2"><input type="checkbox" aria-label={`Select ${b.identifier}`} checked={sel.includes(b._id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, b._id] : s.filter((x) => x !== b._id)))} /></td>
                      <td className="px-3 py-2 font-mono text-xs"><Link className="text-indigo-600 hover:underline" to={`/issues/${b._id}`}>{b.identifier}</Link></td>
                      <td className="px-3 py-2 max-w-md truncate">{b.title}</td>
                      <td className="px-3 py-2"><Badge type="severity" value={b.severity} /></td>
                      <td className="px-3 py-2"><Badge type="status" value={b.status} /></td>
                      <td className="px-3 py-2 text-xs text-slate-500">{b.assignee ? `${b.assignee.firstName} ${b.assignee.lastName}` : 'Unassigned'}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
        {meta && meta.pages > 1 && <div className="mt-3"><Pagination page={page} totalPages={meta.pages} total={meta.total} limit={meta.limit} onPageChange={setPage} showLimitSelector={false} /></div>}
      </Card>

      {canReport && (
        <Card title="Report email history" icon={Mail} bodyClass="p-0">
          {history.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No report emails yet. Send one from a testing run's <em>Report & email</em> tab.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500"><tr>{['Recipient', 'Subject', 'Report ID', 'Run', 'Sent by', 'Sent', 'Status'].map((h) => <th key={h} className="text-left font-medium px-4 py-2">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {history.map((h) => {
                    const [I, cls] = RESULT[h.status] || RESULT.skipped
                    return (
                      <tr key={h._id}>
                        <td className="px-4 py-2">{h.recipients.join(', ')}</td>
                        <td className="px-4 py-2 max-w-[240px] truncate" title={h.subject}>{h.subject}</td>
                        <td className="px-4 py-2 font-mono">{h.reportFile}</td>
                        <td className="px-4 py-2">{h.job ? <Link className="text-indigo-600 hover:underline" to={`/lab/jobs/${h.job._id}`}>{jobLabel(h.job)}</Link> : '—'}</td>
                        <td className="px-4 py-2">{h.sentBy ? `${h.sentBy.firstName} ${h.sentBy.lastName}` : '—'}</td>
                        <td className="px-4 py-2 whitespace-nowrap">{format(new Date(h.createdAt), 'dd MMM yyyy HH:mm')}</td>
                        <td className={`px-4 py-2 ${cls}`}><span className="inline-flex items-center gap-1"><I className="h-3.5 w-3.5" />{h.status}</span>{h.errorMessage && <span className="text-slate-400"> · {h.errorMessage}</span>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {hmeta && hmeta.pages > 1 && <div className="px-5 py-3"><Pagination page={histPage} totalPages={hmeta.pages} total={hmeta.total} limit={hmeta.limit} onPageChange={setHistPage} showLimitSelector={false} /></div>}
        </Card>
      )}
    </div>
  )
}
