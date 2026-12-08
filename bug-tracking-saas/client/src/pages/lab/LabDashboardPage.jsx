import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { formatDistanceToNow } from 'date-fns'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, LineChart, Line, Legend, Cell,
} from 'recharts'
import {
  FlaskConical, Globe, Upload, FolderKanban, PlayCircle, FileSearch, ClipboardList, CheckCircle2, XCircle, Ban,
  Bug, ShieldAlert, AlertTriangle, Target, Activity, Sparkles, HeartPulse,
} from 'lucide-react'
import { getLabStats, getCapabilities, listProjects } from '../../services/labApi'
import { useAuth } from '../../context/AuthContext'
import MetricCard from '../../components/dashboard/MetricCard'
import EmptyState from '../../components/common/EmptyState'
import { Card, JobStatusBadge, jobLabel } from '../../components/lab/LabShared'

// Fixed status palette (never reused as series colours); every bar is also named on its axis.
const STATUS_COLOR = { good: '#0aac23', warning: '#fbb315', serious: '#f18a59', critical: '#dc3c3d', neutral: '#94a3b8' }
const SERIES_BLUE = '#257de0'
const AXIS = { fontSize: 11, fill: '#64748b' }

const ChartTip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 shadow-lg text-xs">
      <div className="font-semibold text-slate-800 dark:text-slate-100 mb-1">{label ?? payload[0].payload.name}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color || p.payload.fill }} /> {p.name}: <strong className="text-slate-900 dark:text-white">{p.value}</strong>
        </div>
      ))}
    </div>
  )
}

const NoData = ({ text }) => <div className="h-56 flex items-center justify-center text-sm text-slate-400">{text}</div>

