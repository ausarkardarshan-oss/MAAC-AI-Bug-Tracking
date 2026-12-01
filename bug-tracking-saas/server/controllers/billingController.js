const { v4: uuidv4 } = require('uuid');
const Organization = require('../models/Organization');
const Membership = require('../models/Membership');
const Project = require('../models/Project');
const AuditEvent = require('../models/AuditEvent');
const logger = require('../utils/logger');
const stripeSvc = require('../services/billing/stripeService');
const { AppError, successResponse } = require('../utils/response');

const PLANS = [
  {
    id: 'free',
    name: 'Free Starter',
    price: 0,
    interval: 'month',
    features: ['Up to 5 team members', '3 active projects', 'Core bug tracking & Kanban', '1 GB attachment storage', 'Community support'],
    seatLimit: 5,
    projectLimit: 3,
  },
  {
    id: 'team',
    name: 'Team Pro',
    price: 15,
    interval: 'seat/month',
    features: ['Up to 50 team members', '10 active projects', 'Agile sprints & backlog', 'Full QA & test case management', 'GitHub & webhook integration', '10 GB storage'],
    seatLimit: 50,
    projectLimit: 10,
  },
  {
    id: 'business',
    name: 'Business',
    price: 35,
    interval: 'seat/month',
    features: ['Up to 200 team members', '100 projects', 'AI triage & duplicate detection', 'Release gates & approvals', 'Custom workflows & SLA policies', '100 GB storage', 'Priority support'],
    seatLimit: 200,
    projectLimit: 100,
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    price: 75,
    interval: 'seat/month',
    features: ['Up to 1,000 team members', '1,000 projects', 'Dedicated instance option', 'SSO / SAML / SCIM', 'Audit log retention (7 years)', '24/7 SLA support'],
    seatLimit: 1000,
    projectLimit: 1000,
  },
];
const FREE = PLANS[0];
const planById = (id) => PLANS.find((p) => p.id === id);
const ACTIVE_STATES = ['active', 'trialing', 'past_due'];
const clientUrl = () => (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

const audit = (orgId, actor, type, metadata = {}) => AuditEvent.create({
  eventId: uuidv4(), organization: orgId, actor, type, aggregateType: 'Billing', aggregateId: String(orgId), action: type.split('.').pop(), metadata,
}).catch(() => {});

const countUsage = async (orgId) => {
  const [seatsUsed, projectsUsed] = await Promise.all([
    Membership.countDocuments({ organization: orgId, status: 'active' }),
    Project.countDocuments({ organization: orgId, status: { $ne: 'deleted' } }),
  ]);
  return { seatsUsed, projectsUsed };
};
const stripeFail = (e) => (e instanceof AppError ? e : new AppError(e.message, e.status === 503 ? 503 : e.status >= 500 ? 502 : 400, e.code || 'STRIPE_ERROR'));

/**
 * Apply a Stripe subscription object to the organization (the only place a paid plan is granted).
 * Period end lives on the subscription (older API versions) or its first item (newer ones).
 */
const applySubscription = async (orgId, sub) => {
  const item = sub.items?.data?.[0];
  const priceId = item?.price?.id;
  const paidPlan = stripeSvc.planForPrice(priceId);
  const live = ACTIVE_STATES.includes(sub.status) && paidPlan;
  const plan = live ? planById(paidPlan) : FREE;
  const periodEnd = sub.current_period_end || item?.current_period_end;
  const set = {
    plan: plan.id, seatLimit: plan.seatLimit, projectLimit: plan.projectLimit,
    'billing.stripeSubscriptionId': sub.status === 'canceled' ? null : sub.id,
    'billing.status': sub.status, 'billing.priceId': priceId, 'billing.seats': item?.quantity,
    'billing.currentPeriodEnd': periodEnd ? new Date(periodEnd * 1000) : null,
    'billing.cancelAtPeriodEnd': Boolean(sub.cancel_at_period_end), 'billing.lastEventAt': new Date(),
  };
  if (sub.customer) set['billing.stripeCustomerId'] = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
  await Organization.updateOne({ _id: orgId }, { $set: set });
  return plan;
};

/** Keep the per-seat quantity equal to the number of active members. Best effort; never throws. */
const syncSeats = async (orgId) => {
  try {
    if (!stripeSvc.isConfigured()) return;
    const org = await Organization.findById(orgId).select('billing').lean();
    const subId = org?.billing?.stripeSubscriptionId;
    if (!subId || !ACTIVE_STATES.includes(org.billing.status)) return;
    const seats = Math.max(1, await Membership.countDocuments({ organization: orgId, status: 'active' }));
    if (seats === org.billing.seats) return;
    const sub = await stripeSvc.stripe('GET', `/subscriptions/${subId}`);
    const item = sub.items?.data?.[0];
    if (!item) return;
    const updated = await stripeSvc.stripe('POST', `/subscriptions/${subId}`, { items: { 0: { id: item.id, quantity: seats } }, proration_behavior: 'create_prorations' });
    await applySubscription(orgId, updated);
  } catch (e) {
    logger.warn(`Stripe seat sync failed for org ${orgId}: ${e.message}`);
  }
};
exports.syncSeats = syncSeats;

// GET /api/v1/billing/plans
exports.getPlans = async (req, res) => {
  const configured = stripeSvc.isConfigured();
  return successResponse(res, {
    plans: PLANS.map((p) => ({ ...p, purchasable: p.id === 'free' || Boolean(configured && stripeSvc.priceFor(p.id)) })),
    paymentConfigured: configured,
  });
};

// GET /api/v1/billing/subscription
exports.getSubscription = async (req, res) => {
  const org = await Organization.findById(req.orgId).populate('owner', 'firstName lastName email');
  if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');
  const currentPlan = planById(org.plan) || FREE;
  const { seatsUsed, projectsUsed } = await countUsage(req.orgId);
  const configured = stripeSvc.isConfigured();
  const b = org.billing || {};

  let invoices = [];
  let invoiceError = null;
  if (configured && b.stripeCustomerId) {
    try {
      const list = await stripeSvc.stripe('GET', '/invoices', { customer: b.stripeCustomerId, limit: 12 });
      invoices = (list.data || []).map((i) => ({
        id: i.id, number: i.number, status: i.status, currency: i.currency, total: i.total, amountPaid: i.amount_paid,
        created: new Date(i.created * 1000), periodStart: i.period_start ? new Date(i.period_start * 1000) : null, periodEnd: i.period_end ? new Date(i.period_end * 1000) : null,
        hostedInvoiceUrl: i.hosted_invoice_url, invoicePdf: i.invoice_pdf,
      }));
    } catch (e) {
      invoiceError = `Invoices could not be loaded from Stripe: ${e.message}`;
    }
  }

  return successResponse(res, {
    plan: currentPlan,
    status: !org.isActive ? 'suspended' : (b.status || (currentPlan.id === 'free' ? 'active' : 'manual')),
    currentPeriodEnd: b.currentPeriodEnd || null,
    cancelAtPeriodEnd: Boolean(b.cancelAtPeriodEnd),
    hasStripeCustomer: Boolean(b.stripeCustomerId),
    hasSubscription: Boolean(b.stripeSubscriptionId),
    paymentConfigured: configured,
    usage: { seatsUsed, seatsLimit: org.seatLimit || currentPlan.seatLimit, projectsUsed, projectsLimit: org.projectLimit || currentPlan.projectLimit },
    invoices,
    invoiceError,
    notice: configured ? null : 'Payments are not configured on this server (STRIPE_SECRET_KEY and plan price IDs). Paid plans cannot be purchased until they are.',
  });
};

const ensureCustomer = async (org, user) => {
  if (org.billing?.stripeCustomerId) return org.billing.stripeCustomerId;
  const c = await stripeSvc.stripe('POST', '/customers', { name: org.name, email: user?.email, metadata: { orgId: String(org._id) } }, { idempotencyKey: `customer-${org._id}` });
  await Organization.updateOne({ _id: org._id }, { $set: { 'billing.stripeCustomerId': c.id } });
  return c.id;
};

/** Start (or change) a paid subscription. Shared by POST /checkout and the legacy POST /upgrade. */
const startPaidPlan = async (req, plan) => {
  if (!stripeSvc.isConfigured()) throw new AppError('Payments are not configured on this server. Set STRIPE_SECRET_KEY and the plan price IDs.', 503, 'PAYMENT_NOT_CONFIGURED');
  const priceId = stripeSvc.priceFor(plan.id);
  if (!priceId) throw new AppError(`The ${plan.name} plan has no Stripe price configured (${stripeSvc.PRICE_ENV[plan.id]})`, 503, 'PAYMENT_NOT_CONFIGURED');
  const org = await Organization.findById(req.orgId);
  const { seatsUsed, projectsUsed } = await countUsage(req.orgId);
  if (seatsUsed > plan.seatLimit || projectsUsed > plan.projectLimit) {
    throw new AppError(`${plan.name} allows ${plan.seatLimit} members and ${plan.projectLimit} projects; you have ${seatsUsed} and ${projectsUsed}.`, 409, 'USAGE_EXCEEDS_PLAN');
  }
  const seats = Math.max(1, seatsUsed);
  try {
    // Existing live subscription → switch its price (prorated) and apply Stripe's answer immediately
    if (org.billing?.stripeSubscriptionId && ACTIVE_STATES.includes(org.billing.status)) {
      const sub = await stripeSvc.stripe('GET', `/subscriptions/${org.billing.stripeSubscriptionId}`);
      const item = sub.items?.data?.[0];
      const updated = await stripeSvc.stripe('POST', `/subscriptions/${sub.id}`, {
        items: { 0: { id: item.id, price: priceId, quantity: seats } }, proration_behavior: 'create_prorations', cancel_at_period_end: false,
      });
      const applied = await applySubscription(req.orgId, updated);
      await audit(req.orgId, req.userId, 'billing.plan_changed', { to: applied.id, subscription: sub.id });
      return { changed: true, plan: applied, message: `Switched to ${applied.name}` };
    }
    const customer = await ensureCustomer(org, req.user);
    const session = await stripeSvc.stripe('POST', '/checkout/sessions', {
      mode: 'subscription', customer, client_reference_id: String(org._id),
      line_items: { 0: { price: priceId, quantity: seats } },
      success_url: `${clientUrl()}/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${clientUrl()}/billing?checkout=cancelled`,
      metadata: { orgId: String(org._id), planId: plan.id },
      subscription_data: { metadata: { orgId: String(org._id), planId: plan.id } },
      allow_promotion_codes: 'true',
    });
    await audit(req.orgId, req.userId, 'billing.checkout_started', { plan: plan.id, session: session.id, seats });
    return { checkoutUrl: session.url, sessionId: session.id };
  } catch (e) { throw stripeFail(e); }
};

// POST /api/v1/billing/checkout { planId }
exports.createCheckout = async (req, res) => {
  const plan = planById(req.body?.planId);
  if (!plan || plan.id === 'free') throw new AppError('Choose a paid plan', 400, 'INVALID_PLAN');
  return successResponse(res, await startPaidPlan(req, plan));
};

// POST /api/v1/billing/checkout/confirm { sessionId } — applies the result right after the Stripe redirect
// (so the plan is correct even before the webhook arrives, e.g. in local development)
exports.confirmCheckout = async (req, res) => {
  const sessionId = String(req.body?.sessionId || '');
  if (!/^cs_[\w]+$/.test(sessionId)) throw new AppError('Invalid checkout session', 400, 'VALIDATION_ERROR');
  let session;
  try { session = await stripeSvc.stripe('GET', `/checkout/sessions/${sessionId}`, { expand: { 0: 'subscription' } }); } catch (e) { throw stripeFail(e); }
  if (session.client_reference_id !== String(req.orgId)) throw new AppError('This checkout belongs to another organization', 403, 'FORBIDDEN');
  if (session.status !== 'complete' || !session.subscription) return successResponse(res, { applied: false, status: session.status, paymentStatus: session.payment_status });
  const sub = typeof session.subscription === 'string' ? await stripeSvc.stripe('GET', `/subscriptions/${session.subscription}`) : session.subscription;
  const plan = await applySubscription(req.orgId, sub);
  return successResponse(res, { applied: true, plan, status: sub.status });
};

// POST /api/v1/billing/portal → Stripe customer portal (payment method, invoices, cancel)
exports.createPortal = async (req, res) => {
  if (!stripeSvc.isConfigured()) throw new AppError('Payments are not configured on this server', 503, 'PAYMENT_NOT_CONFIGURED');
  const org = await Organization.findById(req.orgId).select('billing').lean();
  if (!org?.billing?.stripeCustomerId) throw new AppError('No billing account yet — subscribe to a paid plan first', 400, 'NO_CUSTOMER');
  try {
    const s = await stripeSvc.stripe('POST', '/billing_portal/sessions', { customer: org.billing.stripeCustomerId, return_url: `${clientUrl()}/billing` });
    return successResponse(res, { url: s.url });
  } catch (e) { throw stripeFail(e); }
};

// POST /api/v1/billing/upgrade { planId } (kept for compatibility)
// Paid plans: never switched directly any more — returns a Stripe Checkout URL (or changes the live subscription).
// Free: cancels the subscription at period end, or switches immediately when there is no paid subscription.
exports.changePlan = async (req, res) => {
  const targetPlan = planById(req.body?.planId);
  if (!targetPlan) throw new AppError('Invalid plan selected', 400, 'INVALID_PLAN');
  if (targetPlan.id !== 'free') return successResponse(res, await startPaidPlan(req, targetPlan));

  const org = await Organization.findById(req.orgId);
  if (org.billing?.stripeSubscriptionId && ACTIVE_STATES.includes(org.billing.status)) {
    try {
      const sub = await stripeSvc.stripe('POST', `/subscriptions/${org.billing.stripeSubscriptionId}`, { cancel_at_period_end: 'true' });
      await applySubscription(req.orgId, sub);
    } catch (e) { throw stripeFail(e); }
    await audit(req.orgId, req.userId, 'billing.cancel_scheduled', {});
    const fresh = await Organization.findById(req.orgId).select('billing').lean();
    return successResponse(res, { scheduled: true, message: `Your plan stays active until ${fresh.billing.currentPeriodEnd ? new Date(fresh.billing.currentPeriodEnd).toDateString() : 'the end of the period'}, then moves to Free.` });
  }
  const { seatsUsed, projectsUsed } = await countUsage(req.orgId);
  if (seatsUsed > FREE.seatLimit || projectsUsed > FREE.projectLimit) {
    throw new AppError(`The Free plan allows ${FREE.seatLimit} members and ${FREE.projectLimit} projects; you have ${seatsUsed} and ${projectsUsed}. Remove some first.`, 409, 'USAGE_EXCEEDS_PLAN');
  }
  org.plan = 'free'; org.seatLimit = FREE.seatLimit; org.projectLimit = FREE.projectLimit;
  await org.save();
  await audit(req.orgId, req.userId, 'billing.plan_changed', { to: 'free' });
  return successResponse(res, { currentPlan: FREE, message: 'Switched to Free Starter' });
};

// POST /api/v1/billing/webhook (Stripe → us; verified with STRIPE_WEBHOOK_SECRET; idempotent per event id)
exports.stripeWebhook = async (req, res) => {
  let event;
  try {
    event = stripeSvc.constructEvent(req.rawBody ?? '', req.headers['stripe-signature']);
  } catch (e) {
    return res.status(e.status || 400).json({ error: { code: e.code || 'INVALID_SIGNATURE', message: e.message } });
  }
  // Idempotency: AuditEvent.eventId is unique, so a redelivered event is processed once
  const obj = event.data?.object || {};
  const orgId = obj.metadata?.orgId || obj.client_reference_id || obj.subscription_details?.metadata?.orgId;
  try {
    await AuditEvent.create({ eventId: `stripe:${event.id}`, ...(orgId ? { organization: orgId } : {}), type: `billing.stripe.${event.type}`, aggregateType: 'Billing', aggregateId: String(orgId || obj.customer || 'unknown'), action: 'webhook_received', metadata: { type: event.type, object: obj.id } });
  } catch (e) {
    if (e.code === 11000) return res.json({ received: true, duplicate: true });
    throw e;
  }

  try {
    const resolveOrg = async () => {
      if (orgId) return orgId;
      const customer = typeof obj.customer === 'string' ? obj.customer : obj.customer?.id;
      const o = customer ? await Organization.findOne({ 'billing.stripeCustomerId': customer }).select('_id').lean() : null;
      return o?._id;
    };
    switch (event.type) {
      case 'checkout.session.completed': {
        const id = await resolveOrg();
        if (id && obj.subscription) {
          const sub = await stripeSvc.stripe('GET', `/subscriptions/${typeof obj.subscription === 'string' ? obj.subscription : obj.subscription.id}`);
          await applySubscription(id, sub);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const id = await resolveOrg();
        if (id) await applySubscription(id, obj);
        break;
      }
      case 'invoice.payment_failed': {
        const id = await resolveOrg();
        if (id) await Organization.updateOne({ _id: id }, { $set: { 'billing.status': 'past_due', 'billing.lastEventAt': new Date() } });
        break;
      }
      default: break;
    }
  } catch (e) {
    logger.error(`Stripe webhook ${event.type} processing failed: ${e.message}`);
    // Let Stripe retry: drop the idempotency marker so the redelivery is processed
    await AuditEvent.deleteOne({ eventId: `stripe:${event.id}` }).catch(() => {});
    return res.status(500).json({ error: { code: 'PROCESSING_FAILED', message: 'Webhook processing failed' } });
  }
  return res.json({ received: true });
};

exports.PLANS = PLANS;
exports._applySubscription = applySubscription;
