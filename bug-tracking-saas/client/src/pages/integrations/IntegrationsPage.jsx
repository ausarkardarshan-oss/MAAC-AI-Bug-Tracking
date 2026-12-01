import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { Github, Mail, MessageSquare, Webhook, CheckCircle2, AlertTriangle, Trash2, Plus, Send, Loader2, Lock } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'

const STATUS_STYLE = {
  connected: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
  active: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
  ready: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
  server_default: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
  available: 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
  error: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
  not_configured: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
}
const EVENT_LABELS = {
  issue_created: 'Every new issue',
  issue_critical: 'New critical / high-severity issues',
  lab_job_finished: 'Testing Lab run finished',
  lab_bugs_created: 'Bugs created from a Testing Lab run',
}

const Card = ({ icon: Icon, iconClass, title, status, description, children }) => (
  <section className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm flex flex-col gap-4">
    <div>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h2 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2"><Icon className={`w-5 h-5 ${iconClass}`} />{title}</h2>
        <span className={`badge ${STATUS_STYLE[status] || STATUS_STYLE.available}`}>{String(status || '').replace(/_/g, ' ')}</span>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">{description}</p>
    </div>
    {children}
  </section>
)

function GitHubCard({ item, isAdmin, refresh }) {
  const conn = item.connection
  const [busy, setBusy] = useState(false)
  const [showRepos, setShowRepos] = useState(false)
  const [filter, setFilter] = useState('')
  const { data: repoRes, isLoading: reposLoading, refetch: refetchRepos } = useQuery({
    queryKey: ['github-repos'], queryFn: () => api.get('/integrations/github/repos'), enabled: showRepos && !!conn,
  })
  const repos = (repoRes?.data?.data?.repos ?? []).filter((r) => r.fullName.toLowerCase().includes(filter.toLowerCase()))

  const connect = async () => {
    setBusy(true)
    try {
      const res = await api.get('/integrations/github/connect')
      window.location.assign(res.data.data.url)
    } catch (e) { toast.error(e.message); setBusy(false) }
  }
  const disconnect = async () => {
    if (!window.confirm('Disconnect GitHub? Webhooks created by this app are removed from your repositories and the GitHub authorization is revoked.')) return
    setBusy(true)
    try { await api.delete('/integrations/github'); toast.success('GitHub disconnected'); refresh() } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  const link = async (fullName) => {
    try {
      const res = await api.post('/integrations/github/repos', { fullName })
      const r = res.data.data.repo
      if (r.webhookActive) toast.success(`${fullName} linked — webhook active`)
      else toast(`${fullName} linked, but: ${r.hookError}`, { icon: '⚠️', duration: 9000 })
      refresh(); refetchRepos()
    } catch (e) { toast.error(e.message) }
  }
  const unlink = async (fullName) => {
    try { await api.delete(`/integrations/github/repos/${fullName}`); toast.success(`${fullName} unlinked`); refresh(); refetchRepos() } catch (e) { toast.error(e.message) }
  }

  return (
    <Card icon={Github} iconClass="text-slate-900 dark:text-white" title="GitHub" status={item.status} description={item.description}>
      {!item.hasCredentials && (
        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3 text-xs text-amber-800 dark:text-amber-200 space-y-1">
          <p><strong>Server setup needed:</strong> create a GitHub OAuth App (GitHub → Settings → Developer settings → OAuth Apps) and set <code>GITHUB_CLIENT_ID</code> and <code>GITHUB_CLIENT_SECRET</code> in <code>server/.env</code>, then restart the API.</p>
          <p>Authorization callback URL: <code className="break-all">{item.callbackUrl}</code></p>
        </div>
      )}

      {conn ? (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            {conn.account?.avatarUrl && <img src={conn.account.avatarUrl} alt="" className="h-8 w-8 rounded-full" />}
            <div className="text-sm">
              <a href={conn.account?.htmlUrl} target="_blank" rel="noreferrer noopener" className="font-medium text-slate-800 dark:text-slate-100 hover:underline">@{conn.account?.login}</a>
              <div className="text-xs text-slate-500">Connected {new Date(conn.connectedAt).toLocaleDateString()}</div>
            </div>
          </div>
          {!item.webhookPubliclyReachable && (
            <p className="text-xs text-amber-700 dark:text-amber-300 flex gap-1.5"><AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" />
              GitHub cannot deliver webhooks to <code className="break-all">{item.webhookUrl}</code>. Set <code>API_PUBLIC_URL</code> to a public HTTPS address to receive commits and pull requests.</p>
          )}
          <div>
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Linked repositories ({conn.repos.length})</h3>
            {conn.repos.length === 0 && <p className="text-xs text-slate-500">None yet. Link a repository to receive its commits and pull requests.</p>}
            <ul className="divide-y divide-slate-100 dark:divide-slate-700 text-xs">
              {conn.repos.map((r) => (
                <li key={r.fullName} className="py-1.5 flex items-center gap-2">
                  {r.private && <Lock className="h-3 w-3 text-slate-400" />}
                  <a href={r.htmlUrl} target="_blank" rel="noreferrer noopener" className="text-slate-800 dark:text-slate-100 hover:underline truncate">{r.fullName}</a>
                  {r.webhookActive
                    ? <span className="text-green-600 dark:text-green-400 flex items-center gap-0.5"><CheckCircle2 className="h-3 w-3" /> webhook{r.lastDeliveryAt ? ` · last event ${new Date(r.lastDeliveryAt).toLocaleString()}` : ''}</span>
                    : <span className="text-amber-600 dark:text-amber-400 truncate" title={r.hookError}>no webhook</span>}
                  {isAdmin && <button onClick={() => unlink(r.fullName)} className="ml-auto text-slate-400 hover:text-red-600" aria-label={`Unlink ${r.fullName}`}><Trash2 className="h-3.5 w-3.5" /></button>}
                </li>
              ))}
            </ul>
          </div>
          {isAdmin && showRepos && (
            <div className="border border-slate-200 dark:border-slate-700 rounded-lg p-2">
              <input className="form-input text-xs py-1.5 mb-2" placeholder="Filter repositories…" value={filter} onChange={(e) => setFilter(e.target.value)} />
              {reposLoading ? <div className="text-xs text-slate-500 p-2 flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> Loading your repositories…</div> : (
                <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700 text-xs">
                  {repos.map((r) => (
                    <li key={r.fullName} className="py-1.5 flex items-center gap-2">
                      {r.private && <Lock className="h-3 w-3 text-slate-400" />}
                      <span className="truncate text-slate-700 dark:text-slate-200">{r.fullName}</span>
                      {!r.admin && <span className="text-slate-400">(no admin — webhook not possible)</span>}
                      {r.linked ? <span className="ml-auto text-green-600">linked</span>
                        : <button onClick={() => link(r.fullName)} className="ml-auto text-indigo-600 hover:underline">Link</button>}
                    </li>
                  ))}
                  {!repos.length && <li className="py-2 text-slate-500">No repositories found.</li>}
                </ul>
              )}
            </div>
          )}
        </div>
      ) : (
        item.hasCredentials && <p className="text-xs text-slate-500">Not connected. You will be sent to GitHub to authorize access (scopes: repo, admin:repo_hook, read:user).</p>
      )}

      <div className="pt-3 border-t border-slate-100 dark:border-slate-700/60 flex gap-2 flex-wrap">
        {!isAdmin && <span className="text-xs text-slate-400">Only organization owners and admins can change integrations.</span>}
        {isAdmin && !conn && (
          <button onClick={connect} disabled={!item.hasCredentials || busy} className="btn-primary text-xs flex items-center gap-1.5 disabled:opacity-40">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Github className="h-3.5 w-3.5" />} Connect GitHub
          </button>
        )}
        {isAdmin && conn && (
          <>
            <button onClick={() => setShowRepos((v) => !v)} className="btn-secondary text-xs flex items-center gap-1"><Plus className="h-3.5 w-3.5" /> {showRepos ? 'Hide repositories' : 'Link repository'}</button>
            <button onClick={disconnect} disabled={busy} className="btn-secondary text-xs text-red-600">Disconnect</button>
          </>
        )}
      </div>
    </Card>
  )
}

