/**
 * Billing: no free upgrades, Stripe Checkout / subscription changes / cancellation / webhooks / invoices,
 * and seat limits that count pending invitations. Stripe is a local mock; api.stripe.com is never called.
 */
const http = require('http');
const request = require('supertest');
const mongoose = require('mongoose');

let mock; const calls = []; let sub; let sessionOrg = null;
const qs = (body) => Object.fromEntries(new URLSearchParams(body));

beforeAll(async () => {
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const p = qs(body);
      calls.push({ method: req.method, path: url.pathname, params: p, auth: req.headers.authorization });
      const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.headers.authorization !== 'Bearer sk_test_mock') return json(401, { error: { message: 'Invalid API Key' } });
      const path = url.pathname;
      if (path === '/v1/customers' && req.method === 'POST') return json(200, { id: 'cus_mock1' });
      if (path === '/v1/checkout/sessions' && req.method === 'POST') { sessionOrg = p.client_reference_id; return json(200, { id: 'cs_test_mock1', url: 'https://checkout.stripe.test/c/cs_test_mock1' }); }
      if (path === '/v1/checkout/sessions/cs_test_mock1') return json(200, { id: 'cs_test_mock1', status: 'complete', payment_status: 'paid', client_reference_id: sessionOrg, subscription: sub });
      if (path === '/v1/subscriptions/sub_mock1' && req.method === 'GET') return json(200, sub);
      if (path === '/v1/subscriptions/sub_mock1' && req.method === 'POST') {
        if (p['items[0][price]']) sub.items.data[0].price.id = p['items[0][price]'];
        if (p['items[0][quantity]']) sub.items.data[0].quantity = Number(p['items[0][quantity]']);
        if (p.cancel_at_period_end) sub.cancel_at_period_end = p.cancel_at_period_end === 'true';
        return json(200, sub);
      }
      if (path === '/v1/invoices') return json(200, { data: [{ id: 'in_1', number: 'MAAC-0001', status: 'paid', currency: 'usd', total: 3000, amount_paid: 3000, created: 1764547200, period_start: 1764547200, period_end: 1767225600, hosted_invoice_url: 'https://invoice.stripe.test/in_1', invoice_pdf: 'https://invoice.stripe.test/in_1.pdf' }] });
      if (path === '/v1/billing_portal/sessions') return json(200, { url: 'https://billing.stripe.test/session/abc' });
      return json(404, { error: { message: `No mock for ${req.method} ${path}` } });
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  for (const k of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICE_TEAM', 'STRIPE_PRICE_BUSINESS', 'STRIPE_PRICE_ENTERPRISE', 'PAYMENT_SECRET_KEY']) delete process.env[k];
  process.env.STRIPE_API_URL = `http://127.0.0.1:${mock.address().port}`;
});

const app = require('../app');
const Organization = require('../models/Organization');
const Membership = require('../models/Membership');
const { signPayload } = require('../services/billing/stripeService');

let owner; let admin; let other;
const as = (u, r) => r.set('Authorization', `Bearer ${u.token}`).set('X-Organization-ID', u.org._id);
const register = async (tag) => {
  const ts = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const r = await request(app).post('/api/v1/auth/register').send({ firstName: tag, lastName: 'Bill', email: `bill_${tag}_${ts}@bill.test`, password: 'Password@123', organizationName: `Bill ${tag} ${ts}` });
  return { token: r.body.data.accessToken, org: r.body.data.organization, user: r.body.data.user };
};
const org = () => Organization.findById(owner.org._id).lean();
const enableStripe = () => Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_mock', STRIPE_WEBHOOK_SECRET: 'whsec_mock', STRIPE_PRICE_TEAM: 'price_team', STRIPE_PRICE_BUSINESS: 'price_business' });
const webhook = (event, secret = 'whsec_mock') => {
  const raw = JSON.stringify(event);
  return request(app).post('/api/v1/billing/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', signPayload(raw, secret)).send(raw);
};
const subObj = (orgId, overrides = {}) => ({
  id: 'sub_mock1', object: 'subscription', customer: 'cus_mock1', status: 'active', cancel_at_period_end: false, metadata: { orgId: String(orgId), planId: 'team' },
  items: { data: [{ id: 'si_mock1', price: { id: 'price_team' }, quantity: 1, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] }, ...overrides,
});

beforeAll(async () => {
  if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGODB_URI);
  owner = await register('owner'); other = await register('other');
  admin = await register('admin');
  await Membership.create({ organization: owner.org._id, user: admin.user._id, role: 'org_admin', status: 'active' });
  admin = { ...admin, org: owner.org };
});
afterAll(async () => { mock.close(); await mongoose.connection.close(); });

