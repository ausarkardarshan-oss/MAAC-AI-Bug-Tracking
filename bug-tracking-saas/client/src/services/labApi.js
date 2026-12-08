import api from './api'

// ── Capabilities & overview ──────────────────────────────────────────────────
export const getCapabilities = (refresh = false) => api.get('/lab/capabilities', { params: refresh === true ? { refresh: 1 } : {} })
export const checkTools = () => api.post('/lab/tools/check')
export const getLabStats = (params) => api.get('/lab/stats', { params })

// ── Jobs ─────────────────────────────────────────────────────────────────────
export const startUrlTest = (data) => api.post('/lab/jobs/url', data)

export const uploadZipTest = (formData, onUploadProgress) =>
  api.post('/lab/jobs/zip', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 300000, // large uploads on slow links
    onUploadProgress,
  })

export const listJobs = (params) => api.get('/lab/jobs', { params })
export const getJob = (jobId) => api.get(`/lab/jobs/${jobId}`)
export const getChecks = (jobId, params) => api.get(`/lab/jobs/${jobId}/checks`, { params })
export const getCoverage = (jobId) => api.get(`/lab/jobs/${jobId}/coverage`)
export const getPage = (jobId, pageId) => api.get(`/lab/jobs/${jobId}/pages/${pageId}`)
export const getLogs = (jobId) => api.get(`/lab/jobs/${jobId}/logs`)
export const rerunJob = (jobId, onlyFailed = false) => api.post(`/lab/jobs/${jobId}/rerun`, { onlyFailed })
export const cancelJob = (jobId) => api.post(`/lab/jobs/${jobId}/cancel`)

// ── Test cases ───────────────────────────────────────────────────────────────
export const getJobTestCases = (jobId) => api.get(`/lab/jobs/${jobId}/test-cases`)
export const updateTestCase = (id, data) => api.patch(`/lab/test-cases/${id}`, data)
export const executeTestCases = (caseIds) => api.post('/lab/test-cases/execute', { caseIds, authorizationConfirmed: true })

// ── Bugs ─────────────────────────────────────────────────────────────────────
export const getPotentialBugs = (jobId) => api.get(`/lab/jobs/${jobId}/potential-bugs`)
export const createBugReports = (jobId, data) => api.post(`/lab/jobs/${jobId}/bugs`, data)

// ── Assignment ───────────────────────────────────────────────────────────────
export const getAssignees = () => api.get('/lab/assignees')
export const getAssigneeRecommendations = (issueId) => api.get(`/lab/bugs/${issueId}/recommendations`)
export const assignBug = (issueId, assignee, confirmOverwrite = false) => api.post(`/lab/bugs/${issueId}/assign`, { assignee, confirmOverwrite })
export const bulkAssignBugs = (issueIds, assignee, confirmOverwrite = false) => api.post('/lab/bugs/assign', { issueIds, assignee, confirmOverwrite })

// ── Reports ──────────────────────────────────────────────────────────────────
/** Downloads the real .xlsx produced by the server and saves it. Returns the bug count. */
export const downloadBugsExcel = async (filters = {}) => {
  const res = await api.post('/lab/reports/bugs.xlsx', filters, { responseType: 'blob', timeout: 120000 })
  const dispo = res.headers['content-disposition'] || ''
  const name = (dispo.match(/filename="?([^";]+)"?/) || [])[1] || 'maac-bug-report.xlsx'
  const url = URL.createObjectURL(res.data)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return { count: Number(res.headers['x-bug-count'] || 0), fileName: name }
}
export const emailReport = (jobId, data) => api.post(`/lab/jobs/${jobId}/email-report`, data, { timeout: 120000, validateStatus: (s) => s < 500 || s === 502 })
export const getEmailHistory = (params) => api.get('/lab/email-history', { params })

// ── Health & Innovation Hub ──────────────────────────────────────────────────
export const getProjectHealth = (project) => api.get('/lab/health', { params: { project } })
export const listSuggestions = (params) => api.get('/lab/innovation', { params })
export const generateSuggestions = (project, job) => api.post('/lab/innovation/generate', { project, job }, { timeout: 180000 })
export const reviewSuggestion = (id, data) => api.patch(`/lab/innovation/${id}`, data)
export const convertSuggestion = (id, data) => api.post(`/lab/innovation/${id}/convert`, data)

// ── Evidence ─────────────────────────────────────────────────────────────────
export const fetchArtifactBlob = (id) => api.get(`/lab/artifacts/${id}`, { responseType: 'blob', timeout: 60000 })
export const approveBaseline = (artifactId) => api.post(`/lab/artifacts/${artifactId}/approve-baseline`)
export const uploadCollection = (file) => {
  const fd = new FormData()
  fd.append('collection', file)
  return api.post('/lab/collections', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
}
export const uploadEnvironment = (file) => {
  const fd = new FormData()
  fd.append('environment', file)
  return api.post('/lab/environments', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
}

// ── Shared lookups ───────────────────────────────────────────────────────────
export const listProjects = () => api.get('/projects', { params: { limit: 100 } })
export const listTestPlans = (project) => api.get('/testing/plans', { params: { limit: 100, ...(project ? { project } : {}) } })

// ── Allure report ────────────────────────────────────────────────────────────
export const getAllureMeta = (jobId) => api.get(`/lab/jobs/${jobId}/allure`, { params: { meta: 1 } })
export const generateAllure = (jobId, force = false) => api.post(`/lab/jobs/${jobId}/allure`, {}, { params: force ? { force: 1 } : {}, timeout: 240000 })
export const fetchAllureHtml = (jobId) => api.get(`/lab/jobs/${jobId}/allure`, { responseType: 'blob', timeout: 120000 })

// ── AI Fix Assistant (per bug) ───────────────────────────────────────────────
export const getFixPrompt = (issueId) => api.get(`/issues/${issueId}/fix-prompt`)
export const generateFixPrompt = (issueId) => api.post(`/issues/${issueId}/fix-prompt`)
/** editedPrompt: string to save the developer's edit, null to revert to the generated prompt. */
export const updateFixPrompt = (issueId, editedPrompt, version) => api.patch(`/issues/${issueId}/fix-prompt`, { editedPrompt, ...(version != null ? { version } : {}) })
