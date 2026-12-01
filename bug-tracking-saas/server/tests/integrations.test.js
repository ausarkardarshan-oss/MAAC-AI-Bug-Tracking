/**
 * GitHub OAuth + repo webhooks, and Slack message sending — against local mock GitHub / Slack servers.
 * The real github.com / slack.com are never contacted.
 */
const http = require('http');
const crypto = require('crypto');
const request = require('supertest');
const mongoose = require('mongoose');

let mock; let mockBase; const seen = { hooks: [], deletedHooks: [], revoked: 0, slack: [], tokenExchanges: 0 };
let slackBotReply = { ok: true };

beforeAll(async () => {
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const url = new URL(req.url, 'http://x');
      const auth = req.headers.authorization || '';
      // GitHub OAuth
      if (req.method === 'POST' && url.pathname === '/login/oauth/access_token') {
        seen.tokenExchanges++;
        const b = JSON.parse(body || '{}');
        if (b.client_secret !== 'test-secret') return json(401, { error: 'bad_client' });
        return b.code === 'good' ? json(200, { access_token: 'gho_mocktoken123', scope: 'repo,admin:repo_hook,read:user', token_type: 'bearer' }) : json(200, { error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' });
      }
      // GitHub API
      if (url.pathname.startsWith('/api/')) {
        const p = url.pathname.slice(4);
        if (p.startsWith('/applications/') && req.method === 'DELETE') { seen.revoked++; res.writeHead(204); return res.end(); }
        if (auth !== 'Bearer gho_mocktoken123') return json(401, { message: 'Bad credentials' });
        if (p === '/user') return json(200, { id: 42, login: 'octo-tester', name: 'Octo Tester', avatar_url: 'https://avatars.example/42', html_url: 'https://github.com/octo-tester' });
        if (p === '/user/repos') return json(200, [
          { id: 1, full_name: 'acme/app', private: true, html_url: 'https://github.com/acme/app', permissions: { admin: true } },
          { id: 2, full_name: 'acme/readonly', private: false, html_url: 'https://github.com/acme/readonly', permissions: { admin: false } },
        ]);
        if (p === '/repos/acme/app/hooks' && req.method === 'POST') { const h = JSON.parse(body); seen.hooks.push(h); return json(201, { id: 77, ...h }); }
        if (p === '/repos/acme/app/hooks/77' && req.method === 'DELETE') { seen.deletedHooks.push(77); res.writeHead(204); return res.end(); }
        return json(404, { message: 'Not Found' });
      }
      // Slack
      if (url.pathname.startsWith('/slackhook/')) { seen.slack.push({ kind: 'webhook', body: JSON.parse(body) }); res.writeHead(200); return res.end('ok'); }
      if (url.pathname === '/slackapi/chat.postMessage') { seen.slack.push({ kind: 'bot', auth, body: JSON.parse(body) }); return json(200, slackBotReply); }
      return json(404, {});
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  mockBase = `http://127.0.0.1:${mock.address().port}`;
  Object.assign(process.env, {
    GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'test-secret', GITHUB_OAUTH_URL: mockBase, GITHUB_API_URL: `${mockBase}/api`,
    API_PUBLIC_URL: 'https://bugs.example.com', CLIENT_URL: 'http://localhost:5173',
    SLACK_API_URL: `${mockBase}/slackapi`, SLACK_WEBHOOK_TEST_HOST: `127.0.0.1:${mock.address().port}`,
  });
  delete process.env.GITHUB_WEBHOOK_SECRET;
  delete process.env.SLACK_WEBHOOK_URL; delete process.env.SLACK_BOT_TOKEN;
});

const app = require('../app');
const Membership = require('../models/Membership');
const IntegrationConnection = require('../models/IntegrationConnection');
const IssueHistory = require('../models/IssueHistory');

let A; let B; let viewer; let projectA; let projectB;
const as = (u, r) => r.set('Authorization', `Bearer ${u.token}`).set('X-Organization-ID', u.org._id);
const register = async (tag) => {
  const ts = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const r = await request(app).post('/api/v1/auth/register').send({ firstName: tag, lastName: 'User', email: `int_${tag}_${ts}@int.test`, password: 'Password@123', organizationName: `Int ${tag} ${ts}` });
  return { token: r.body.data.accessToken, org: r.body.data.organization, user: r.body.data.user };
};
const waitUntil = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

beforeAll(async () => {
  if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGODB_URI);
  A = await register('A'); B = await register('B'); viewer = await register('V');
  await Membership.create({ organization: A.org._id, user: viewer.user._id, role: 'viewer', status: 'active' });
  viewer = { ...viewer, org: A.org };
  const key = `K${String(Date.now()).slice(-4)}`; // same key in both orgs → same issue identifiers
  projectA = (await as(A, request(app).post('/api/v1/projects')).send({ name: 'A app', key })).body.data.project;
  projectB = (await as(B, request(app).post('/api/v1/projects')).send({ name: 'B app', key })).body.data.project;
});
afterAll(async () => { mock.close(); await mongoose.connection.close(); });

describe('GitHub OAuth', () => {
  let state;
  it('only owners/admins can start the connection; the URL carries a signed state and our callback', async () => {
    expect((await as(viewer, request(app).get('/api/v1/integrations/github/connect'))).status).toBe(403);
    const r = await as(A, request(app).get('/api/v1/integrations/github/connect'));
    expect(r.status).toBe(200);
    const u = new URL(r.body.data.url);
    expect(u.origin + u.pathname).toBe(`${mockBase}/login/oauth/authorize`);
    expect(u.searchParams.get('redirect_uri')).toBe('https://bugs.example.com/api/v1/integrations/github/callback');
    expect(u.searchParams.get('scope')).toContain('admin:repo_hook');
    state = u.searchParams.get('state');
    expect(state).toMatch(/^[\w-]+\.[\w-]+$/);
  });

  it('rejects a tampered state and a bad code without storing anything', async () => {
    const [p, m] = state.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url')), o: String(B.org._id) })).toString('base64url');
    const r1 = await request(app).get(`/api/v1/integrations/github/callback?code=good&state=${forged}.${m}`);
    expect(r1.status).toBe(302);
    expect(r1.headers.location).toMatch(/github=error.*Invalid\+state/);
    const st2 = new URL((await as(A, request(app).get('/api/v1/integrations/github/connect'))).body.data.url).searchParams.get('state');
    const r2 = await request(app).get(`/api/v1/integrations/github/callback?code=bad&state=${st2}`);
    expect(r2.headers.location).toMatch(/github=error/);
    expect(await IntegrationConnection.exists({ organization: A.org._id, provider: 'github' })).toBeNull();
  });

  it('completes the callback, stores the token encrypted, and the state cannot be replayed', async () => {
    const r = await request(app).get(`/api/v1/integrations/github/callback?code=good&state=${state}`);
    expect(r.status).toBe(302);
    expect(r.headers.location).toBe('http://localhost:5173/integrations?github=connected');
    const c = await IntegrationConnection.findOne({ organization: A.org._id, provider: 'github' }).select('+accessToken +webhookSecret').lean();
    expect(c.account.login).toBe('octo-tester');
    expect(c.accessToken).toMatch(/^enc:v1:/);
    expect(c.accessToken).not.toContain('gho_mocktoken123');
    const replay = await request(app).get(`/api/v1/integrations/github/callback?code=good&state=${state}`);
    expect(replay.headers.location).toMatch(/github=error.*already\+used/);

    const list = await as(A, request(app).get('/api/v1/integrations'));
    const gh = list.body.data.integrations.find((i) => i.id === 'github');
    expect(gh.status).toBe('connected');
    expect(JSON.stringify(list.body)).not.toMatch(/gho_mocktoken123|enc:v1/);
  });

  it('lists repositories and links one by creating a signed webhook', async () => {
    const repos = await as(A, request(app).get('/api/v1/integrations/github/repos'));
    expect(repos.body.data.repos.map((r) => r.fullName)).toEqual(['acme/app', 'acme/readonly']);
    const link = await as(A, request(app).post('/api/v1/integrations/github/repos')).send({ fullName: 'acme/app' });
    expect(link.status).toBe(201);
    expect(link.body.data.repo.webhookActive).toBe(true);
    expect(seen.hooks[0].config.url).toBe('https://bugs.example.com/api/v1/integrations/webhooks/github');
    expect(seen.hooks[0].events).toEqual(['push', 'pull_request']);
    expect(seen.hooks[0].config.secret).toMatch(/^[a-f0-9]{64}$/);
    const ro = await as(A, request(app).post('/api/v1/integrations/github/repos')).send({ fullName: 'acme/readonly' });
    expect(ro.body.data.repo.webhookActive).toBe(false);
    expect(ro.body.data.repo.hookError).toMatch(/admin access/);
    // another org cannot link the same repository
    expect((await as(B, request(app).post('/api/v1/integrations/github/repos')).send({ fullName: 'acme/app' })).status).toBe(400); // B not connected
  });

  it('webhook deliveries are verified with the org secret and only link issues in that org', async () => {
    const ia = (await as(A, request(app).post('/api/v1/issues')).send({ project: projectA._id, title: 'Checkout fails', severity: 'low' })).body.data.issue;
    const ib = (await as(B, request(app).post('/api/v1/issues')).send({ project: projectB._id, title: 'Other tenant issue', severity: 'low' })).body.data.issue;
    expect(ia.identifier).toBe(ib.identifier); // same key + number in two orgs

    const payload = JSON.stringify({ ref: 'refs/heads/main', repository: { full_name: 'acme/app' }, commits: [{ id: 'abcdef1234', message: `Fix ${ia.identifier}: null cart`, url: 'https://github.com/acme/app/commit/abcdef1' }] });
    const secret = seen.hooks[0].config.secret;
    const sig = `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`;
    const send = (s) => request(app).post('/api/v1/integrations/webhooks/github').set('Content-Type', 'application/json')
      .set('X-GitHub-Event', 'push').set('X-GitHub-Delivery', crypto.randomUUID()).set('X-Hub-Signature-256', s).send(payload);

    expect((await send('sha256=deadbeef')).status).toBe(401);
    const ok = await send(sig);
    expect(ok.status).toBe(200);
    expect(ok.body.data.linkedIssues).toEqual([ia.identifier]);
    expect(await IssueHistory.countDocuments({ issue: ia._id, action: 'git_push_linked' })).toBe(1);
    expect(await IssueHistory.countDocuments({ issue: ib._id, action: 'git_push_linked' })).toBe(0);
    const c = await IntegrationConnection.findOne({ organization: A.org._id, provider: 'github' }).lean();
    expect(c.repos.find((r) => r.fullName === 'acme/app').lastDeliveryAt).toBeTruthy();
  });

  it('unlinks (deleting the hook) and disconnects (revoking the grant)', async () => {
    expect((await as(A, request(app).delete('/api/v1/integrations/github/repos/acme/app'))).status).toBe(200);
    expect(seen.deletedHooks).toEqual([77]);
    expect((await as(A, request(app).delete('/api/v1/integrations/github'))).status).toBe(200);
    expect(seen.revoked).toBe(1);
    expect(await IntegrationConnection.exists({ organization: A.org._id, provider: 'github' })).toBeNull();
  });
});

describe('Slack', () => {
  const hookUrl = () => `${mockBase}/slackhook/T000/B000/XXXX`;

  it('rejects non-Slack webhook URLs and requires admin', async () => {
    expect((await as(A, request(app).put('/api/v1/integrations/slack')).send({ mode: 'webhook', webhookUrl: 'https://evil.example.com/steal' })).status).toBe(400);
    expect((await as(viewer, request(app).put('/api/v1/integrations/slack')).send({ mode: 'webhook', webhookUrl: hookUrl() })).status).toBe(403);
  });

  it('saves an incoming webhook only after Slack accepts a test message, and never returns the secret', async () => {
    const r = await as(A, request(app).put('/api/v1/integrations/slack')).send({ mode: 'webhook', webhookUrl: hookUrl(), events: ['issue_critical', 'lab_job_finished'] });
    expect(r.status).toBe(200);
    expect(r.body.data.testSent).toBe(true);
    expect(seen.slack.at(-1).body.text).toMatch(/connected to Slack/);
    const list = await as(A, request(app).get('/api/v1/integrations'));
    expect(list.body.data.integrations.find((i) => i.id === 'slack').status).toBe('connected');
    expect(JSON.stringify(list.body)).not.toContain('/slackhook/');
  });

  it('posts critical issues (not low ones) for the subscribed event', async () => {
    const before = seen.slack.length;
    const low = (await as(A, request(app).post('/api/v1/issues')).send({ project: projectA._id, title: 'Typo in footer', severity: 'low' })).body.data.issue;
    const crit = (await as(A, request(app).post('/api/v1/issues')).send({ project: projectA._id, title: 'Payments down', severity: 'critical' })).body.data.issue;
    expect(await waitUntil(() => seen.slack.length > before)).toBe(true);
    await new Promise((r) => setTimeout(r, 500));
    const texts = seen.slack.slice(before).map((m) => m.body.text);
    expect(texts.some((t) => t.includes(crit.identifier) && t.includes('Payments down'))).toBe(true);
    expect(texts.some((t) => t.includes(low.identifier))).toBe(false);
    // other orgs (no Slack) send nothing
    const n = seen.slack.length;
    await as(B, request(app).post('/api/v1/issues')).send({ project: projectB._id, title: 'B critical', severity: 'critical' });
    await new Promise((r) => setTimeout(r, 800));
    expect(seen.slack.length).toBe(n);
  });

  it('bot mode posts with the bot token, and a Slack error blocks saving with the reason', async () => {
    slackBotReply = { ok: false, error: 'channel_not_found' };
    const bad = await as(A, request(app).put('/api/v1/integrations/slack')).send({ mode: 'bot', botToken: 'xoxb-1111-2222-abcdefghij', channel: 'C0BAD' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/channel_not_found/);
    const still = await IntegrationConnection.findOne({ organization: A.org._id, provider: 'slack' }).lean();
    expect(still.slack.mode).toBe('webhook'); // unchanged

    slackBotReply = { ok: true };
    const good = await as(A, request(app).put('/api/v1/integrations/slack')).send({ mode: 'bot', botToken: 'xoxb-1111-2222-abcdefghij', channel: 'C0123456' });
    expect(good.status).toBe(200);
    const last = seen.slack.at(-1);
    expect(last.kind).toBe('bot');
    expect(last.auth).toBe('Bearer xoxb-1111-2222-abcdefghij');
    expect(last.body.channel).toBe('C0123456');
    const stored = await IntegrationConnection.findOne({ organization: A.org._id, provider: 'slack' }).select('+slack.botToken +slack.webhookUrl').lean();
    expect(stored.slack.botToken).toMatch(/^enc:v1:/);
    expect(stored.slack.webhookUrl).toBeUndefined();

    expect((await as(A, request(app).post('/api/v1/integrations/slack/test'))).status).toBe(200);
    expect((await as(A, request(app).delete('/api/v1/integrations/slack'))).status).toBe(200);
    expect((await as(A, request(app).post('/api/v1/integrations/slack/test'))).status).toBe(400);
  });
});