describe('Billing without Stripe', () => {
  it('no longer grants paid plans for free', async () => {
    const r = await as(owner, request(app).post('/api/v1/billing/upgrade')).send({ planId: 'business' });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('PAYMENT_NOT_CONFIGURED');
    expect((await org()).plan).toBe('free');
    const plans = await request(app).get('/api/v1/billing/plans');
    expect(plans.body.data.plans.filter((p) => p.purchasable).map((p) => p.id)).toEqual(['free']);
    const s = await as(owner, request(app).get('/api/v1/billing/subscription'));
    expect(s.body.data.currentPeriodEnd).toBeNull(); // no invented renewal date
    expect(s.body.data.paymentConfigured).toBe(false);
  });

  it('counts pending invitations against the seat limit', async () => {
    // free plan: 5 seats; owner + admin are active → 3 invites fit, the 4th does not
    for (let i = 0; i < 3; i++) {
      const r = await as(owner, request(app).post(`/api/v1/organizations/${owner.org._id}/invitations`)).send({ email: `seat${i}_${Date.now()}@bill.test`, role: 'developer' });
      expect(r.status).toBe(201);
    }
    const blocked = await as(owner, request(app).post(`/api/v1/organizations/${owner.org._id}/invitations`)).send({ email: `seat_x_${Date.now()}@bill.test`, role: 'developer' });
    expect(blocked.status).toBe(402);
    expect(blocked.body.error.code).toBe('SEAT_LIMIT_REACHED');
    expect(blocked.body.error.message).toMatch(/pending invitation/);
  });
});

describe('Billing with Stripe (mock)', () => {
  beforeAll(() => { enableStripe(); sub = subObj(owner.org._id); });

  it('only the owner can start checkout; checkout does not grant the plan before payment', async () => {
    expect((await as(admin, request(app).post('/api/v1/billing/checkout')).send({ planId: 'team' })).status).toBe(403);
    const r = await as(owner, request(app).post('/api/v1/billing/checkout')).send({ planId: 'team' });
    expect(r.status).toBe(200);
    expect(r.body.data.checkoutUrl).toBe('https://checkout.stripe.test/c/cs_test_mock1');
    const cs = calls.find((c) => c.path === '/v1/checkout/sessions');
    expect(cs.params).toMatchObject({ mode: 'subscription', customer: 'cus_mock1', 'line_items[0][price]': 'price_team', 'line_items[0][quantity]': '2', client_reference_id: String(owner.org._id) });
    expect((await org()).plan).toBe('free');
  });

  it('rejects forged webhooks', async () => {
    const r = await webhook({ id: 'evt_forged', type: 'customer.subscription.updated', data: { object: subObj(owner.org._id) } }, 'whsec_wrong');
    expect(r.status).toBe(400);
    expect((await org()).plan).toBe('free');
  });

  it('a verified subscription webhook grants the plan once (idempotent)', async () => {
    const ev = { id: 'evt_sub_1', type: 'customer.subscription.updated', data: { object: sub } };
    expect((await webhook(ev)).status).toBe(200);
    const o = await org();
    expect(o.plan).toBe('team');
    expect(o.seatLimit).toBe(50);
    expect(o.billing.stripeSubscriptionId).toBe('sub_mock1');
    expect(new Date(o.billing.currentPeriodEnd).getTime()).toBeGreaterThan(Date.now());
    const dup = await webhook(ev);
    expect(dup.body.duplicate).toBe(true);
  });

  it('confirms the checkout session only for the organization that started it', async () => {
    expect((await as(owner, request(app).post('/api/v1/billing/checkout/confirm')).send({ sessionId: 'cs_test_mock1' })).body.data.applied).toBe(true);
    expect((await as(other, request(app).post('/api/v1/billing/checkout/confirm')).send({ sessionId: 'cs_test_mock1' })).status).toBe(403);
  });

  it('shows real invoices and a billing portal link', async () => {
    const s = await as(owner, request(app).get('/api/v1/billing/subscription'));
    expect(s.body.data.invoices).toHaveLength(1);
    expect(s.body.data.invoices[0]).toMatchObject({ number: 'MAAC-0001', total: 3000, invoicePdf: 'https://invoice.stripe.test/in_1.pdf' });
    expect((await as(owner, request(app).post('/api/v1/billing/portal'))).body.data.url).toBe('https://billing.stripe.test/session/abc');
  });

  it('changes the live subscription to another plan (prorated) and applies it', async () => {
    const r = await as(owner, request(app).post('/api/v1/billing/checkout')).send({ planId: 'business' });
    expect(r.body.data.changed).toBe(true);
    const upd = calls.filter((c) => c.path === '/v1/subscriptions/sub_mock1' && c.method === 'POST').at(-1);
    expect(upd.params).toMatchObject({ 'items[0][price]': 'price_business', proration_behavior: 'create_prorations' });
    expect((await org()).plan).toBe('business');
  });

  it('moving to Free cancels at period end; the deletion webhook then downgrades', async () => {
    const r = await as(owner, request(app).post('/api/v1/billing/upgrade')).send({ planId: 'free' });
    expect(r.body.data.scheduled).toBe(true);
    let o = await org();
    expect(o.plan).toBe('business');
    expect(o.billing.cancelAtPeriodEnd).toBe(true);
    await webhook({ id: 'evt_del_1', type: 'customer.subscription.deleted', data: { object: { ...sub, status: 'canceled' } } });
    o = await org();
    expect(o.plan).toBe('free');
    expect(o.seatLimit).toBe(5);
    expect(o.billing.stripeSubscriptionId).toBeNull();
  });
});
