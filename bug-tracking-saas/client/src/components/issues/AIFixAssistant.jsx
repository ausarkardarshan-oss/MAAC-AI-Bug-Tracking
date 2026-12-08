import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Bot, Sparkles, RotateCw, Copy, Check, Loader2, AlertTriangle, Save, Undo2, FileCode2, ChevronDown, ChevronUp, Info,
} from 'lucide-react'
import { format } from 'date-fns'
import toast from 'react-hot-toast'
import { getFixPrompt, generateFixPrompt, updateFixPrompt } from '../../services/labApi'

const STATUS = {
  queued: { label: 'Queued', cls: 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200' },
  generating: { label: 'Generating…', cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300' },
  completed: { label: 'Generated', cls: 'bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-400' },
  failed: { label: 'Failed', cls: 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400' },
  not_configured: { label: 'AI not configured', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300' },
}
const CONF = {
  high: 'bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-400',
  medium: 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  low: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
}

const copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Fallback for non-secure contexts (http on a LAN host) where the async clipboard API is unavailable
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

const fmt = (d) => (d ? format(new Date(d), 'MMM d, yyyy · h:mm a') : '')

function Section({ title, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="border border-slate-200 dark:border-slate-700 rounded-lg">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between px-4 py-2.5 text-left">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</span>
        {open ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
      </button>
      {open && <div className="px-4 pb-4 text-sm text-slate-700 dark:text-slate-300 space-y-2">{children}</div>}
    </div>
  )
}

const List = ({ items }) => (
  <ul className="list-disc pl-5 space-y-1">
    {items.map((x, i) => <li key={i} className="whitespace-pre-wrap">{x}</li>)}
  </ul>
)

/**
 * AI Fix Assistant: shows / generates / edits the developer-ready AI fix prompt for one bug.
 * Generating a prompt never changes the bug's status.
 */
export default function AIFixAssistant({ issueId, issueType }) {
  const queryClient = useQueryClient()
  const key = ['fix-prompt', issueId]
  const [draft, setDraft] = useState('')
  const [dirty, setDirty] = useState(false)
  const [copied, setCopied] = useState(false)

  const isBug = ['bug', 'security'].includes(issueType)

  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: async () => (await getFixPrompt(issueId)).data.data,
    enabled: Boolean(issueId) && isBug,
    // Poll while a generation is in flight
    refetchInterval: (q) => (['queued', 'generating'].includes(q.state.data?.fixPrompt?.status) ? 3000 : false),
  })
  const fp = data?.fixPrompt
  const canEdit = Boolean(data?.canEdit)
  const busy = ['queued', 'generating'].includes(fp?.status)

  // Load the effective prompt into the editor whenever a new version arrives (never clobber unsaved edits)
  useEffect(() => {
    if (!dirty) setDraft(fp?.effectivePrompt || '')
  }, [fp?.effectivePrompt, fp?.version]) // eslint-disable-line react-hooks/exhaustive-deps

  const generate = useMutation({
    mutationFn: async () => (await generateFixPrompt(issueId)).data.data,
    onSuccess: (res) => {
      queryClient.setQueryData(key, (old) => ({ ...(old || {}), fixPrompt: res.fixPrompt }))
      setDirty(false)
      toast.success(res.alreadyRunning ? 'A prompt is already being generated' : 'Fix prompt generation started')
    },
    onError: (e) => toast.error(e.message || 'Could not start generation'),
  })

  const save = useMutation({
    mutationFn: async (text) => (await updateFixPrompt(issueId, text, fp?.version)).data.data,
    onSuccess: (res, text) => {
      queryClient.setQueryData(key, (old) => ({ ...(old || {}), fixPrompt: res.fixPrompt }))
      setDirty(false)
      setDraft(res.fixPrompt.effectivePrompt)
      toast.success(text == null ? 'Reverted to the generated prompt' : 'Prompt edits saved')
    },
    onError: (e) => toast.error(e.message || 'Could not save the prompt'),
  })

  const onCopy = async () => {
    const ok = await copyText(draft)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
      toast.success('Prompt copied. Paste it into Claude Code, Gemini or Cursor.')
    } else toast.error('Copy failed. Select the text and copy it manually.')
  }

  const onRegenerate = () => {
    if ((fp?.isEdited || dirty) && !window.confirm('Regenerating replaces the current prompt and your edits. The previous version is kept in the prompt history. Continue?')) return
    generate.mutate()
  }

  if (!isBug) return null

  return (
    <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
            <Bot className="w-5 h-5 text-indigo-500" /> AI Fix Assistant
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Root cause analysis and a developer-ready prompt for Claude Code, Gemini or Cursor, generated from this bug's evidence.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {fp?.status && <span className={`badge text-xs ${STATUS[fp.status]?.cls || ''}`}>{busy && <Loader2 className="w-3 h-3 animate-spin inline mr-1" />}{STATUS[fp.status]?.label || fp.status}</span>}
          {canEdit && !fp?.prompt && (
            <button onClick={() => generate.mutate()} disabled={busy || generate.isPending || !data?.aiConfigured} className="btn-primary">
              {generate.isPending || busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              Generate Fix Prompt
            </button>
          )}
          {canEdit && fp?.prompt && (
            <button onClick={onRegenerate} disabled={busy || generate.isPending || !data?.aiConfigured} className="btn-secondary">
              {generate.isPending || busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />}
              Regenerate Prompt
            </button>
          )}
        </div>
      </div>

      {isLoading && <div className="flex justify-center py-6"><Loader2 className="w-6 h-6 animate-spin text-indigo-500" /></div>}
      {error && <p className="text-sm text-red-600">{error.message || 'Could not load the fix prompt'}</p>}

      {data && !data.aiConfigured && (
        <div className="flex gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="w-4 h-4 shrink-0" /> Gemini is not configured on the server (GEMINI_API_KEY), so prompts cannot be generated. Ask an administrator to configure it.
        </div>
      )}

      {data && !fp && !isLoading && (
        <p className="text-sm text-slate-500">
          No fix prompt yet.{canEdit ? ' Click "Generate Fix Prompt" to analyse this bug\'s evidence.' : ' A developer, QA lead or manager can generate one.'}
        </p>
      )}

      {busy && (
        <p className="text-sm text-indigo-600 dark:text-indigo-400 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Gemini is analysing the bug evidence. This usually takes 10–60 seconds.
          {fp?.prompt ? ' The previous prompt stays available until the new one is ready.' : ''}
        </p>
      )}

      {['failed', 'not_configured'].includes(fp?.status) && (
        <div className="flex items-start justify-between gap-3 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300">
          <div className="flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <div>
              <p className="font-semibold">Prompt generation failed{fp.errorCode ? ` (${fp.errorCode})` : ''}</p>
              <p className="mt-0.5">{fp.errorMessage}</p>
              {fp.prompt && <p className="mt-0.5">The previous prompt (v{fp.version}) is still shown below.</p>}
            </div>
          </div>
          {canEdit && data?.aiConfigured && (
            <button onClick={() => generate.mutate()} disabled={generate.isPending} className="btn-secondary text-xs py-1 px-2 shrink-0">
              <RotateCw className="w-3.5 h-3.5" /> Retry
            </button>
          )}
        </div>
      )}

      {fp?.stale && !busy && (
        <div className="flex gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-300">
          <Info className="w-4 h-4 shrink-0" /> The bug's details changed after this prompt was generated. Regenerate it so the prompt reflects the current bug.
        </div>
      )}

      {fp?.prompt && (
        <>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
            <span>Generated: <span className="text-slate-700 dark:text-slate-300">{fmt(fp.generatedAt)}</span></span>
            <span>Version: <span className="text-slate-700 dark:text-slate-300">v{fp.version}</span></span>
            {fp.model && <span>Model: <span className="text-slate-700 dark:text-slate-300">{fp.provider}/{fp.model}</span></span>}
            {fp.generatedBy && <span>Requested by: <span className="text-slate-700 dark:text-slate-300">{fp.generatedBy.firstName} {fp.generatedBy.lastName}</span></span>}
            {fp.isEdited && <span>Edited {fp.editedBy ? `by ${fp.editedBy.firstName} ${fp.editedBy.lastName} ` : ''}{fmt(fp.editedAt)}</span>}
          </div>

          <Section title={`AI Root Cause Analysis · confidence ${fp.confidence || 'low'} · unverified`}>
            {fp.rootCauseAnalysis?.summary && <p className="whitespace-pre-wrap">{fp.rootCauseAnalysis.summary}</p>}
            {fp.rootCauseAnalysis?.confirmedFacts?.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-green-700 dark:text-green-400 mb-1">Confirmed facts (from evidence)</p>
                <List items={fp.rootCauseAnalysis.confirmedFacts} />
              </div>
            )}
            {fp.rootCauseAnalysis?.possibleCauses?.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1">Possible causes (hypotheses, confirm in code)</p>
                <ul className="space-y-1.5">
                  {fp.rootCauseAnalysis.possibleCauses.map((p, i) => (
                    <li key={i} className="flex gap-2">
                      <span className={`badge text-[10px] h-fit ${CONF[p.confidence] || CONF.low}`}>{p.confidence}</span>
                      <span>
                        {p.cause}
                        {p.supportingEvidence && <span className="block text-xs text-slate-500">Evidence: {p.supportingEvidence}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {fp.rootCauseAnalysis?.evidenceGaps?.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-slate-500 mb-1">Evidence gaps</p>
                <List items={fp.rootCauseAnalysis.evidenceGaps} />
              </div>
            )}
          </Section>

          <Section title="Suggested Solution · AI-assisted">
            <p className="whitespace-pre-wrap">{fp.suggestedSolution || 'No solution suggested. Confirm the root cause first.'}</p>
            {fp.filesToInspect?.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-slate-500 mb-1">Files referenced in the evidence</p>
                <ul className="space-y-1">
                  {fp.filesToInspect.map((f, i) => (
                    <li key={i} className="flex gap-2 text-xs">
                      <FileCode2 className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                      <span><code className="font-mono">{f.path}</code>{f.reason ? ` · ${f.reason}` : ''}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Section>

          <div className="space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Developer Fix Prompt {fp.isEdited && !dirty && <span className="normal-case font-normal text-indigo-500">(edited)</span>}
                {dirty && <span className="normal-case font-normal text-amber-600">(unsaved changes)</span>}
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                {canEdit && dirty && (
                  <button onClick={() => save.mutate(draft)} disabled={save.isPending} className="btn-secondary text-xs py-1 px-2">
                    {save.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save edits
                  </button>
                )}
                {canEdit && dirty && (
                  <button onClick={() => { setDraft(fp.effectivePrompt); setDirty(false) }} className="btn-secondary text-xs py-1 px-2">
                    <Undo2 className="w-3.5 h-3.5" /> Discard
                  </button>
                )}
                {canEdit && fp.isEdited && !dirty && (
                  <button onClick={() => save.mutate(null)} disabled={save.isPending} className="btn-secondary text-xs py-1 px-2">
                    <Undo2 className="w-3.5 h-3.5" /> Revert to generated
                  </button>
                )}
                <button onClick={onCopy} disabled={!draft} className="btn-primary text-xs py-1 px-3">
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? 'Copied' : 'Copy Prompt'}
                </button>
              </div>
            </div>
            <textarea
              value={draft}
              onChange={(e) => { setDraft(e.target.value); setDirty(true) }}
              readOnly={!canEdit}
              rows={18}
              spellCheck={false}
              aria-label="Developer fix prompt"
              className="form-input font-mono text-xs leading-relaxed"
            />
            <p className="text-xs text-slate-500">
              {draft.length.toLocaleString()} characters. Generating or copying a prompt does not change the bug's status.
              After implementing and testing the fix, move the bug to In Review / Ready for QA for retesting.
            </p>
          </div>
        </>
      )}
    </div>
  )
}
