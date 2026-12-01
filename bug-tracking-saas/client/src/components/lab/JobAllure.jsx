import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { RefreshCw, Download, PieChart, AlertCircle } from 'lucide-react'
import { getAllureMeta, generateAllure, fetchAllureHtml } from '../../services/labApi'
import { Card } from './LabShared'

/**
 * Allure HTML report for a run. The report is a single self-contained HTML file fetched with the user's
 * auth and shown from a blob URL in a sandboxed iframe (scripts allowed, no same-origin access), so the
 * report can never read the app's tokens or call the API.
 */
export default function JobAllure({ jobId, jobActive }) {
  const { data: metaRes, refetch, isLoading } = useQuery({ queryKey: ['lab-allure', jobId], queryFn: () => getAllureMeta(jobId) })
  const meta = metaRes?.data?.data
  const [blobUrl, setBlobUrl] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const load = async () => {
    const res = await fetchAllureHtml(jobId)
    const url = URL.createObjectURL(new Blob([res.data], { type: 'text/html' }))
    setBlobUrl((old) => { if (old) URL.revokeObjectURL(old); return url })
  }

  const generate = async (force = false) => {
    setBusy(true)
    setError(null)
    try {
      await generateAllure(jobId, force)
      await refetch()
      await load()
      toast.success('Allure report ready')
    } catch (e) {
      setError(e.message || 'Report generation failed')
    } finally {
      setBusy(false)
    }
  }

  // First open: show the cached report, or build it if missing/stale
  useEffect(() => {
    if (!meta || jobActive || busy || blobUrl) return
    if (meta.available && !meta.stale) load().catch((e) => setError(e.message))
    else if (!meta.error) generate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, jobActive])

  useEffect(() => () => { if (blobUrl) URL.revokeObjectURL(blobUrl) }, [blobUrl])

  const download = () => {
    if (!blobUrl) return
    const a = document.createElement('a')
    a.href = blobUrl
    a.download = `allure-report-${jobId}.html`
    a.click()
  }

  if (jobActive) {
    return <Card className="p-8 text-center text-sm text-slate-500"><PieChart className="h-8 w-8 mx-auto mb-2 text-slate-300" />The Allure report is generated when the run finishes.</Card>
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="text-sm text-slate-600 dark:text-slate-300">
          <span className="font-semibold text-slate-800 dark:text-slate-100">Allure report</span>
          {meta?.generatedAt && <span className="text-xs text-slate-500 ml-2">generated {new Date(meta.generatedAt).toLocaleString()}</span>}
        </div>
        <div className="flex gap-2">
          <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => generate(true)} disabled={busy}>
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> Regenerate
          </button>
          <button className="btn-primary text-xs flex items-center gap-1" onClick={download} disabled={!blobUrl}>
            <Download className="h-3.5 w-3.5" /> Download HTML
          </button>
        </div>
      </div>

      {(error || (meta?.error && !blobUrl && !busy)) && (
        <div className="rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/60 p-3 flex gap-2 text-sm text-red-800 dark:text-red-200">
          <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
          <div>
            <p>{error || meta.error}</p>
            <button className="text-xs underline mt-1" onClick={() => generate(true)} disabled={busy}>Try again</button>
          </div>
        </div>
      )}

      {(busy || isLoading) && !blobUrl && (
        <Card className="p-10 text-center text-sm text-slate-500">
          <RefreshCw className="h-6 w-6 mx-auto mb-2 animate-spin text-indigo-500" />
          Building the Allure report from this run's results… (usually 5–30 seconds)
        </Card>
      )}

      {blobUrl && (
        <iframe
          title="Allure report"
          src={blobUrl}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white"
          style={{ height: 'calc(100vh - 260px)', minHeight: 560 }}
        />
      )}
    </div>
  )
}