function SlackCard({ item, isAdmin, refresh }) {
  const conn = item.connection
  const [form, setForm] = useState({ mode: conn?.mode || 'webhook', webhookUrl: '', botToken: '', channel: conn?.channel || '', events: conn?.events || ['issue_critical', 'lab_job_finished', 'lab_bugs_created'] })
  const [editing, setEditing] = useState(!conn)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setEditing(!conn); if (conn) setForm((f) => ({ ...f, mode: conn.mode, channel: conn.channel || '', events: conn.events })) }, [conn?.mode, conn?.channel, conn?.connectedAt]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const body = { mode: form.mode, events: form.events }
      if (form.mode === 'webhook' && form.webhookUrl) body.webhookUrl = form.webhookUrl.trim()
      if (form.mode === 'bot') { body.channel = form.channel.trim(); if (form.botToken) body.botToken = form.botToken.trim() }
      const res = await api.put('/integrations/slack', body)
      toast.success(res.data.data.testSent ? 'Slack connected — a test message was posted' : 'Slack settings saved')
      setForm((f) => ({ ...f, webhookUrl: '', botToken: '' }))
      refresh()
    } catch (err) { toast.error(err.message) } finally { setBusy(false) }
  }
  const test = async () => {
    setBusy(true)
    try { await api.post('/integrations/slack/test'); toast.success('Test message sent to Slack'); refresh() } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  const disconnect = async () => {
    if (!window.confirm('Disconnect Slack for this organization?')) return
    try { await api.delete('/integrations/slack'); toast.success('Slack disconnected'); refresh() } catch (e) { toast.error(e.message) }
  }
  const toggleEvent = (ev) => setForm((f) => ({ ...f, events: f.events.includes(ev) ? f.events.filter((x) => x !== ev) : [...f.events, ev] }))

  return (
    <Card icon={MessageSquare} iconClass="text-green-500" title="Slack" status={item.status} description={item.description}>
      {conn && (
        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
          <p>Posting via <strong>{conn.mode === 'webhook' ? 'Incoming Webhook' : `bot to ${conn.channel}`}</strong> for: {conn.events.map((e) => EVENT_LABELS[e]).join(', ')}.</p>
          {conn.lastDelivery?.at && (
            <p className={conn.lastDelivery.ok ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>
              Last delivery {new Date(conn.lastDelivery.at).toLocaleString()}: {conn.lastDelivery.ok ? 'delivered' : conn.lastDelivery.error}
            </p>
          )}
        </div>
      )}
      {!conn && item.serverDefault && <p className="text-xs text-blue-700 dark:text-blue-300">A server-wide Slack destination is set in <code>.env</code> and is used until this organization connects its own.</p>}

      {isAdmin && editing && (
        <form onSubmit={save} className="space-y-3 text-xs">
          <div className="flex gap-2" role="radiogroup" aria-label="Connection type">
            {[['webhook', 'Incoming Webhook (simplest)'], ['bot', 'Bot token + channel']].map(([v, l]) => (
              <label key={v} className={`flex-1 border rounded-lg px-2.5 py-2 cursor-pointer ${form.mode === v ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-700'}`}>
                <input type="radio" name="slack-mode" className="mr-1.5" checked={form.mode === v} onChange={() => setForm((f) => ({ ...f, mode: v }))} />{l}
              </label>
            ))}
          </div>
          {form.mode === 'webhook' ? (
            <div>
              <label className="form-label text-xs">Webhook URL {conn?.mode === 'webhook' && <span className="font-normal text-slate-400">(leave blank to keep the saved one)</span>}</label>
              <input className="form-input text-xs" type="password" autoComplete="off" placeholder="https://hooks.slack.com/services/T…/B…/…" value={form.webhookUrl} onChange={(e) => setForm((f) => ({ ...f, webhookUrl: e.target.value }))} />
              <p className="text-slate-500 mt-1">Slack → <em>Apps → Incoming Webhooks</em> → Add to a channel → copy the URL.</p>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-2">
              <div>
                <label className="form-label text-xs">Bot token {conn?.mode === 'bot' && <span className="font-normal text-slate-400">(blank = keep)</span>}</label>
                <input className="form-input text-xs" type="password" autoComplete="off" placeholder="xoxb-…" value={form.botToken} onChange={(e) => setForm((f) => ({ ...f, botToken: e.target.value }))} />
              </div>
              <div>
                <label className="form-label text-xs">Channel ID</label>
                <input className="form-input text-xs" placeholder="C0123456789" value={form.channel} onChange={(e) => setForm((f) => ({ ...f, channel: e.target.value }))} />
              </div>
              <p className="sm:col-span-2 text-slate-500">The Slack app needs the <code>chat:write</code> scope and must be invited to the channel (<code>/invite @your-app</code>).</p>
            </div>
          )}
          <fieldset>
            <legend className="form-label text-xs">Send a message for</legend>
            <div className="grid sm:grid-cols-2 gap-1">
              {item.events.map((ev) => (
                <label key={ev} className="flex items-center gap-1.5"><input type="checkbox" checked={form.events.includes(ev)} onChange={() => toggleEvent(ev)} />{EVENT_LABELS[ev]}</label>
              ))}
            </div>
          </fieldset>
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !form.events.length} className="btn-primary text-xs flex items-center gap-1">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Save &amp; send test</button>
            {conn && <button type="button" onClick={() => setEditing(false)} className="btn-secondary text-xs">Cancel</button>}
          </div>
        </form>
      )}

      <div className="pt-3 border-t border-slate-100 dark:border-slate-700/60 flex gap-2 flex-wrap">
        {!isAdmin && <span className="text-xs text-slate-400">Only organization owners and admins can change integrations.</span>}
        {isAdmin && conn && !editing && (
          <>
            <button onClick={test} disabled={busy} className="btn-secondary text-xs flex items-center gap-1"><Send className="h-3.5 w-3.5" /> Send test message</button>
            <button onClick={() => setEditing(true)} className="btn-secondary text-xs">Edit</button>
            <button onClick={disconnect} className="btn-secondary text-xs text-red-600">Disconnect</button>
          </>
        )}
      </div>
    </Card>
  )
}

