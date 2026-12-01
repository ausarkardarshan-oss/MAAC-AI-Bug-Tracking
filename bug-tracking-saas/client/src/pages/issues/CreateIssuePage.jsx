import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useQuery } from '@tanstack/react-query'
import { Bug, ArrowLeft, Loader2, AlertCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'

const issueSchema = z.object({
  project: z.string().min(1, 'Please select a project'),
  type: z.enum(['bug', 'task', 'feature', 'improvement', 'security', 'technical_debt']).default('bug'),
  title: z.string().min(3, 'Title must be at least 3 characters').max(500, 'Title cannot exceed 500 characters'),
  description: z.string().optional().default(''),
  stepsToReproduce: z.string().optional().default(''),
  expectedResult: z.string().optional().default(''),
  actualResult: z.string().optional().default(''),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'informational']).default('medium'),
  priority: z.enum(['urgent', 'high', 'medium', 'low', 'none']).default('medium'),
  assignee: z.string().optional().default(''),
  reproducibility: z.enum(['always', 'sometimes', 'rarely', 'unable_to_reproduce', 'not_applicable']).optional().default('always'),
  isConfidential: z.boolean().optional().default(false),
  estimate: z.preprocess((val) => {
    if (val === '' || val === undefined || val === null) return undefined
    const num = Number(val)
    return isNaN(num) ? undefined : num
  }, z.number().optional()),
})