export default function LabDashboardPage() {
  const { currentOrg } = useAuth()
  const [days, setDays] = useState(30)
  const [project, setProject] = useState('')
  const { data: projectsRes } = useQuery({ queryKey: ['projects-list', currentOrg?._id], queryFn: listProjects, enabled: !!currentOrg })
  const projects = projectsRes?.data?.data?.projects ?? []
  const { data, isLoading } = useQuery({
    queryKey: ['lab-stats', currentOrg?._id, days, project],
    queryFn: () => getLabStats({ days, ...(project && { project }) }),
    enabled: !!currentOrg,
    refetchInterval: 15000,
  })
  const { data: capRes } = useQuery({ queryKey: ['lab-capabilities'], queryFn: getCapabilities, staleTime: 60000 })
  const caps = capRes?.data?.data
  const d = data?.data?.data
  const s = d?.summary

  const statusData = s ? [
    { name: 'Passed', value: s.checksPassed, fill: STATUS_COLOR.good },
    { name: 'Failed', value: s.checksFailed, fill: STATUS_COLOR.critical },
    { name: 'Warning', value: s.checksWarning, fill: STATUS_COLOR.warning },
    { name: 'Blocked', value: s.checksBlocked, fill: STATUS_COLOR.serious },
    { name: 'Needs review', value: s.checksNeedsReview, fill: STATUS_COLOR.neutral },
    { name: 'Not tested', value: s.checksNotTested, fill: STATUS_COLOR.neutral },
  ] : []
  const sevData = d ? [
    { name: 'Critical', value: d.bugsBySeverity.critical || 0, fill: STATUS_COLOR.critical },
    { name: 'High', value: d.bugsBySeverity.high || 0, fill: STATUS_COLOR.serious },
    { name: 'Medium', value: d.bugsBySeverity.medium || 0, fill: STATUS_COLOR.warning },
    { name: 'Low', value: d.bugsBySeverity.low || 0, fill: STATUS_COLOR.neutral },
  ] : []
  const hasBugs = sevData.some((x) => x.value > 0)
  const moduleData = (d?.bugsByModule || []).map((m) => ({ name: m.module, value: m.findings, bugs: m.bugs }))
  const history = d?.history || []

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-xl bg-indigo-100 dark:bg-indigo-900/40 flex items-center justify-center"><FlaskConical className="h-5 w-5 text-indigo-600 dark:text-indigo-400" /></div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">Testing Overview</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">Every number comes from executed tests stored in the database.</p>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <select className="form-input py-2 text-sm w-auto" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project filter">
            <option value="">All projects</option>
            {projects.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
          </select>
          <select className="form-input py-2 text-sm w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Time range">
            {[7, 30, 90, 365].map((n) => <option key={n} value={n}>Last {n} days</option>)}
          </select>
          <Link to="/lab/url-test" className="btn-primary text-sm flex items-center gap-1.5"><Globe className="h-4 w-4" /> Test website</Link>
          <Link to="/lab/zip-test" className="btn-secondary text-sm flex items-center gap-1.5"><Upload className="h-4 w-4" /> Upload ZIP</Link>
        </div>
      </div>

      {caps && (!caps.playwright || !caps.ai?.configured || !caps.docker || !caps.smtp) && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-200 flex gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            Some optional capabilities are off on the worker:
            {!caps.playwright && ' Playwright (browser testing disabled);'}
            {!caps.ai?.configured && ' Gemini (set GEMINI_API_KEY: rule-based tests still run);'}
            {!caps.docker && ' Docker (ZIP sandbox disabled; k6/ZAP/Newman use Native fallback if installed);'}
            {!caps.smtp && ' SMTP (email reports are recorded as skipped).'}
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-4">
        <MetricCard loading={isLoading} title="Projects tested" value={s?.totalTestingProjects ?? 0} icon={FolderKanban} color="indigo" />
        <MetricCard loading={isLoading} title="Test runs" value={s?.totalJobs ?? 0} icon={PlayCircle} color="violet" />
        <MetricCard loading={isLoading} title="Pages discovered" value={s?.totalPages ?? 0} icon={FileSearch} color="blue" />
        <MetricCard loading={isLoading} title="Generated test cases" value={s?.totalTestCases ?? 0} icon={ClipboardList} color="cyan" />
        <MetricCard loading={isLoading} title="Passed checks" value={s?.checksPassed ?? 0} icon={CheckCircle2} color="green" />
        <MetricCard loading={isLoading} title="Failed checks" value={(s?.checksFailed ?? 0) + (s?.checksWarning ?? 0)} icon={XCircle} color="red" />
        <MetricCard loading={isLoading} title="Blocked checks" value={s?.checksBlocked ?? 0} icon={Ban} color="amber" />
        <MetricCard loading={isLoading} title="Bugs filed" value={s?.bugsDetected ?? 0} icon={Bug} color="rose" />
        <MetricCard loading={isLoading} title="Critical bugs" value={s?.criticalBugs ?? 0} icon={ShieldAlert} color="red" />
        <MetricCard loading={isLoading} title="High-priority bugs" value={s?.highBugs ?? 0} icon={AlertTriangle} color="amber" />
        <MetricCard loading={isLoading} title="Element coverage" value={s?.coveragePercent != null ? `${s.coveragePercent}%` : 'Not tested'} icon={Target} color="blue" />
        <MetricCard loading={isLoading} title="Pass rate" value={s?.passRate != null ? `${s.passRate}%` : '—'} icon={Activity} color="green" />
      </div>

      {!isLoading && s && s.totalJobs === 0 ? (
        <Card><EmptyState icon={FlaskConical} title="No testing runs in this period" description="Start a website test or upload a project ZIP. Results, coverage and bugs will appear here."
          action={{ label: 'Test a website', icon: Globe, onClick: () => { window.location.href = '/lab/url-test' } }} /></Card>
      ) : (
        <>
          <div className="grid lg:grid-cols-2 gap-6">
            <Card title="Test execution status" icon={Activity}>
              {s?.totalChecks ? (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={statusData} layout="vertical" margin={{ left: 8, right: 24 }} barCategoryGap={6}>
                    <CartesianGrid horizontal={false} stroke="#e2e8f0" strokeOpacity={0.5} />
                    <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} allowDecimals={false} />
                    <YAxis type="category" dataKey="name" tick={AXIS} axisLine={false} tickLine={false} width={90} />
                    <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
                    <Bar dataKey="value" name="Checks" radius={[0, 4, 4, 0]} maxBarSize={18}>{statusData.map((e) => <Cell key={e.name} fill={e.fill} />)}</Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : <NoData text="No checks executed yet" />}
            </Card>
            <Card title="Bugs by severity" icon={Bug}>
              {hasBugs ? (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={sevData} margin={{ top: 8, right: 8 }} barCategoryGap="30%">
                    <CartesianGrid vertical={false} stroke="#e2e8f0" strokeOpacity={0.5} />
                    <XAxis dataKey="name" tick={AXIS} axisLine={false} tickLine={false} />
                    <YAxis tick={AXIS} axisLine={false} tickLine={false} allowDecimals={false} width={32} />
                    <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
                    <Bar dataKey="value" name="Bugs" radius={[4, 4, 0, 0]} maxBarSize={44}>{sevData.map((e) => <Cell key={e.name} fill={e.fill} />)}</Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : <NoData text="No bugs filed from testing runs yet" />}
            </Card>
            <Card title="Failures by module" icon={FileSearch}>
              {moduleData.length ? (
                <ResponsiveContainer width="100%" height={Math.max(200, moduleData.length * 28)}>
                  <BarChart data={moduleData} layout="vertical" margin={{ left: 8, right: 24 }} barCategoryGap={6}>
                    <CartesianGrid horizontal={false} stroke="#e2e8f0" strokeOpacity={0.5} />
                    <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} allowDecimals={false} />
                    <YAxis type="category" dataKey="name" tick={AXIS} axisLine={false} tickLine={false} width={110} />
                    <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
                    <Bar dataKey="value" name="Failed checks" fill={SERIES_BLUE} radius={[0, 4, 4, 0]} maxBarSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              ) : <NoData text="No failures recorded" />}
            </Card>
            <Card title="Testing history" icon={PlayCircle}>
              {history.length ? (
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={history} margin={{ top: 8, right: 12 }}>
                    <CartesianGrid vertical={false} stroke="#e2e8f0" strokeOpacity={0.5} />
                    <XAxis dataKey="date" tick={AXIS} axisLine={false} tickLine={false} />
                    <YAxis tick={AXIS} axisLine={false} tickLine={false} allowDecimals={false} width={36} />
                    <Tooltip content={<ChartTip />} />
                    <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey="passed" name="Passed checks" stroke={STATUS_COLOR.good} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 5 }} />
                    <Line type="monotone" dataKey="failed" name="Failed checks" stroke={STATUS_COLOR.critical} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 5 }} />
                  </LineChart>
                </ResponsiveContainer>
              ) : <NoData text="No finished runs in this period" />}
            </Card>
          </div>

          <div className="grid lg:grid-cols-3 gap-6">
            <Card title="Latest testing activity" icon={Activity} className="lg:col-span-2" bodyClass="p-0"
              actions={<Link to="/lab/jobs" className="text-xs text-indigo-600 hover:underline">View all</Link>}>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {(d?.recentJobs || []).map((j) => (
                  <li key={j._id}>
                    <Link to={`/lab/jobs/${j._id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      {j.jobType === 'website_url' ? <Globe className="h-4 w-4 text-indigo-500 shrink-0" /> : <Upload className="h-4 w-4 text-purple-500 shrink-0" />}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-slate-900 dark:text-white truncate">{jobLabel(j)}</div>
                        <div className="text-xs text-slate-500 truncate">{j.project?.name} · {formatDistanceToNow(new Date(j.createdAt), { addSuffix: true })}</div>
                      </div>
                      <span className="text-xs text-slate-500 hidden sm:block">{j.passedTests} passed · {j.failedTests} failed</span>
                      <JobStatusBadge status={j.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
            <div className="space-y-4">
              <Link to="/lab/health" className="block"><Card className="hover:border-indigo-300 transition-colors"><div className="flex gap-3"><HeartPulse className="h-6 w-6 text-rose-500" /><div><div className="font-semibold text-sm text-slate-900 dark:text-white">Project Health Score</div><p className="text-xs text-slate-500 mt-0.5">Category scores computed from executed checks; untested areas are shown as Not Tested.</p></div></div></Card></Link>
              <Link to="/lab/innovation" className="block"><Card className="hover:border-indigo-300 transition-colors"><div className="flex gap-3"><Sparkles className="h-6 w-6 text-fuchsia-500" /><div><div className="font-semibold text-sm text-slate-900 dark:text-white">AI Innovation Hub</div><p className="text-xs text-slate-500 mt-0.5">Gemini improvement ideas grounded in your test evidence. Recommendations, not bugs.</p></div></div></Card></Link>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
