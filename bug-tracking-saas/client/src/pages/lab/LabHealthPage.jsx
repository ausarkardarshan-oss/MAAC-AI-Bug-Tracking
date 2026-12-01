import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { format } from 'date-fns'
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import { HeartPulse, Info, ShieldAlert, AlertTriangle, ArrowRight, MinusCircle } from 'lucide-react'
import { getProjectHealth, listProjects } from '../../services/labApi'
import { useAuth } from '../../context/AuthContext'
import { Card, ProgressBar } from '../../components/lab/LabShared'
import EmptyState from '../../components/common/EmptyState'

const band = (s) => (s == null ? { label: 'Not tested', cls: 'text-slate-400' } : s >= 85 ? { label: 'Good', cls: 'text-green-600' } : s >= 65 ? { label: 'Fair', cls: 'text-amber-600' } : { label: 'Poor', cls: 'text-red-600' })
const FINDING_CATEGORY = { UI: 'UI', Functional: 'Functional,Runtime', API: 'API', Accessibility: 'Accessibility', Performance: 'Performance', Security: 'Security', 'Code Quality': 'Code Quality,Build' }

export default function LabHealthPage() {
  const { currentOrg } = useAuth()
  const [project, setProject] = useState('')
  const { data: pr } = useQuery({ queryKey: ['projects-list', currentOrg?._id], queryFn: listProjects, enabled: !!currentOrg })
  const projects = pr?.data?.data?.projects ?? []
  useEffect(() => { if (!project && projects.length) setProject(projects[0]._id) }, [projects, project])
  const { data, isLoading, error } = useQuery({ queryKey: ['lab-health', project], queryFn: () => getProjectHealth(project), enabled: !!project })
  const h = data?.data?.data
  const webJob = h?.basedOn?.find((b) => b.jobType === 'website_url')?.jobId
  const zipJob = h?.basedOn?.find((b) => b.jobType === 'zip_upload')?.jobId
  const findingsLink = (cat) => {
    const job = cat === 'Code Quality' ? zipJob || webJob : webJob || zipJob
    return job ? `/lab/jobs/${job}?tab=findings&category=${encodeURIComponent(FINDING_CATEGORY[cat] || cat)}` : null
  }
  const ob = band(h?.overall)

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-xl bg-rose-100 dark:bg-rose-900/40 flex items-center justify-center"><HeartPulse className="h-5 w-5 text-rose-600" /></div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">Project Health Score</h1>
            <p className="text-sm text-slate-500">Computed only from executed test checks. Areas that were not tested are never counted as passing.</p>
          </div>
        </div>
        <select className="form-input w-auto" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
          {projects.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
        </select>
      </div>

      {!projects.length ? <EmptyState title="No projects" description="Create a project first." /> : isLoading || !h ? (error ? <EmptyState title="Could not load health" description={error.message} /> : <div className="skeleton h-72 rounded-2xl" />) : (
        <>
          <div className="grid lg:grid-cols-3 gap-6">
            <Card>
              <div className="text-center py-4">
                <div className={`text-6xl font-bold ${ob.cls}`}>{h.overall ?? '—'}</div>
                <div className={`text-sm font-medium mt-1 ${ob.cls}`}>{h.overall == null ? 'Not tested yet' : `${ob.label} · out of 100`}</div>
                <p className="text-xs text-slate-500 mt-3">Based on {h.testedCategories} of {h.totalCategories} categories that have test results</p>
                <div className="flex justify-center gap-6 mt-5 text-sm">
                  <div><div className="font-bold text-red-600 flex items-center gap-1 justify-center"><ShieldAlert className="h-4 w-4" />{h.criticalFindings}</div><div className="text-xs text-slate-500">Critical findings</div></div>
                  <div><div className="font-bold text-orange-600 flex items-center gap-1 justify-center"><AlertTriangle className="h-4 w-4" />{h.highFindings}</div><div className="text-xs text-slate-500">High findings</div></div>
                  <div><div className="font-bold text-slate-800 dark:text-white">{h.coverage?.elementsDiscovered ? `${h.coverage.percent}%` : '—'}</div><div className="text-xs text-slate-500">Element coverage</div></div>
                </div>
                {h.basedOn?.length === 0 && <p className="text-xs text-slate-500 mt-4">No finished test runs for this project. <Link to="/lab/url-test" className="text-indigo-600">Run a test</Link>.</p>}
              </div>
            </Card>
            <Card title="Health trend (per finished run)" className="lg:col-span-2">
              {h.trend?.filter((t) => t.overall != null).length >= 1 ? (
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={h.trend.map((t) => ({ ...t, when: t.at ? format(new Date(t.at), 'dd MMM HH:mm') : '' }))} margin={{ top: 8, right: 12 }}>
                    <CartesianGrid vertical={false} stroke="#e2e8f0" strokeOpacity={0.5} />
                    <XAxis dataKey="when" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={32} />
                    <Tooltip formatter={(v) => [v ?? 'Not tested', 'Overall score']} labelFormatter={(l, p) => `${p?.[0]?.payload?.label || ''} · ${l}`} />
                    <Line type="monotone" dataKey="overall" name="Overall score" stroke="#257de0" strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 5 }} connectNulls={false} />
                  </LineChart>
                </ResponsiveContainer>
              ) : <div className="h-56 flex items-center justify-center text-sm text-slate-400">No scored runs yet</div>}
            </Card>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {h.categories.map((c) => {
              const b = band(c.score)
              const link = c.score != null && c.name !== 'Test Coverage' ? findingsLink(c.name) : null
              return (
                <Card key={c.name}>
                  <div className="flex items-start justify-between">
                    <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">{c.name}</div>
                    {c.score == null && <MinusCircle className="h-4 w-4 text-slate-300" />}
                  </div>
                  <div className={`text-3xl font-bold mt-2 ${b.cls}`}>{c.score ?? 'Not Tested'}</div>
                  {c.score != null && <ProgressBar percent={c.score} className="mt-2" />}
                  <p className="text-xs text-slate-500 mt-2">
                    {c.name === 'Test Coverage' ? c.basis : c.score == null ? 'No executed checks in this category' : `${c.passed} passed · ${c.failed} failed · ${c.warning} warnings${c.critical ? ` · ${c.critical} critical` : ''}`}
                  </p>
                  {link && <Link to={link} className="text-xs text-indigo-600 hover:underline inline-flex items-center gap-1 mt-2">View findings <ArrowRight className="h-3 w-3" /></Link>}
                </Card>
              )
            })}
          </div>

          <Card title="How the score is calculated" icon={Info}>
            <p className="text-sm text-slate-600 dark:text-slate-300">{h.formula}</p>
            <p className="text-xs text-slate-500 mt-2">Inputs: the latest finished website run and the latest finished ZIP run of this project. Blocked, needs-review and not-tested checks are excluded because they were not judged. Test Coverage = elements exercised ÷ elements discovered on the latest website run.</p>
            {h.basedOn?.length > 0 && <p className="text-xs text-slate-500 mt-2">Based on: {h.basedOn.map((b) => <Link key={b.jobId} className="text-indigo-600 hover:underline mr-2" to={`/lab/jobs/${b.jobId}`}>{b.jobType === 'website_url' ? 'website run' : 'ZIP run'} ({b.completedAt ? format(new Date(b.completedAt), 'dd MMM') : ''})</Link>)}</p>}
          </Card>
        </>
      )}
    </div>
  )
}
