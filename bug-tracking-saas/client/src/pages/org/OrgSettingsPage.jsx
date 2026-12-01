import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import api from '../../services/api'
import toast from 'react-hot-toast'
import { Building2, Save, Shield } from 'lucide-react'

export default function OrgSettingsPage() {
  const { currentOrg, isOrgAdmin, refreshOrganizations } = useAuth()
  const [name, setName] = useState(currentOrg?.name || '')
  const [description, setDescription] = useState(currentOrg?.description || '')
  const [website, setWebsite] = useState(currentOrg?.website || '')
  const [isSaving, setIsSaving] = useState(false)

  const handleSave = async (e) => {
    e.preventDefault()
    setIsSaving(true)
    try {
      await api.put(`/organizations/${currentOrg._id}`, { name, description, website })
      toast.success('Organization updated')
      refreshOrganizations()
    } catch (err) {
      toast.error(err.message || 'Update failed')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Organization Settings</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Configure tenant identity, default visibility, and workspace policies
        </p>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 space-y-6">
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="form-label">Organization Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="form-input"
              required
              disabled={!isOrgAdmin}
            />
          </div>

          <div>
            <label className="form-label">Tenant Slug (Immutable)</label>
            <input
              type="text"
              value={currentOrg?.slug || ''}
              disabled
              className="form-input font-mono bg-slate-100 dark:bg-slate-900 text-slate-400 cursor-not-allowed"
            />
          </div>

          <div>
            <label className="form-label">Website</label>
            <input
              type="url"
              placeholder="https://company.com"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              className="form-input"
              disabled={!isOrgAdmin}
            />
          </div>

          <div>
            <label className="form-label">Description</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="form-input text-sm"
              disabled={!isOrgAdmin}
            />
          </div>

          {isOrgAdmin && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-700 flex justify-end">
              <button type="submit" disabled={isSaving} className="btn-primary">
                <Save className="w-4 h-4" /> {isSaving ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  )
}