export default function CreateIssuePage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { currentOrg } = useAuth()
  const [selectedFile, setSelectedFile] = useState(null)
  const [duplicateCandidates, setDuplicateCandidates] = useState([])

  // Fetch projects
  const { data: projectsData, isLoading: isProjectsLoading } = useQuery({
    queryKey: ['projects', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/projects', { params: { limit: 100 } })
      return res.data.data.projects
    },
    enabled: !!currentOrg,
  })

  // Fetch organization members for assignment
  const { data: membersData } = useQuery({
    queryKey: ['org-members', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get(`/organizations/${currentOrg._id}/members`, { params: { limit: 100 } })
      return res.data.data.members
    },
    enabled: !!currentOrg,
  })

  const projects = projectsData || []
  const members = membersData || []

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(issueSchema),
    defaultValues: {
      project: searchParams.get('project') || '',
      type: 'bug',
      title: '',
      description: '',
      stepsToReproduce: '',
      expectedResult: '',
      actualResult: '',
      severity: 'medium',
      priority: 'medium',
      assignee: '',
      reproducibility: 'always',
      isConfidential: false,
      estimate: '',
    },
  })

  const currentTitle = watch('title')
  const currentProject = watch('project')

  // Auto-set project if projects are loaded and no project is selected yet
  useEffect(() => {
    if (projects.length > 0 && !currentProject) {
      const paramProj = searchParams.get('project')
      const targetProj = paramProj && projects.some((p) => p._id === paramProj)
        ? paramProj
        : projects[0]._id
      setValue('project', targetProj)
    }
  }, [projects, currentProject, setValue, searchParams])

  // Check duplicates when typing title
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (currentTitle && currentTitle.length >= 4) {
        try {
          const res = await api.post('/ai/duplicates', { title: currentTitle })
          setDuplicateCandidates(res.data.data.candidates || [])
        } catch {
          // Ignore duplicate check errors
        }
      } else {
        setDuplicateCandidates([])
      }
    }, 600)
    return () => clearTimeout(timer)
  }, [currentTitle])

  const onError = (formErrors) => {
    console.error('Validation errors:', formErrors)
    const errList = Object.values(formErrors)
    if (errList.length > 0) {
      toast.error(errList[0]?.message || 'Please check required fields')
    }
  }

  const onSubmit = async (data) => {
    try {
      const payload = { ...data }
      if (!payload.assignee || payload.assignee.trim() === '') {
        delete payload.assignee
      }
      if (payload.estimate === undefined || payload.estimate === null || isNaN(payload.estimate)) {
        delete payload.estimate
      }

      const res = await api.post('/issues', payload)
      const createdIssue = res.data.data.issue

      // Upload attachment if present
      if (selectedFile) {
        try {
          const formData = new FormData()
          formData.append('file', selectedFile)
          await api.post(`/issues/${createdIssue._id}/attachments`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
          })
        } catch (uploadErr) {
          console.error('Failed to upload attachment:', uploadErr)
          toast.error('Issue created, but attachment upload failed')
        }
      }

      toast.success(`Issue ${createdIssue.identifier} created successfully!`)
      navigate(`/issues/${createdIssue._id}`)
    } catch (err) {
      console.error('Create issue error:', err)
      const errorMsg = err.response?.data?.message || err.message || 'Failed to create issue'
      toast.error(errorMsg)
    }
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      {/* Back button */}
      <div>
        <Link
          to="/issues"
          className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Issues
        </Link>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm">
        <div className="flex items-center gap-3 pb-6 border-b border-slate-200 dark:border-slate-700 mb-6">
          <div className="w-10 h-10 rounded-lg bg-primary-100 dark:bg-primary-900/40 text-primary-600 flex items-center justify-center">
            <Bug className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">Create New Issue</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">File a bug report, task, or feature improvement</p>
          </div>
        </div>

        <form onSubmit={handleSubmit(onSubmit, onError)} className="space-y-6">
          {/* Project & Type */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="form-label">Project *</label>
              <select {...register('project')} className="form-input">
                <option value="">{isProjectsLoading ? 'Loading projects...' : 'Select project...'}</option>
                {projects.map((p) => (
                  <option key={p._id} value={p._id}>
                    [{p.key}] {p.name}
                  </option>
                ))}
              </select>
              {errors.project && <p className="form-error">{errors.project.message}</p>}
            </div>

            <div>
              <label className="form-label">Issue Type *</label>
              <select {...register('type')} className="form-input">
                <option value="bug">Bug</option>
                <option value="task">Task</option>
                <option value="feature">Feature</option>
                <option value="improvement">Improvement</option>
                <option value="security">Security</option>
                <option value="technical_debt">Technical Debt</option>
              </select>
              {errors.type && <p className="form-error">{errors.type.message}</p>}
            </div>
          </div>

          {/* Title */}
          <div>
            <label className="form-label">Title *</label>
            <input
              {...register('title')}
              type="text"
              placeholder="e.g. Authentication token expires prematurely on mobile safari"
              className="form-input text-base"
            />
            {errors.title && <p className="form-error">{errors.title.message}</p>}

            {/* Duplicate Bug Candidate Warning */}
            {duplicateCandidates.length > 0 && (
              <div className="mt-2.5 p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-400 mb-1.5">
                  <AlertCircle className="w-4 h-4" /> Similar issues already exist:
                </div>
                <div className="space-y-1">
                  {duplicateCandidates.map((c) => (
                    <a
                      key={c._id}
                      href={`/issues/${c._id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="block text-xs text-amber-700 dark:text-amber-300 hover:underline"
                    >
                      <span className="font-mono font-medium">{c.identifier}</span>: {c.title} ({c.status})
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Description */}
          <div>
            <label className="form-label">Description</label>
            <textarea
              {...register('description')}
              rows={4}
              placeholder="Provide context, details, and environment notes..."
              className="form-input font-sans"
            />
            {errors.description && <p className="form-error">{errors.description.message}</p>}
          </div>

          {/* Steps, Expected, Actual (QA Requirements) */}
          <div className="space-y-4 p-4 bg-slate-50 dark:bg-slate-900/50 rounded-lg border border-slate-200 dark:border-slate-700">
            <h3 className="text-xs font-semibold uppercase text-slate-500 tracking-wider">Defect Reproduction Details</h3>

            <div>
              <label className="form-label">Steps to Reproduce</label>
              <textarea
                {...register('stepsToReproduce')}
                rows={3}
                placeholder="1. Navigate to /login&#10;2. Click Sign In with empty fields&#10;3. Observe crash"
                className="form-input font-mono text-xs"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="form-label">Expected Result</label>
                <textarea
                  {...register('expectedResult')}
                  rows={2}
                  placeholder="Inline validation error message displays"
                  className="form-input text-xs"
                />
              </div>
              <div>
                <label className="form-label">Actual Result</label>
                <textarea
                  {...register('actualResult')}
                  rows={2}
                  placeholder="White screen of death (Uncaught TypeError)"
                  className="form-input text-xs"
                />
              </div>
            </div>
          </div>

          {/* Severity, Priority, Assignee */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="form-label">Severity * (Impact)</label>
              <select {...register('severity')} className="form-input">
                <option value="critical">Critical (System down / Data loss)</option>
                <option value="high">High (Major feature broken)</option>
                <option value="medium">Medium (Moderate impact)</option>
                <option value="low">Low (Minor flaw)</option>
                <option value="informational">Informational</option>
              </select>
              {errors.severity && <p className="form-error">{errors.severity.message}</p>}
            </div>

            <div>
              <label className="form-label">Priority * (Scheduling)</label>
              <select {...register('priority')} className="form-input">
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
                <option value="none">None</option>
              </select>
              {errors.priority && <p className="form-error">{errors.priority.message}</p>}
            </div>

            <div>
              <label className="form-label">Assignee</label>
              <select {...register('assignee')} className="form-input">
                <option value="">Unassigned</option>
                {members.map((m) => (
                  <option key={m.user?._id} value={m.user?._id}>
                    {m.user?.firstName} {m.user?.lastName} ({m.role})
                  </option>
                ))}
              </select>
              {errors.assignee && <p className="form-error">{errors.assignee.message}</p>}
            </div>
          </div>

          {/* Reproducibility & Estimate */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="form-label">Reproducibility</label>
              <select {...register('reproducibility')} className="form-input">
                <option value="always">Always (100% reproducible)</option>
                <option value="sometimes">Sometimes (Intermittent)</option>
                <option value="rarely">Rarely (&lt; 20%)</option>
                <option value="unable_to_reproduce">Unable to Reproduce</option>
                <option value="not_applicable">Not Applicable</option>
              </select>
              {errors.reproducibility && <p className="form-error">{errors.reproducibility.message}</p>}
            </div>

            <div>
              <label className="form-label">Estimate (Story Points)</label>
              <input
                type="number"
                min="0"
                step="1"
                placeholder="e.g. 3"
                {...register('estimate')}
                className="form-input"
              />
              {errors.estimate && <p className="form-error">{errors.estimate.message}</p>}
            </div>
          </div>

          {/* File Upload */}
          <div>
            <label className="form-label">Attachment (Logs, Screenshot, Video)</label>
            <input
              type="file"
              onChange={(e) => setSelectedFile(e.target.files[0])}
              className="block w-full text-sm text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-primary-50 file:text-primary-700 hover:file:bg-primary-100 dark:file:bg-slate-700 dark:file:text-slate-200"
            />
          </div>

          {/* Options */}
          <div className="flex items-center gap-6 pt-2">
            <label className="flex items-center gap-2 cursor-pointer text-sm text-slate-700 dark:text-slate-300">
              <input type="checkbox" {...register('isConfidential')} className="rounded text-primary-600 focus:ring-primary-500" />
              Mark as Confidential (Restricted visibility)
            </label>
          </div>

          {/* Submit buttons */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => navigate('/issues')}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="btn-primary"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Creating...
                </>
              ) : (
                <>
                  <Bug className="w-4 h-4" /> Create Issue
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
