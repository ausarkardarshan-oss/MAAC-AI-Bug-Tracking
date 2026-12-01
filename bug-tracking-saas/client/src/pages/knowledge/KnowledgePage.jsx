import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { BookOpen, Plus, Search, Eye, Pencil, Trash2, FileText, CheckCircle2 } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import toast from 'react-hot-toast'

const CATEGORIES = ['General', 'Runbooks', 'QA Checklists', 'Architecture', 'Postmortems', 'Troubleshooting']

const emptyArticle = { title: '', category: 'General', content: '', tags: '', status: 'draft' }

export default function KnowledgePage() {
  const { currentOrg } = useAuth()
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState(null) // article being edited
  const [form, setForm] = useState(emptyArticle)

  const { data: articles = [], isLoading } = useQuery({
    queryKey: ['articles', currentOrg?._id, search],
    queryFn: async () => {
      const res = await api.get('/knowledge', { params: { search } })
      return res.data.data.articles
    },
    enabled: !!currentOrg,
  })

  const createMutation = useMutation({
    mutationFn: (data) => api.post('/knowledge', data),
    onSuccess: () => {
      toast.success(form.status === 'published' ? 'Article published' : 'Article saved as draft')
      closeModal()
      qc.invalidateQueries({ queryKey: ['articles', currentOrg?._id] })
    },
    onError: (err) => toast.error(err.response?.data?.error?.message || 'Failed to save article'),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }) => api.put(`/knowledge/${id}`, data),
    onSuccess: () => {
      toast.success('Article updated')
      closeModal()
      qc.invalidateQueries({ queryKey: ['articles', currentOrg?._id] })
    },
    onError: (err) => toast.error(err.response?.data?.error?.message || 'Failed to update article'),
  })

  const deleteMutation = useMutation({
    mutationFn: (id) => api.delete(`/knowledge/${id}`),
    onSuccess: () => {
      toast.success('Article deleted')
      qc.invalidateQueries({ queryKey: ['articles', currentOrg?._id] })
    },
    onError: (err) => toast.error(err.response?.data?.error?.message || 'Failed to delete article'),
  })

  const openCreate = () => { setEditing(null); setForm(emptyArticle); setShowModal(true) }

  const openEdit = (art) => {
    setEditing(art)
    setForm({ title: art.title, category: art.category, content: art.content, tags: (art.tags || []).join(', '), status: art.status || 'draft' })
    setShowModal(true)
  }

  const closeModal = () => { setShowModal(false); setEditing(null); setForm(emptyArticle) }

  const handleSubmit = (e) => {
    e.preventDefault()
    const payload = {
      ...form,
      tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
    }
    if (editing) {
      updateMutation.mutate({ id: editing._id, data: payload })
    } else {
      createMutation.mutate(payload)
    }
  }

  const statusBadge = (status) => {
    if (status === 'published') return <span className="badge bg-green-100 text-green-700 text-xs">Published</span>
    if (status === 'archived') return <span className="badge bg-slate-100 text-slate-500 text-xs">Archived</span>
    return <span className="badge bg-amber-100 text-amber-700 text-xs">Draft</span>
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Knowledge Base &amp; Runbooks</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Standard operating procedures, defect resolution runbooks, and QA checklists
          </p>
        </div>
        <button onClick={openCreate} className="btn-primary">
          <Plus className="w-4 h-4" /> New Article
        </button>
      </div>

      {/* Search bar */}
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search articles…"
          className="form-input pl-9 py-2 text-sm"
        />
      </div>

      {/* Article cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {isLoading ? (
          [...Array(3)].map((_, i) => <div key={i} className="skeleton h-40 rounded-xl" />)
        ) : articles.length === 0 ? (
          <div className="col-span-3 text-center py-16 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
            <BookOpen className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <p className="text-sm text-slate-500">No knowledge base articles yet. Create the first one!</p>
          </div>
        ) : (
          articles.map((art) => (
            <div key={art._id} className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm space-y-3 group">
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <span className="badge bg-slate-100 text-slate-700 text-xs">{art.category}</span>
                  {statusBadge(art.status)}
                </div>
                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button onClick={() => openEdit(art)} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-700">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => { if (window.confirm('Delete this article?')) deleteMutation.mutate(art._id) }}
                    className="p-1 rounded hover:bg-red-50 text-slate-400 hover:text-red-600">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <h3 className="font-bold text-base text-slate-900 dark:text-white line-clamp-1">{art.title}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-3">{art.content}</p>
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-700/60 text-xs text-slate-400">
                <span>By {art.author?.firstName} {art.author?.lastName}</span>
                <span className="flex items-center gap-1"><Eye className="w-3 h-3" /> {art.views || 0} views</span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Create / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-4">
              {editing ? 'Edit Article' : 'Write Article'}
            </h2>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="form-label">Title *</label>
                <input
                  type="text"
                  placeholder="e.g. How to investigate Memory Leaks on Staging"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="form-input"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="form-label">Category</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="form-input text-xs"
                  >
                    {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="form-label">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value })}
                    className="form-input text-xs"
                  >
                    <option value="draft">Draft</option>
                    <option value="published">Published</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="form-label">Tags (comma-separated)</label>
                <input
                  type="text"
                  placeholder="e.g. memory, production, debugging"
                  value={form.tags}
                  onChange={(e) => setForm({ ...form, tags: e.target.value })}
                  className="form-input text-sm"
                />
              </div>
              <div>
                <label className="form-label">Content * (Markdown supported)</label>
                <textarea
                  rows={10}
                  placeholder="Step-by-step diagnostic procedures, log patterns, and resolution guides..."
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                  className="form-input text-xs font-mono"
                  required
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={closeModal} className="btn-secondary">Cancel</button>
                <button
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  className="btn-primary"
                >
                  {editing ? 'Save Changes' : form.status === 'published' ? 'Publish' : 'Save Draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
