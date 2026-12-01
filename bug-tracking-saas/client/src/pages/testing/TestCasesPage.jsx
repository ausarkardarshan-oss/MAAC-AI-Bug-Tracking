import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CheckSquare, Plus, Search } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import Badge from '../../components/common/Badge'

export default function TestCasesPage() {
  const { currentOrg } = useAuth()
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [newCase, setNewCase] = useState({ project: '', title: '', priority: 'medium', type: 'functional', preconditions: '' })

  const { data: projects } = useQuery({
    queryKey: ['projects', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/projects')
      return res.data.data.projects
    },
    enabled: !!currentOrg,
  })

  const { data: casesData, isLoading, refetch } = useQuery({
    queryKey: ['test-cases', currentOrg?._id],
    queryFn: async () => {
      const res = await api.get('/testing/cases')
      return res.data.data.testCases
    },
    enabled: !!currentOrg,
  })

  const cases = casesData || []

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      await api.post('/testing/cases', newCase)
      setShowCreateModal(false)
      setNewCase({ project: '', title: '', priority: 'medium', type: 'functional', preconditions: '' })
      refetch()
    } catch (err) {
      alert(err.message || 'Failed to create test case')
    }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Test Cases Library</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Author and maintain versioned manual and automated test suites
          </p>
        </div>
        <button onClick={() => setShowCreateModal(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> New Test Case
        </button>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
        <table className="w-full text-left text-sm text-slate-600 dark:text-slate-300">
          <thead className="bg-slate-50 dark:bg-slate-900/60 text-xs uppercase font-semibold text-slate-500 border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="px-5 py-3.5">Title</th>
              <th className="px-5 py-3.5">Priority</th>
              <th className="px-5 py-3.5">Type</th>
              <th className="px-5 py-3.5">Automation</th>
              <th className="px-5 py-3.5">Version</th>
              <th className="px-5 py-3.5">Owner</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
            {isLoading ? (
              <tr><td colSpan={6} className="py-8 text-center text-slate-400">Loading cases...</td></tr>
            ) : cases.length === 0 ? (
              <tr><td colSpan={6} className="py-8 text-center text-slate-400">No test cases created yet.</td></tr>
            ) : (
              cases.map((tc) => (
                <tr key={tc._id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition-colors">
                  <td className="px-5 py-4 font-medium text-slate-900 dark:text-slate-100">{tc.title}</td>
                  <td className="px-5 py-4"><Badge type="priority" value={tc.priority} /></td>
                  <td className="px-5 py-4 capitalize text-xs">{tc.type}</td>
                  <td className="px-5 py-4 text-xs font-mono">{tc.automationStatus}</td>
                  <td className="px-5 py-4 text-xs font-mono">v{tc.currentVersion}</td>
                  <td className="px-5 py-4 text-xs">{tc.owner?.firstName} {tc.owner?.lastName}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 max-w-md w-full">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Create Test Case</h2>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="form-label">Project *</label>
                <select
                  value={newCase.project}
                  onChange={(e) => setNewCase({ ...newCase, project: e.target.value })}
                  className="form-input"
                  required
                >
                  <option value="">Select project...</option>
                  {(projects || []).map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="form-label">Title *</label>
                <input
                  type="text"
                  placeholder="e.g. Verify user can reset password via email link"
                  value={newCase.title}
                  onChange={(e) => setNewCase({ ...newCase, title: e.target.value })}
                  className="form-input"
                  required
                />
              </div>
              <div>
                <label className="form-label">Preconditions</label>
                <textarea
                  rows={2}
                  placeholder="e.g. User account must exist in database"
                  value={newCase.preconditions}
                  onChange={(e) => setNewCase({ ...newCase, preconditions: e.target.value })}
                  className="form-input text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="form-label">Priority</label>
                  <select
                    value={newCase.priority}
                    onChange={(e) => setNewCase({ ...newCase, priority: e.target.value })}
                    className="form-input text-xs"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div>
                  <label className="form-label">Type</label>
                  <select
                    value={newCase.type}
                    onChange={(e) => setNewCase({ ...newCase, type: e.target.value })}
                    className="form-input text-xs"
                  >
                    <option value="functional">Functional</option>
                    <option value="regression">Regression</option>
                    <option value="smoke">Smoke</option>
                    <option value="security">Security</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setShowCreateModal(false)} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">Create Case</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

