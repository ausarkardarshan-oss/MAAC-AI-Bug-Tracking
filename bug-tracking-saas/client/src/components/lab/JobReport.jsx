import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { format } from 'date-fns'
import { Mail, FileSpreadsheet, Send, CheckCircle2, XCircle, MinusCircle, History } from 'lucide-react'
import { emailReport, getEmailHistory, downloadBugsExcel, getAssignees, getCapabilities } from '../../services/labApi'
import { Card } from './LabShared'

const GROUPS = [
  { value: 'assigned', label: 'Assigned developers', desc: 'Everyone assigned a bug from this run' },
  { value: 'project_managers', label: 'Project managers', desc: 'Members with the project manager role' },
  { value: 'qa_team', label: 'QA team', desc: 'QA leads' },
]
const RESULT = {
  sent: { icon: CheckCircle2, cls: 'text-green-600' },
  failed: { icon: XCircle, cls: 'text-red-600' },
  skipped: { icon: MinusCircle, cls: 'text-slate-400' },
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function JobReport({ job, canReport }) {
  const qc = useQueryClient()
  const [modes, setModes] = useState(['assigned'])
  const [picked, setPicked] = useState([])
  const [extra, setExtra] = useState('')
  const [includeExcel, setIncludeExcel] = useState(true)
  const [sending, setSending] = useState(false)
  const [last, setLast] = useState(null)
  const { data: capRes } = useQuery({ queryKey: ['lab-capabilities'], queryFn: getCapabilities, staleTime: 60000 })
  const smtp = capRes?.data?.data?.smtp
  const { data: memRes } = useQuery({ queryKey: ['lab-assignees'], queryFn: getAssignees, staleTime: 60000, enabled: canReport })
  const members = memRes?.data?.data?.members ?? []
  const { data: histRes } = useQuery({ queryKey: ['lab-email-history', job._id], queryFn: () => getEmailHistory({ job: job._id }), enabled: canReport })
  const history = histRes?.data?.data?.history ?? []

  const send = async () => {
    const custom = [...picked, ...extra.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean)]
    const bad = custom.filter((e) => !EMAIL_RE.test(e))
    if (bad.length) return toast.error(`Invalid email: ${bad[0]}`)
    if (!modes.length && !custom.length) return toast.error('Choose at least one recipient')
    if (!window.confirm(`Send this testing report${includeExcel ? ' with the Excel attachment' : ''}?`)) return
    setSending(true)
    try {
      const r = await emailReport(job._id, { modes, recipients: [...new Set(custom)], includeExcel })
      const d = r.data.data
      if (r.status >= 400) throw Object.assign(new Error(r.data?.error?.message || 'Email failed'), {})
      setLast(d)
      if (d.sent) toast.success(`Sent to ${d.sent} recipient(s)${d.failed ? `, ${d.failed} failed` : ''}`)
      else if (d.skipped) toast.error('Not sent: SMTP is not configured on the server')
      else toast.error('No email was accepted by the provider')
      qc.invalidateQueries({ queryKey: ['lab-email-history', job._id] })
    } catch (e) { toast.error(e.message || 'Email failed') } finally { setSending(false) }
  }

  const exportJob = async () => {
    try { const r = await downloadBugsExcel({ job: job._id }); toast.success(`Downloaded ${r.fileName} (${r.count} bug(s))`) } catch (e) { toast.error(e.message || 'Export failed') }
  }

  return (
    <div className="grid lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 space-y-6">
        <Card title="Email bug report" icon={Mail}>
          {!canReport ? <p className="text-sm text-slate-500">Only QA leads, project managers and admins can send reports.</p> : (
            <div className="space-y-4">
              {smtp === false && <p className="text-xs rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 p-3">SMTP is not configured (set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM). Attempts are recorded as <strong>skipped</strong>. Nothing is reported as sent.</p>}
              <div className="grid sm:grid-cols-3 gap-2">
                {GROUPS.map((g) => (
                  <label key={g.value} className={`p-3 rounded-xl border cursor-pointer ${modes.includes(g.value) ? 'border-indigo-300 bg-indigo-50/60 dark:border-indigo-700 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-700'}`}>
                    <input type="checkbox" className="mr-2" checked={modes.includes(g.value)} onChange={(e) => setModes((m) => (e.target.checked ? [...m, g.value] : m.filter((x) => x !== g.value)))} />
                    <span className="text-sm font-medium">{g.label}</span>
                    <span className="block text-xs text-slate-500 mt-0.5">{g.desc}</span>
                  </label>
                ))}
              </div>
              <div>
                <label className="form-label">Selected recipients</label>
                <select multiple className="form-input h-28" value={picked} onChange={(e) => setPicked([...e.target.selectedOptions].map((o) => o.value))}>
                  {members.map((m) => <option key={m.user._id} value={m.user.email}>{m.user.firstName} {m.user.lastName} &lt;{m.user.email}&gt; · {m.role.replace('_', ' ')}</option>)}
                </select>
                <p className="text-xs text-slate-500 mt-1">Ctrl/Cmd-click to select several. Reports go only to members of this organization.</p>
              </div>
              <div>
                <label className="form-label">Additional member emails</label>
                <input className="form-input" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="dev@yourcompany.com, qa@yourcompany.com" />
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeExcel} onChange={(e) => setIncludeExcel(e.target.checked)} /> Attach Excel bug report (.xlsx)</label>
              <button onClick={send} disabled={sending} className="btn-primary flex items-center gap-2"><Send className="h-4 w-4" /> {sending ? 'Sending…' : 'Send report'}</button>
              {last && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 text-xs space-y-1">
                  <div className="font-semibold">Report {last.reportId}</div>
                  {last.results.map((r) => { const R = RESULT[r.status] || RESULT.skipped; const I = R.icon; return <div key={r.email} className="flex items-center gap-2"><I className={`h-3.5 w-3.5 ${R.cls}`} /> {r.email} · {r.status}{r.errorMessage ? ` (${r.errorMessage})` : ''}</div> })}
                </div>
              )}
            </div>
          )}
        </Card>

        {canReport && (
          <Card title="Email history for this run" icon={History} bodyClass="p-0">
            {history.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No reports sent from this run yet.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500"><tr>{['Recipient', 'Subject', 'Report', 'Sent by', 'Date', 'Status'].map((h) => <th key={h} className="text-left font-medium px-4 py-2">{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {history.map((h) => (
                      <tr key={h._id}>
                        <td className="px-4 py-2">{h.recipients.join(', ')}</td>
                        <td className="px-4 py-2 max-w-[220px] truncate" title={h.subject}>{h.subject}</td>
                        <td className="px-4 py-2 font-mono">{h.reportFile}</td>
                        <td className="px-4 py-2">{h.sentBy ? `${h.sentBy.firstName} ${h.sentBy.lastName}` : '—'}</td>
                        <td className="px-4 py-2 whitespace-nowrap">{format(new Date(h.createdAt), 'dd MMM yyyy HH:mm')}</td>
                        <td className="px-4 py-2"><span className={RESULT[h.status]?.cls}>{h.status}</span>{h.errorMessage && <span className="text-slate-400"> · {h.errorMessage}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </div>

      <Card title="Excel report" icon={FileSpreadsheet}>
        <p className="text-sm text-slate-600 dark:text-slate-300">Download a real .xlsx with this run's bugs (frozen header, filters, severity colours) plus <em>Summary</em> and <em>Findings</em> sheets built from the stored checks.</p>
        <button onClick={exportJob} className="btn-secondary mt-4 flex items-center gap-2"><FileSpreadsheet className="h-4 w-4" /> Download .xlsx</button>
        <p className="text-xs text-slate-500 mt-3">For exports across projects, developers or severities use <strong>Lab Reports</strong>.</p>
      </Card>
    </div>
  )
}
