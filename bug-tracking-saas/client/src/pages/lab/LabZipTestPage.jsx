import { useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Upload, AlertCircle, FileArchive, Info, CheckCircle } from 'lucide-react'
import { uploadZipTest, getCapabilities } from '../../services/labApi'
import { useAuth } from '../../context/AuthContext'
import api from '../../services/api'
import toast from 'react-hot-toast'

const TECHNOLOGIES = [
  { value: 'react', label: 'React.js' },
  { value: 'vite', label: 'Vite' },
  { value: 'nodejs', label: 'Node.js' },
  { value: 'express', label: 'Express.js' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'other', label: 'Other / Auto-detect' },
]

// Sandbox stages a ZIP run can include. `needs` = stages the server adds automatically.
const STAGES = [
  { value: 'install', label: 'Install dependencies', desc: 'npm ci / npm install with lifecycle scripts disabled' },
  { value: 'audit', label: 'npm audit', desc: 'Known-vulnerable dependencies (needs a lockfile)' },
  { value: 'lint', label: 'ESLint', desc: "Project's own ESLint config", needs: ['install'] },
  { value: 'typecheck', label: 'TypeScript', desc: 'tsc --noEmit when tsconfig.json exists', needs: ['install'] },
  { value: 'build', label: 'Build', desc: 'npm run build, no network', needs: ['install'] },
  { value: 'test', label: 'Project tests', desc: 'npm test (Jest / Vitest / Playwright), no network', needs: ['install'] },
  { value: 'server', label: 'Start server app + browser test', desc: 'Express/Koa/Fastify/Next… started on an internal-only network, tested with Playwright', needs: ['install'] },
  { value: 'browser', label: 'Browser-test built frontend', desc: 'Serve dist/ build/ out/ and test with Playwright', needs: ['install', 'build'] },
  { value: 'semgrep', label: 'Semgrep', desc: 'Only when LAB_ENABLE_SEMGREP=true on the server' },
]
const ALL_STAGES = STAGES.map((s) => s.value)

const ENVIRONMENTS = [
  { value: 'development', label: 'Development' },
  { value: 'staging', label: 'Staging' },
  { value: 'testing', label: 'Testing' },
]

