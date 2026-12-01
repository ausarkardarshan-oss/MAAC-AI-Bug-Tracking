import { useState } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Save, Trash2 } from 'lucide-react'
import api from '../../services/api'
import toast from 'react-hot-toast'

export default function ProjectSettingsPage() {
  const { id } = useParams()
  const navigate = useNavigate()

  const { data: project, isLoading, refetch } = useQuery({
    queryKey: ['project', id],
    queryFn: async () => {
      const res = await api.get(`/projects/${id}`)
      return res.data.data.project
    },
  })

  const [formData, setFormData] = useState(null)
  const [isSaving, setIsSaving] = useState(false)

  if (isLoading) return <div className="p-8 text-center text-slate-400">Loading settings...</div>

  const current = formData || project

  const handleSave = async (e) => {
    e.preventDefault()
    setIsSaving(true)
    try {
      await api.put(`/projects/${id}`, {
        name: current.name,
        description: current.description,
        visibility: current.visibility,
      })
      toast.success('Project settings updated')
      refetch()
    } catch (err) {
      toast.error(err.message || 'Failed to update settings')
    } finally {
      setIsSaving(false)
    }
  }

  const handleDelete = async () => {
    if (window.confirm(`Are you sure you want to delete project ${project.name}? This will archive all issues.`)) {
      try {
        await api.delete(`/projects/${id}`)
        toast.success('Project deleted')
        navigate('/projects')
      } catch (err) {
        toast.error(err.message || 'Failed to delete project')
      }
    }
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <Link to={`/projects/${id}`} className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="w-4 h-4" /> Back to Project
      </Link>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 space-y-6">
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Project Settings</h1>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="form-label">Project Name</label>
            <input
              type="text"
              value={current.name || ''}
              onChange={(e) => setFormData({ ...current, name: e.target.value })}
              className="form-input"
              required
            />
          </div>

          <div>
            <label className="form-label">Project Key (Read-only)</label>
            <input
              type="text"
              value={project.key || ''}
              disabled
              className="form-input font-mono bg-slate-100 dark:bg-slate-900 text-slate-500 cursor-not-allowed"
            />
            <p className="text-xs text-slate-400 mt-1">Project keys are immutable once referenced externally per FRD specification.</p>
          </div>

          <div>
            <label className="form-label">Description</label>
            <textarea
              rows={4}
              value={current.description || ''}
              onChange={(e) => setFormData({ ...current, description: e.target.value })}
              className="form-input text-sm"
            />
          </div>

          <div>
            <label className="form-label">Visibility</label>
            <select
              value={current.visibility || 'private'}
              onChange={(e) => setFormData({ ...current, visibility: e.target.value })}
              className="form-input"
            >
              <option value="private">Private (Only project members)</option>
              <option value="internal">Internal (All organization members)</option>
              <option value="public">Public</option>
            </select>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-700 flex justify-end">
            <button type="submit" disabled={isSaving} className="btn-primary">
              <Save className="w-4 h-4" /> {isSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>

        <div className="pt-6 border-t border-red-200 dark:border-red-900/40">
          <h3 className="text-sm font-bold text-red-600 mb-2">Danger Zone</h3>
          <p className="text-xs text-slate-500 mb-3">Deleting this project will soft-delete all project issues and sprints.</p>
          <button onClick={handleDelete} className="btn-danger text-xs">
            <Trash2 className="w-3.5 h-3.5" /> Delete Project
          </button>
        </div>
      </div>
    </div>
  )
}