export default function IntegrationsPage() {
  const { currentOrg } = useAuth()
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const isAdmin = ['org_owner', 'org_admin'].includes(currentOrg?.memberRole)

  const { data: integrations = [], isLoading } = useQuery({
    queryKey: ['integrations', currentOrg?._id],
    queryFn: async () => (await api.get('/integrations')).data.data.integrations,
    enabled: !!currentOrg,
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ['integrations'] })

  // Result of the GitHub OAuth round-trip
  useEffect(() => {
    const gh = params.get('github')
    if (!gh) return
    if (gh === 'connected') toast.success('GitHub connected. Link repositories to start receiving commits and pull requests.')
    else toast.error(`GitHub connection failed: ${params.get('message') || 'unknown error'}`, { duration: 8000 })
    params.delete('github'); params.delete('message')
    setParams(params, { replace: true })
    refresh()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const byId = Object.fromEntries(integrations.map((i) => [i.id, i]))

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Integrations & Developer Platform</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Connect GitHub repositories and Slack notifications for {currentOrg?.name || 'this organization'}</p>
      </div>
      {isLoading ? <div className="grid md:grid-cols-2 gap-5">{[0, 1].map((i) => <div key={i} className="skeleton h-56 rounded-xl" />)}</div> : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
          {byId.github && <GitHubCard item={byId.github} isAdmin={isAdmin} refresh={refresh} />}
          {byId.slack && <SlackCard item={byId.slack} isAdmin={isAdmin} refresh={refresh} />}
          {byId.email && (
            <Card icon={Mail} iconClass="text-primary-500" title="Email Notifications" status={byId.email.status} description={byId.email.description}>
              <p className="text-xs text-slate-500">{byId.email.hasCredentials ? 'SMTP is configured on the server.' : 'Set SMTP_* (or EMAIL_*) in server/.env to send emails.'}</p>
            </Card>
          )}
          {byId.webhooks && (
            <Card icon={Webhook} iconClass="text-purple-500" title="Custom Webhooks" status={byId.webhooks.status} description={byId.webhooks.description}>
              <p className="text-xs text-slate-500">Not configurable from the UI yet.</p>
            </Card>
          )}
        </div>
      )}
    </div>
  )
}
