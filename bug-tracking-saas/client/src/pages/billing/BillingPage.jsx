import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ShieldCheck, AlertTriangle, Info, ExternalLink, Loader2, FileText, CreditCard } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import toast from 'react-hot-toast'

const money = (cents, currency = 'usd') => new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.toUpperCase() }).format((cents || 0) / 100)
const STATUS_COLOR = { active: 'text-green-600', trialing: 'text-green-600', past_due: 'text-red-600', canceled: 'text-slate-500', incomplete: 'text-amber-600', suspended: 'text-red-600', manual: 'text-blue-600' }

const UsageBar = ({ used, limit, label }) => {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
  const color = pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-500' : 'bg-indigo-500'
  return (
    <div className="mt-2">
      <div className="flex justify-between text-xs text-slate-500 mb-1">
        <span>{label}</span>
        <span className="font-medium text-slate-700 dark:text-slate-300">{used} / {limit}</span>
      </div>
      <div className="h-1.5 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden" role="progressbar" aria-valuenow={used} aria-valuemax={limit} aria-label={label}>
        <div className={`h-full ${color} rounded-full transition-all`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export default function BillingPage() {
  const { currentOrg, refreshOrganizations } = useAuth()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [busyPlan, setBusyPlan] = useState(null)
  const isOwner = currentOrg?.memberRole === 'org_owner'

  const { data: plansRes } = useQuery({ queryKey: ['plans'], queryFn: async () => (await api.get('/billing/plans')).data.data })
  const { data: sub = {}, isLoading } = useQuery({
    queryKey: ['subscription', currentOrg?._id],
    queryFn: async () => (await api.get('/billing/subscription')).data.data,
    enabled: !!currentOrg,
  })
  const refresh = () => { queryClient.invalidateQueries({ queryKey: ['subscription', currentOrg?._id] }); refreshOrganizations?.() }

  // Returning from Stripe Checkout
  useEffect(() => {
    const state = params.get('checkout')
    if (!state) return
    const sessionId = params.get('session_id')
    const clear = () => { params.delete('checkout'); params.delete('session_id'); setParams(params, { replace: true }) }
    if (state === 'cancelled') { toast('Checkout cancelled — no charge was made', { icon: 'ℹ️' }); clear(); return }
    if (state === 'success' && sessionId) {
      api.post('/billing/checkout/confirm', { sessionId })
        .then((r) => {
          const d = r.data.data
          if (d.applied) toast.success(`Subscribed to ${d.plan.name}`)
          else toast(`Payment is ${d.paymentStatus || d.status}. Your plan updates as soon as Stripe confirms it.`, { icon: '⏳' })
        })
        .catch((e) => toast.error(e.message))
        .finally(() => { clear(); refresh() })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const choose = async (plan) => {
    setBusyPlan(plan.id)
    try {
      if (plan.id === 'free') {
        if (!window.confirm(sub.hasSubscription ? 'Cancel the paid subscription? It stays active until the end of the paid period, then moves to Free.' : 'Switch to the Free plan?')) return
        const r = await api.post('/billing/upgrade', { planId: 'free' })
        toast.success(r.data.data.message)
        refresh()
        return
      }
      const r = await api.post('/billing/checkout', { planId: plan.id })
      const d = r.data.data
      if (d.checkoutUrl) { window.location.assign(d.checkoutUrl); return }
      toast.success(d.message)
      refresh()
    } catch (e) {
      toast.error(e.message)
    } finally {
      setBusyPlan(null)
    }
  }

  const openPortal = async () => {
    try { window.location.assign((await api.post('/billing/portal')).data.data.url) } catch (e) { toast.error(e.message) }
  }

  const plans = plansRes?.plans || []
  const usage = sub.usage || {}
  const currentId = sub.plan?.id || currentOrg?.plan

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Billing &amp; Subscription</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Manage your organization plan, team seats and invoices</p>
      </div>

      {sub.notice && (
        <div className="flex items-start gap-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-xl p-4 text-sm text-amber-800 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <div><span className="font-semibold">Payments not configured</span><p className="mt-0.5">{sub.notice}</p></div>
        </div>
      )}
      {sub.status === 'past_due' && (
        <div className="flex items-start gap-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/60 rounded-xl p-4 text-sm text-red-800 dark:text-red-200">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <div><span className="font-semibold">Payment failed.</span> Update the payment method to keep the {sub.plan?.name} plan.{isOwner && sub.hasStripeCustomer && <button onClick={openPortal} className="underline ml-1">Update payment method</button>}</div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm">
        <div className="flex items-start justify-between flex-wrap gap-4 mb-4">
          <div>
            <span className="text-xs uppercase font-semibold text-slate-400">Current subscription</span>
            <div className="text-xl font-bold text-slate-900 dark:text-white mt-1">{sub.plan?.name || 'Free Starter'}</div>
            <div className="text-xs text-slate-500 mt-1 space-x-3">
              <span>Status: <strong className={`uppercase ${STATUS_COLOR[sub.status] || 'text-slate-600'}`}>{(sub.status || 'active').replace('_', ' ')}</strong></span>
              {sub.currentPeriodEnd && <span>{sub.cancelAtPeriodEnd ? 'Ends' : 'Renews'} {new Date(sub.currentPeriodEnd).toLocaleDateString()}</span>}
            </div>
            {sub.cancelAtPeriodEnd && <p className="text-xs text-amber-600 mt-1">Cancellation scheduled — moves to Free at the end of the period.</p>}
          </div>
          <div className="flex items-center gap-2">
            {isOwner && sub.hasStripeCustomer && (
              <button onClick={openPortal} className="btn-secondary text-xs flex items-center gap-1"><CreditCard className="w-3.5 h-3.5" /> Manage billing <ExternalLink className="w-3 h-3" /></button>
            )}
            <div className="flex items-center gap-2 bg-indigo-50 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300 rounded-lg px-3 py-2 text-xs font-medium"><ShieldCheck className="w-4 h-4" /> Org-level plan</div>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 mt-2">
          {!isLoading && (
            <>
              <UsageBar used={usage.seatsUsed ?? 0} limit={usage.seatsLimit ?? 5} label="Team seats" />
              <UsageBar used={usage.projectsUsed ?? 0} limit={usage.projectsLimit ?? 3} label="Projects" />
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 pt-2">
        {plans.map((p) => {
          const isCurrent = currentId === p.id
          const blocked = !p.purchasable
          return (
            <div key={p.id} className={`rounded-2xl border p-6 flex flex-col justify-between transition-all ${isCurrent ? 'border-primary-500 bg-primary-50/20 dark:bg-primary-950/20 shadow-md ring-2 ring-primary-500/20' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:shadow-md'}`}>
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-bold text-slate-900 dark:text-white text-base">{p.name}</h3>
                  {isCurrent && <span className="badge bg-primary-100 text-primary-800 text-xs">Current</span>}
                </div>
                <div className="flex items-baseline gap-1 mb-4">
                  <span className="text-3xl font-extrabold text-slate-900 dark:text-white">${p.price}</span>
                  <span className="text-xs text-slate-400">/{p.interval}</span>
                </div>
                <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 mb-6">
                  {p.features.map((f, i) => <li key={i} className="flex items-start gap-2"><Check className="w-3.5 h-3.5 text-primary-600 shrink-0 mt-0.5" /><span>{f}</span></li>)}
                </ul>
              </div>
              <div>
                <button
                  onClick={() => choose(p)}
                  disabled={isCurrent || !!busyPlan || !isOwner || blocked}
                  className={`w-full py-2 px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1 ${isCurrent ? 'bg-slate-100 dark:bg-slate-700 text-slate-400 cursor-default' : 'btn-primary'} disabled:opacity-60`}
                >
                  {busyPlan === p.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isCurrent ? 'Current plan' : p.id === 'free' ? (sub.hasSubscription ? 'Cancel & move to Free' : 'Switch to Free') : sub.hasSubscription ? `Change to ${p.name}` : `Subscribe to ${p.name}`}
                </button>
                {!isCurrent && blocked && <p className="text-center text-xs text-amber-600 mt-2 flex items-center justify-center gap-1"><Info className="w-3 h-3" /> Not available: payments not configured</p>}
                {!isCurrent && !blocked && !isOwner && <p className="text-center text-xs text-slate-400 mt-2">Only the organization owner can change the plan</p>}
              </div>
            </div>
          )
        })}
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm">
        <h2 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2 mb-3"><FileText className="w-4 h-4" /> Invoices</h2>
        {sub.invoiceError && <p className="text-xs text-red-600 mb-2">{sub.invoiceError}</p>}
        {!sub.invoices?.length ? (
          <p className="text-sm text-slate-500">{sub.hasStripeCustomer ? 'No invoices yet.' : 'Invoices appear here after you subscribe to a paid plan.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b border-slate-100 dark:border-slate-700"><th className="py-2 pr-4">Invoice</th><th className="py-2 pr-4">Date</th><th className="py-2 pr-4">Amount</th><th className="py-2 pr-4">Status</th><th className="py-2" /></tr></thead>
              <tbody>
                {sub.invoices.map((i) => (
                  <tr key={i.id} className="border-b border-slate-50 dark:border-slate-700/50">
                    <td className="py-2 pr-4 font-mono text-xs">{i.number || i.id}</td>
                    <td className="py-2 pr-4">{new Date(i.created).toLocaleDateString()}</td>
                    <td className="py-2 pr-4">{money(i.total, i.currency)}</td>
                    <td className="py-2 pr-4 capitalize">{i.status}</td>
                    <td className="py-2 text-right space-x-3 whitespace-nowrap">
                      {i.hostedInvoiceUrl && <a href={i.hostedInvoiceUrl} target="_blank" rel="noreferrer noopener" className="text-indigo-600 hover:underline text-xs">View</a>}
                      {i.invoicePdf && <a href={i.invoicePdf} target="_blank" rel="noreferrer noopener" className="text-indigo-600 hover:underline text-xs">PDF</a>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
