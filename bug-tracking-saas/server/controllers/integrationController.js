const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const AuditEvent = require('../models/AuditEvent');
const Issue = require('../models/Issue');
const IssueHistory = require('../models/IssueHistory');
const Organization = require('../models/Organization');
const IntegrationConnection = require('../models/IntegrationConnection');
const github = require('../services/integrations/githubService');
const slack = require('../services/integrations/slackService');
const logger = require('../utils/logger');
const { AppError, successResponse } = require('../utils/response');

const clientUrl = () => (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
const audit = (req, type, metadata = {}, orgId = req.orgId, actor = req.userId) => AuditEvent.create({
  eventId: uuidv4(), organization: orgId, actor, actorRole: req.orgRole, type, aggregateType: 'Integration',
  aggregateId: String(orgId), action: type.split('.').pop(), metadata, ipAddress: req.ip, requestId: req.id,
}).catch(() => {});

const publicGithub = (c) => (c ? {
  status: c.status, connectedAt: c.connectedAt, account: c.account, scope: c.scope,
  repos: (c.repos || []).map((r) => ({ fullName: r.fullName, private: r.private, htmlUrl: r.htmlUrl, webhookActive: Boolean(r.hookId), hookError: r.hookError, lastDeliveryAt: r.lastDeliveryAt, linkedAt: r.linkedAt })),
} : null);
const publicSlack = (c) => (c?.slack?.mode ? {
  status: c.status, connectedAt: c.connectedAt, mode: c.slack.mode, channel: c.slack.channel, events: c.slack.events?.length ? c.slack.events : slack.DEFAULT_EVENTS,
  lastDelivery: c.lastDelivery,
} : null);

// GET /api/v1/integrations
exports.getIntegrations = async (req, res) => {
  const [gh, sl] = await Promise.all([
    IntegrationConnection.findOne({ organization: req.orgId, provider: 'github', status: { $ne: 'disconnected' } }).lean(),
    IntegrationConnection.findOne({ organization: req.orgId, provider: 'slack', status: { $ne: 'disconnected' } }).lean(),
  ]);
  const slackEnvFallback = Boolean((process.env.SLACK_WEBHOOK_URL && slack.isValidWebhookUrl(process.env.SLACK_WEBHOOK_URL)) || (process.env.SLACK_BOT_TOKEN && process.env.SLACK_CHANNEL));
  const emailConfigured = Boolean((process.env.SMTP_USER || process.env.EMAIL_USER) && (process.env.SMTP_PASSWORD || process.env.EMAIL_PASSWORD));

  return successResponse(res, {
    integrations: [
      {
        id: 'github', name: 'GitHub', type: 'vcs',
        status: gh ? (gh.status === 'error' ? 'error' : 'connected') : github.isConfigured() ? 'available' : 'not_configured',
        description: 'Connect with GitHub, pick repositories, and commits / pull requests that mention an issue key (e.g. WEB-12) are linked to that issue.',
        supportedEvents: ['push', 'pull_request'],
        hasCredentials: github.isConfigured(),
        webhookConfigured: Boolean(process.env.GITHUB_WEBHOOK_SECRET),
        webhookUrl: github.webhookUrl(), webhookPubliclyReachable: github.webhookPubliclyReachable(), callbackUrl: github.callbackUrl(),
        connection: publicGithub(gh),
      },
      {
        id: 'email', name: 'Email Notifications', type: 'notification',
        status: emailConfigured ? 'active' : 'not_configured',
        description: 'Transactional emails for invitations, assignments, mentions and Testing Lab reports.',
        hasCredentials: emailConfigured,
      },
      {
        id: 'slack', name: 'Slack', type: 'chat',
        status: sl?.slack?.mode ? (sl.status === 'error' ? 'error' : 'connected') : slackEnvFallback ? 'server_default' : 'available',
        description: 'Post new issues, critical bugs and Testing Lab results to a Slack channel.',
        hasCredentials: true, events: slack.EVENTS, serverDefault: slackEnvFallback,
        connection: publicSlack(sl),
      },
      {
        id: 'webhooks', name: 'Custom Webhooks', type: 'api', status: 'ready',
        description: 'Publish domain events to external HTTPS endpoints with HMAC signatures.', hasCredentials: true,
      },
    ],
  });
};

// ─── GitHub OAuth ────────────────────────────────────────────────────────────
// GET /integrations/github/connect → { url }
exports.githubConnect = async (req, res) => {
  if (!github.isConfigured()) throw new AppError('GitHub is not configured on this server. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET (a GitHub OAuth App) and restart the API.', 503, 'GITHUB_NOT_CONFIGURED');
  return successResponse(res, { url: github.authorizeUrl({ orgId: req.orgId, userId: req.userId }), callbackUrl: github.callbackUrl() });
};

// GET /integrations/github/callback?code&state (browser redirect from GitHub; no bearer token)
exports.githubCallback = async (req, res) => {
  const back = (params) => res.redirect(302, `${clientUrl()}/integrations?${new URLSearchParams(params)}`);
  if (req.query.error) return back({ github: 'error', message: String(req.query.error_description || req.query.error).slice(0, 200) });
  let st;
  try { st = github.verifyState(req.query.state); } catch (e) { return back({ github: 'error', message: e.message }); }
  if (!req.query.code) return back({ github: 'error', message: 'GitHub did not return an authorization code' });
  try {
    const Membership = require('../models/Membership');
    const m = await Membership.findOne({ organization: st.orgId, user: st.userId, status: 'active' }).lean();
    if (!m || !['org_owner', 'org_admin'].includes(m.role)) return back({ github: 'error', message: 'Only organization owners and admins can connect GitHub' });

    const { accessToken, scope } = await github.exchangeCode(String(req.query.code));
    const user = await github.getUser(accessToken);
    const prev = await IntegrationConnection.findOne({ organization: st.orgId, provider: 'github' }).select('+webhookSecret').lean();
    const webhookSecret = prev?.webhookSecret || github.encrypt(crypto.randomBytes(32).toString('hex'));
    await IntegrationConnection.findOneAndUpdate(
      { organization: st.orgId, provider: 'github' },
      { $set: {
        status: 'connected', connectedBy: st.userId, connectedAt: new Date(), accessToken: github.encrypt(accessToken), scope, webhookSecret,
        account: { id: user.id, login: user.login, name: user.name, avatarUrl: user.avatar_url, htmlUrl: user.html_url },
      } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    await audit(req, 'integration.github.connected', { login: user.login, scope }, st.orgId, st.userId);
    return back({ github: 'connected' });
  } catch (e) {
    logger.warn(`GitHub OAuth callback failed: ${e.message}`);
    return back({ github: 'error', message: String(e.message).slice(0, 200) });
  }
};

const loadGithub = async (orgId) => {
  const c = await IntegrationConnection.findOne({ organization: orgId, provider: 'github', status: { $ne: 'disconnected' } }).select('+accessToken +webhookSecret');
  if (!c || !c.accessToken) throw new AppError('GitHub is not connected for this organization', 400, 'GITHUB_NOT_CONNECTED');
  let token;
  try { token = github.decrypt(c.accessToken); } catch { throw new AppError('The stored GitHub token cannot be read (encryption key changed). Disconnect and connect GitHub again.', 409, 'GITHUB_RECONNECT'); }
  return { conn: c, token };
};
const ghFail = (e) => (e instanceof AppError ? e : new AppError(e.message, e.status === 401 ? 409 : 502, e.status === 401 ? 'GITHUB_RECONNECT' : 'GITHUB_API_ERROR'));

// GET /integrations/github/repos
exports.githubRepos = async (req, res) => {
  const { conn, token } = await loadGithub(req.orgId);
  let repos;
  try { repos = await github.listRepos(token); } catch (e) { throw ghFail(e); }
  const linked = new Set((conn.repos || []).map((r) => r.fullName));
  return successResponse(res, { repos: repos.map((r) => ({ ...r, linked: linked.has(r.fullName) })) });
};

// POST /integrations/github/repos { fullName }
exports.githubLinkRepo = async (req, res) => {
  const fullName = String(req.body?.fullName || '').trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(fullName)) throw new AppError('fullName must look like owner/repo', 400, 'VALIDATION_ERROR');
  const { conn, token } = await loadGithub(req.orgId);
  if ((conn.repos || []).some((r) => r.fullName === fullName)) throw new AppError('Repository is already linked', 409, 'ALREADY_LINKED');
  const taken = await IntegrationConnection.exists({ provider: 'github', 'repos.fullName': fullName, organization: { $ne: req.orgId } });
  if (taken) throw new AppError('This repository is already linked to another organization', 409, 'REPO_LINKED_ELSEWHERE');
  let repos;
  try { repos = await github.listRepos(token); } catch (e) { throw ghFail(e); }
  const repo = repos.find((r) => r.fullName.toLowerCase() === fullName.toLowerCase());
  if (!repo) throw new AppError('Repository not found or not accessible with this GitHub connection', 404, 'NOT_FOUND');

  const entry = { fullName: repo.fullName, repoId: repo.repoId, private: repo.private, htmlUrl: repo.htmlUrl, linkedAt: new Date() };
  if (!github.webhookPubliclyReachable()) {
    entry.hookError = `Webhook not created: GitHub cannot reach ${github.webhookUrl()}. Set API_PUBLIC_URL to a public HTTPS address (e.g. your domain or a tunnel) and link again.`;
  } else if (!repo.admin) {
    entry.hookError = 'Webhook not created: your GitHub account needs admin access to this repository.';
  } else {
    try {
      const hook = await github.createHook(token, repo.fullName, github.decrypt(conn.webhookSecret));
      entry.hookId = hook.id;
    } catch (e) {
      entry.hookError = `Webhook not created: ${e.message}`.slice(0, 1000);
    }
  }
  await IntegrationConnection.updateOne({ _id: conn._id }, { $push: { repos: entry } });
  await audit(req, 'integration.github.repo_linked', { fullName: repo.fullName, webhook: Boolean(entry.hookId) });
  return successResponse(res, { repo: { ...entry, webhookActive: Boolean(entry.hookId) } }, 201);
};

// DELETE /integrations/github/repos/:owner/:repo
exports.githubUnlinkRepo = async (req, res) => {
  const fullName = `${req.params.owner}/${req.params.repo}`;
  const { conn, token } = await loadGithub(req.orgId);
  const entry = (conn.repos || []).find((r) => r.fullName === fullName);
  if (!entry) throw new AppError('Repository is not linked', 404, 'NOT_FOUND');
  if (entry.hookId) await github.deleteHook(token, fullName, entry.hookId).catch((e) => logger.warn(`GitHub hook delete failed: ${e.message}`));
  await IntegrationConnection.updateOne({ _id: conn._id }, { $pull: { repos: { fullName } } });
  await audit(req, 'integration.github.repo_unlinked', { fullName });
  return successResponse(res, { unlinked: fullName });
};

// DELETE /integrations/github
exports.githubDisconnect = async (req, res) => {
  const conn = await IntegrationConnection.findOne({ organization: req.orgId, provider: 'github' }).select('+accessToken');
  if (!conn) return successResponse(res, { disconnected: true });
  let token = null;
  try { token = conn.accessToken ? github.decrypt(conn.accessToken) : null; } catch { token = null; }
  if (token) {
    for (const r of conn.repos || []) if (r.hookId) await github.deleteHook(token, r.fullName, r.hookId).catch(() => {});
    if (github.isConfigured()) await github.revokeGrant(token);
  }
  await IntegrationConnection.deleteOne({ _id: conn._id });
  await audit(req, 'integration.github.disconnected', { login: conn.account?.login });
  return successResponse(res, { disconnected: true });
};

// ─── Slack ───────────────────────────────────────────────────────────────────
// PUT /integrations/slack { mode, webhookUrl? , botToken?, channel?, events? }
// A test message is sent first; settings are saved only if Slack accepts it.
exports.slackSave = async (req, res) => {
  const b = req.body || {};
  const existing = await IntegrationConnection.findOne({ organization: req.orgId, provider: 'slack' }).select('+slack.webhookUrl +slack.botToken');
  const mode = b.mode || existing?.slack?.mode;
  if (!['webhook', 'bot'].includes(mode)) throw new AppError('mode must be "webhook" or "bot"', 400, 'VALIDATION_ERROR');
  const events = Array.isArray(b.events) ? [...new Set(b.events)].filter((e) => slack.EVENTS.includes(e)) : (existing?.slack?.events?.length ? existing.slack.events : slack.DEFAULT_EVENTS);
  if (!events.length) throw new AppError('Select at least one event', 400, 'VALIDATION_ERROR');

  const target = { mode };
  let credsChanged = false;
  if (mode === 'webhook') {
    if (b.webhookUrl) {
      if (!slack.isValidWebhookUrl(b.webhookUrl)) throw new AppError('Enter a Slack Incoming Webhook URL (https://hooks.slack.com/services/…)', 400, 'VALIDATION_ERROR');
      target.webhookUrl = b.webhookUrl; credsChanged = true;
    } else if (existing?.slack?.mode === 'webhook' && existing.slack.webhookUrl) {
      target.webhookUrl = slack.decrypt(existing.slack.webhookUrl);
    } else throw new AppError('Webhook URL is required', 400, 'VALIDATION_ERROR');
  } else {
    const channel = String(b.channel || existing?.slack?.channel || '').trim();
    if (!/^[#@]?[\w.-]{1,80}$/.test(channel)) throw new AppError('Channel ID (e.g. C0123456789) or #channel-name is required', 400, 'VALIDATION_ERROR');
    target.channel = channel;
    if (b.botToken) {
      if (!slack.isValidBotToken(b.botToken)) throw new AppError('Bot token must start with xoxb-', 400, 'VALIDATION_ERROR');
      target.botToken = b.botToken; credsChanged = true;
    } else if (existing?.slack?.mode === 'bot' && existing.slack.botToken) {
      target.botToken = slack.decrypt(existing.slack.botToken);
    } else throw new AppError('Bot token is required', 400, 'VALIDATION_ERROR');
    if (target.channel !== existing?.slack?.channel) credsChanged = true;
  }

  if (credsChanged || !existing) {
    const org = await Organization.findById(req.orgId).select('name').lean();
    const test = await slack.sendTest(target, org?.name || 'your organization');
    if (!test.ok) throw new AppError(`Slack did not accept the test message: ${test.error}`, 400, 'SLACK_TEST_FAILED');
  }
  const $set = {
    status: 'connected', connectedBy: req.userId, connectedAt: existing?.connectedAt || new Date(), 'slack.mode': mode, 'slack.events': events,
    ...(credsChanged || !existing ? { lastDelivery: { at: new Date(), ok: true } } : {}),
  };
  const $unset = {};
  if (mode === 'webhook') {
    $set['slack.webhookUrl'] = slack.encrypt(target.webhookUrl);
    Object.assign($unset, { 'slack.botToken': '', 'slack.channel': '' });
  } else {
    $set['slack.botToken'] = slack.encrypt(target.botToken);
    $set['slack.channel'] = target.channel;
    $unset['slack.webhookUrl'] = '';
  }
  await IntegrationConnection.findOneAndUpdate({ organization: req.orgId, provider: 'slack' }, { $set, $unset }, { upsert: true, new: true, setDefaultsOnInsert: true });
  await audit(req, 'integration.slack.saved', { mode, events, channel: target.channel });
  const fresh = await IntegrationConnection.findOne({ organization: req.orgId, provider: 'slack' }).lean();
  return successResponse(res, { slack: publicSlack(fresh), testSent: credsChanged || !existing });
};

// POST /integrations/slack/test
exports.slackTest = async (req, res) => {
  const target = await slack.resolveTarget(req.orgId);
  if (!target) throw new AppError('Slack is not connected', 400, 'SLACK_NOT_CONNECTED');
  const org = await Organization.findById(req.orgId).select('name').lean();
  const r = await slack.sendTest(target, org?.name || 'your organization');
  if (target.source === 'org') await IntegrationConnection.updateOne({ _id: target.connId }, { $set: { lastDelivery: { at: new Date(), ok: r.ok, error: r.error }, status: r.ok ? 'connected' : 'error' } });
  if (!r.ok) throw new AppError(r.error, 502, 'SLACK_TEST_FAILED');
  return successResponse(res, { sent: true, source: target.source });
};

// DELETE /integrations/slack
exports.slackDisconnect = async (req, res) => {
  await IntegrationConnection.deleteOne({ organization: req.orgId, provider: 'slack' });
  await audit(req, 'integration.slack.disconnected');
  return successResponse(res, { disconnected: true });
};

// ─── GitHub webhook ──────────────────────────────────────────────────────────
// Extract issue identifiers from commit message / PR title/body (e.g. CLOUD-001, WEB-002)
function extractIssueKeys(text) {
  if (!text) return [];
  const matches = text.match(/\b([A-Z][A-Z0-9]{1,8}-\d{1,6})\b/g) || [];
  return [...new Set(matches)];
}

// POST /api/v1/integrations/webhooks/github
exports.handleGitHubWebhook = async (req, res) => {
  const event = req.headers['x-github-event'];
  const deliveryId = req.headers['x-github-delivery'];
  const signature = req.headers['x-hub-signature-256'];
  if (!event) throw new AppError('Missing GitHub event header', 400, 'INVALID_WEBHOOK');
  const rawBody = req.rawBody ?? JSON.stringify(req.body);
  const payload = req.body || {};
  const repoName = payload.repository?.full_name;

  // 1. Repos linked through "Connect GitHub": verified with that org's own secret, issues scoped to that org
  let orgScope = null;
  let connectedBy = null; // history entries are attributed to the user who connected GitHub (fallback: the issue's reporter)
  let verified = false;
  if (repoName) {
    const conns = await IntegrationConnection.find({ provider: 'github', 'repos.fullName': repoName }).select('+webhookSecret organization connectedBy').lean();
    for (const c of conns) {
      let secret = null;
      try { secret = c.webhookSecret ? github.decrypt(c.webhookSecret) : null; } catch { secret = null; }
      if (secret && github.verifySignature(rawBody, signature, secret)) {
        orgScope = c.organization; connectedBy = c.connectedBy; verified = true;
        await IntegrationConnection.updateOne({ _id: c._id, 'repos.fullName': repoName }, { $set: { 'repos.$.lastDeliveryAt': new Date() } });
        break;
      }
    }
    if (!verified && conns.length && !process.env.GITHUB_WEBHOOK_SECRET) {
      return res.status(401).json({ error: { code: 'INVALID_SIGNATURE', message: 'GitHub webhook signature verification failed' } });
    }
  }
  // 2. Manually configured webhook with the server-wide secret (original behaviour)
  if (!verified) {
    const webhookSecret = process.env.GITHUB_WEBHOOK_SECRET;
    if (webhookSecret) {
      if (!github.verifySignature(rawBody, signature, webhookSecret)) {
        return res.status(401).json({ error: { code: 'INVALID_SIGNATURE', message: 'GitHub webhook signature verification failed' } });
      }
    } else {
      logger.warn('GITHUB_WEBHOOK_SECRET not set — unsigned GitHub webhook accepted. Connect GitHub from Integrations (per-org secrets) or set GITHUB_WEBHOOK_SECRET.');
    }
  }

  if (event === 'ping') return successResponse(res, { received: true, event, organizationMatched: Boolean(orgScope) });

  let issueKeysFound = [];
  const scope = orgScope ? { organization: orgScope } : {};
  try {
    if (event === 'push') {
      const commits = payload.commits || [];
      issueKeysFound = extractIssueKeys(commits.map((c) => `${c.message} ${c.url}`).join(' '));
      if (issueKeysFound.length > 0) {
        const issues = await Issue.find({ ...scope, identifier: { $in: issueKeysFound }, deletedAt: null }).select('_id identifier organization reporter');
        for (const issue of issues) {
          const commitRefs = commits
            .filter((c) => extractIssueKeys(c.message).includes(issue.identifier))
            .map((c) => ({ sha: c.id?.substring(0, 8), message: c.message.substring(0, 100), url: c.url }));
          await IssueHistory.create({
            organization: issue.organization, issue: issue._id, actor: connectedBy || issue.reporter, action: 'git_push_linked',
            metadata: { deliveryId, repository: repoName, branch: payload.ref?.replace('refs/heads/', ''), commits: commitRefs },
          });
        }
      }
    } else if (event === 'pull_request') {
      const pr = payload.pull_request || {};
      issueKeysFound = extractIssueKeys(`${pr.title || ''} ${pr.body || ''}`);
      if (issueKeysFound.length > 0) {
        const issues = await Issue.find({ ...scope, identifier: { $in: issueKeysFound }, deletedAt: null }).select('_id identifier organization reporter');
        for (const issue of issues) {
          await IssueHistory.create({
            organization: issue.organization, issue: issue._id, actor: connectedBy || issue.reporter, action: 'pull_request_linked',
            metadata: { deliveryId, prNumber: pr.number, prTitle: pr.title?.substring(0, 200), prUrl: pr.html_url, prState: pr.state, prAction: payload.action, repository: repoName },
          });
        }
      }
    }
  } catch (err) {
    logger.error(`GitHub webhook processing error: ${err.message}`, { event, deliveryId });
  }

  await AuditEvent.create({
    eventId: uuidv4(), ...(orgScope ? { organization: orgScope } : {}), type: `github.webhook.${event}`, aggregateType: 'Integration',
    aggregateId: deliveryId || 'unknown', action: 'webhook_received', metadata: { event, deliveryId, issueKeysFound, repository: repoName, organizationMatched: Boolean(orgScope) },
  });

  return successResponse(res, { received: true, event, linkedIssues: issueKeysFound });
};