export default function LabZipTestPage() {
  const navigate = useNavigate()
  const { currentOrg } = useAuth()
  const fileInputRef = useRef(null)
  const [form, setForm] = useState({
    projectDisplayName: '',
    project: '',
    projectTechnology: 'other',
    targetEnvironment: 'development',
    testPlan: '',
    executionMinutes: 20,
    stages: ALL_STAGES,
  })
  // Stages pulled in by other selected stages (shown as locked so the user sees why they run)
  const requiredBy = (value) => STAGES.filter((s) => form.stages.includes(s.value) && s.needs?.includes(value)).map((s) => s.label)
  const toggleStage = (value) => setForm((p) => ({
    ...p,
    stages: p.stages.includes(value) ? p.stages.filter((s) => s !== value) : [...p.stages, value],
  }))
  const [file, setFile] = useState(null)
  const [loading, setLoading] = useState(false)
  const [uploadPct, setUploadPct] = useState(null)
  const [errors, setErrors] = useState({})
  const [dragOver, setDragOver] = useState(false)

  const { data: projectsRes } = useQuery({
    queryKey: ['projects-list', currentOrg?._id],
    queryFn: () => api.get('/projects?limit=100'),
    enabled: !!currentOrg,
  })
  const { data: testPlansRes } = useQuery({
    queryKey: ['test-plans-list', currentOrg?._id],
    queryFn: () => api.get('/testing/plans?limit=100'),
    enabled: !!currentOrg,
  })
  const { data: capRes, isLoading: capLoading } = useQuery({ queryKey: ['lab-capabilities'], queryFn: getCapabilities, staleTime: 60000 })
  const projects = projectsRes?.data?.data?.projects ?? []
  const testPlans = testPlansRes?.data?.data?.testPlans ?? []
  const sandboxAvailable = Boolean(capRes?.data?.data?.docker)

  useEffect(() => {
    if (!form.project && projects.length === 1) {
      setForm((p) => ({ ...p, project: projects[0]._id }))
    }
  }, [projects, form.project])

  const handleFile = (f) => {
    if (!f) return
    if (!f.name.toLowerCase().endsWith('.zip')) {
      toast.error('Only .zip files are supported')
      return
    }
    if (f.size > 50 * 1024 * 1024) {
      toast.error('File must be under 50 MB')
      return
    }
    setFile(f)
    if (!form.projectDisplayName.trim()) {
      setForm((p) => ({ ...p, projectDisplayName: f.name.replace(/\.zip$/i, '') }))
    }
    setErrors((e) => ({ ...e, file: undefined }))
  }

  const validate = () => {
    const e = {}
    if (!form.projectDisplayName.trim()) e.projectDisplayName = 'Project display name is required'
    if (!form.project) e.project = 'Please select a project'
    if (!file) e.file = 'Please upload a .zip file'
    if (!form.stages.length) e.stages = 'Select at least one stage'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const handleSubmit = async (ev) => {
    ev.preventDefault()
    if (!validate()) return
    setLoading(true)
    try {
      const fd = new FormData()
      fd.append('zipFile', file)
      fd.append('projectDisplayName', form.projectDisplayName.trim())
      fd.append('project', form.project)
      fd.append('projectTechnology', form.projectTechnology)
      fd.append('targetEnvironment', form.targetEnvironment)
      if (form.testPlan) fd.append('testPlan', form.testPlan)
      fd.append('executionTimeout', String(Math.min(Math.max(Number(form.executionMinutes) || 20, 2), 60) * 60))
      if (form.stages.length < ALL_STAGES.length) fd.append('stages', JSON.stringify(form.stages))

      setUploadPct(0)
      const res = await uploadZipTest(fd, (ev) => { if (ev.total) setUploadPct(Math.round((ev.loaded / ev.total) * 100)) })
      const jobId = res?.data?.data?.job?._id
      toast.success('ZIP uploaded — analysis started!')
      navigate(`/lab/jobs/${jobId}`)
    } catch (err) {
      toast.error(err?.message || 'Upload failed')
    } finally {
      setLoading(false)
      setUploadPct(null)
    }
  }

  return (
    <div className="p-6 max-w-3xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <Upload className="h-6 w-6 text-purple-600 dark:text-purple-400" />
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Upload Project ZIP</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Analyse project structure, dependencies, and test coverage readiness
          </p>
        </div>
      </div>

      {/* Sandbox notice */}
      {capLoading ? (
        <div className="skeleton h-12 rounded-lg mb-6" />
      ) : sandboxAvailable ? (
        <div className="rounded-lg bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800/60 p-3 flex gap-2 mb-6">
          <CheckCircle className="h-4 w-4 text-green-600 dark:text-green-400 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-green-800 dark:text-green-200">
            <strong>Docker sandbox active:</strong> Supported projects with a <code>package.json</code> test script
            will run inside an isolated container with no network access (<code>--network=none</code>) alongside static analysis.
          </p>
        </div>
      ) : (
        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3 flex gap-2 mb-6">
          <AlertCircle className="h-4 w-4 text-amber-500 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-amber-700 dark:text-amber-300">
            <strong>Static analysis only:</strong> Executing arbitrary uploaded project code requires Docker Desktop
            running on this machine (not currently installed/running). The system safely extracts and inspects your
            project structure, dependencies, test coverage, and security patterns without executing uploaded code.
          </p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm">
        {/* Project Display Name */}
        <div>
          <label className="form-label">Project Display Name *</label>
          <input
            className="form-input"
            placeholder="e.g. Frontend v2.3 build"
            value={form.projectDisplayName}
            onChange={(e) => setForm((p) => ({ ...p, projectDisplayName: e.target.value }))}
          />
          {errors.projectDisplayName && <p className="form-error">{errors.projectDisplayName}</p>}
        </div>

        {/* Project */}
        <div>
          <label className="form-label">Project *</label>
          <select
            className="form-input"
            value={form.project}
            onChange={(e) => setForm((p) => ({ ...p, project: e.target.value }))}
          >
            <option value="">— Select Project —</option>
            {projects.map((p) => (
              <option key={p._id} value={p._id}>{p.name} ({p.key})</option>
            ))}
          </select>
          {errors.project && <p className="form-error">{errors.project}</p>}
        </div>

        {/* Technology & Environment */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="form-label">Technology</label>
            <select
              className="form-input"
              value={form.projectTechnology}
              onChange={(e) => setForm((p) => ({ ...p, projectTechnology: e.target.value }))}
            >
              {TECHNOLOGIES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label">Target Environment</label>
            <select
              className="form-input"
              value={form.targetEnvironment}
              onChange={(e) => setForm((p) => ({ ...p, targetEnvironment: e.target.value }))}
            >
              {ENVIRONMENTS.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
            </select>
          </div>
        </div>

        {/* Test Plan (optional) */}
        <div>
          <label className="form-label">Test Plan <span className="text-slate-400 font-normal">(optional)</span></label>
          <select
            className="form-input"
            value={form.testPlan}
            onChange={(e) => setForm((p) => ({ ...p, testPlan: e.target.value }))}
          >
            <option value="">— None —</option>
            {testPlans.map((tp) => (
              <option key={tp._id} value={tp._id}>{tp.name}</option>
            ))}
          </select>
        </div>

        {/* ZIP Upload */}
        <div>
          <label className="form-label">Project ZIP File * <span className="text-slate-400 font-normal">(max 50 MB)</span></label>
          <div
            className={`mt-1 border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
              dragOver
                ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950/30'
                : 'border-slate-200 dark:border-slate-700 hover:border-indigo-400 hover:bg-slate-50 dark:hover:bg-slate-700/30'
            }`}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer.files[0]) }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={(e) => handleFile(e.target.files[0])}
            />
            {file ? (
              <div className="flex items-center justify-center gap-3">
                <FileArchive className="h-8 w-8 text-indigo-500 dark:text-indigo-400" />
                <div className="text-left">
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{file.name}</p>
                  <p className="text-xs text-slate-400">{(file.size / 1024 / 1024).toFixed(2)} MB</p>
                </div>
              </div>
            ) : (
              <>
                <Upload className="h-8 w-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                <p className="text-sm text-slate-500 dark:text-slate-400">Drop your ZIP file here, or click to browse</p>
                <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">.zip files only, max 50 MB</p>
              </>
            )}
          </div>
          {errors.file && <p className="form-error mt-1">{errors.file}</p>}
        </div>

        <fieldset>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <legend className="form-label mb-0">Testing stages</legend>
            <div className="flex gap-2 text-xs">
              <button type="button" className="text-indigo-600 hover:underline" onClick={() => setForm((p) => ({ ...p, stages: ALL_STAGES }))}>All</button>
              <button type="button" className="text-indigo-600 hover:underline" onClick={() => setForm((p) => ({ ...p, stages: [] }))}>None</button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
            {STAGES.map((s) => {
              const checked = form.stages.includes(s.value)
              const req = requiredBy(s.value)
              return (
                <label key={s.value} className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer text-xs ${checked || req.length ? 'border-indigo-300 bg-indigo-50/60 dark:border-indigo-700 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-700'}`}>
                  <input type="checkbox" className="mt-0.5" checked={checked || req.length > 0} disabled={!checked && req.length > 0} onChange={() => toggleStage(s.value)} />
                  <span>
                    <span className="font-medium text-slate-800 dark:text-slate-100">{s.label}</span>
                    <span className="block text-slate-500 dark:text-slate-400">{s.desc}</span>
                    {!checked && req.length > 0 && <span className="block text-indigo-600 dark:text-indigo-400 mt-0.5">Runs automatically — needed by {req.join(', ')}</span>}
                  </span>
                </label>
              )
            })}
          </div>
          {errors.stages && <p className="form-error mt-1">{errors.stages}</p>}
        </fieldset>

        <div>
          <label className="form-label">Maximum execution time (minutes)</label>
          <input type="number" min={2} max={60} className="form-input w-40" value={form.executionMinutes} onChange={(e) => setForm((p) => ({ ...p, executionMinutes: e.target.value }))} />
          <p className="text-xs text-slate-500 mt-1">The whole pipeline (install, lint, type-check, build, tests, audit) is stopped at this limit. Partial results are kept.</p>
        </div>

        {/* Info box */}
        <div className="rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-800/60 p-3 flex gap-2">
          <Info className="h-4 w-4 text-blue-500 dark:text-blue-400 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-blue-700 dark:text-blue-300">
            The archive is validated (type, size, path traversal, symlinks, ZIP-bomb ratio, file count) and analysed as text.
            With Docker available, install (scripts disabled), ESLint, TypeScript, build, Jest/Vitest/Playwright tests, npm audit and Semgrep
            run in a locked-down container: non-root, read-only, CPU/memory/PID limits, no network for project code. Server apps (Express etc.) are started
            on an internal-only network and browser-tested with Playwright; a built frontend is served and tested the same way.
            Stages that cannot run are recorded as not tested, never as passed.
          </p>
        </div>

        {uploadPct != null && (
          <div className="h-2 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden" role="progressbar" aria-valuenow={uploadPct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${uploadPct}%` }} />
          </div>
        )}

        {/* Submit */}
        <div className="pt-2 flex gap-3">
          <button
            type="submit"
            disabled={loading}
            className="btn-primary flex items-center gap-2 px-6 py-2.5 text-sm"
          >
            {loading ? (
              <><span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full" /> {uploadPct != null && uploadPct < 100 ? `Uploading ${uploadPct}%` : 'Validating…'}</>
            ) : (
              <><Upload className="h-4 w-4" /> Upload & Analyze Project</>
            )}
          </button>
          <button type="button" onClick={() => navigate('/lab')} className="btn-secondary px-5 py-2.5 text-sm">
            Cancel
          </button>
        </div>
      </form>
    </div>
  )
}
