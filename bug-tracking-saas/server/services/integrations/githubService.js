/**
 * GitHub OAuth (OAuth App flow) + repository webhooks.
 *
 *   1. GET  /integrations/github/connect   → signed, expiring, single-use `state` + authorize URL
 *   2. GitHub redirects the browser to      GET /integrations/github/callback?code&state
 *   3. code → access token (server-to-server, client secret never leaves the server), GET /user,
 *      token stored encrypted per organization
 *   4. Link repositories: a webhook (push, pull_request) is created on each repo with a per-org secret,
 *      so deliveries are attributed to the right organization and verified with its own secret.
 *
 * Env: GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, API_PUBLIC_URL (public base URL of this API, used for the
 * OAuth callback and webhook URLs), CLIENT_URL. GITHUB_OAUTH_URL / GITHUB_API_URL exist for GitHub
 * Enterprise and tests.
 */
const crypto = require('crypto');
const { encrypt, decrypt } = require('../lab/credentialVault');

const OAUTH_BASE = () => (process.env.GITHUB_OAUTH_URL || 'https://github.com').replace(/\/$/, '');
const API_BASE = () => (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
const API_PUBLIC_URL = () => (process.env.API_PUBLIC_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/$/, '');
const SCOPES = 'repo admin:repo_hook read:user';
const STATE_TTL_MS = 10 * 60 * 1000;

const isConfigured = () => Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
const callbackUrl = () => `${API_PUBLIC_URL()}/api/v1/integrations/github/callback`;
const webhookUrl = () => `${API_PUBLIC_URL()}/api/v1/integrations/webhooks/github`;
/** GitHub cannot deliver webhooks to localhost / private addresses. */
const webhookPubliclyReachable = () => !/^https?:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(API_PUBLIC_URL());

const stateKey = () => crypto.createHash('sha256').update(`github-oauth-state:${process.env.JWT_ACCESS_SECRET || ''}`).digest();
const usedNonces = new Map(); // nonce -> expiry (single use within this process)
const b64u = (b) => Buffer.from(b).toString('base64url');

const signState = ({ orgId, userId }) => {
  const payload = b64u(JSON.stringify({ o: String(orgId), u: String(userId), n: crypto.randomBytes(16).toString('hex'), e: Date.now() + STATE_TTL_MS }));
  const mac = crypto.createHmac('sha256', stateKey()).update(payload).digest('base64url');
  return `${payload}.${mac}`;
};

/** @returns {{orgId, userId}} or throws */
const verifyState = (state) => {
  const [payload, mac] = String(state || '').split('.');
  if (!payload || !mac) throw new Error('Missing or malformed state');
  const expected = crypto.createHmac('sha256', stateKey()).update(payload).digest('base64url');
  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) throw new Error('Invalid state signature');
  const s = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (!s.e || Date.now() > s.e) throw new Error('The connection request expired. Start again from Integrations.');
  for (const [n, exp] of usedNonces) if (exp < Date.now()) usedNonces.delete(n);
  if (usedNonces.has(s.n)) throw new Error('This connection link was already used');
  usedNonces.set(s.n, s.e);
  return { orgId: s.o, userId: s.u };
};

const authorizeUrl = ({ orgId, userId }) => {
  const q = new URLSearchParams({ client_id: process.env.GITHUB_CLIENT_ID, redirect_uri: callbackUrl(), scope: SCOPES, state: signState({ orgId, userId }), allow_signup: 'false' });
  return `${OAUTH_BASE()}/login/oauth/authorize?${q}`;
};

class GitHubError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const gh = async (token, method, pathname, body) => {
  const res = await fetch(`${API_BASE()}${pathname}`, {
    method,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'MAAC-AI-Bug-Tracking', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const msg = data?.errors?.[0]?.message || data?.message || `GitHub API ${res.status}`;
    throw new GitHubError(res.status === 401 ? 'GitHub rejected the stored token (revoked or expired). Reconnect GitHub.' : msg, res.status);
  }
  return data;
};

const exchangeCode = async (code) => {
  const res = await fetch(`${OAUTH_BASE()}/login/oauth/access_token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'MAAC-AI-Bug-Tracking' },
    body: JSON.stringify({ client_id: process.env.GITHUB_CLIENT_ID, client_secret: process.env.GITHUB_CLIENT_SECRET, code, redirect_uri: callbackUrl() }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error || !data.access_token) throw new GitHubError(data.error_description || data.error || `Token exchange failed (HTTP ${res.status})`, res.status);
  return { accessToken: data.access_token, scope: data.scope || '' };
};

const getUser = (token) => gh(token, 'GET', '/user');
const listRepos = async (token) => {
  const repos = await gh(token, 'GET', '/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member');
  return (repos || []).map((r) => ({ fullName: r.full_name, repoId: r.id, private: r.private, htmlUrl: r.html_url, admin: Boolean(r.permissions?.admin), description: r.description }));
};
const createHook = (token, fullName, secret) => gh(token, 'POST', `/repos/${fullName}/hooks`, {
  name: 'web', active: true, events: ['push', 'pull_request'],
  config: { url: webhookUrl(), content_type: 'json', secret, insecure_ssl: '0' },
});
const deleteHook = (token, fullName, hookId) => gh(token, 'DELETE', `/repos/${fullName}/hooks/${hookId}`);

/** Revoke the OAuth grant on GitHub (best effort). */
const revokeGrant = async (token) => {
  const basic = Buffer.from(`${process.env.GITHUB_CLIENT_ID}:${process.env.GITHUB_CLIENT_SECRET}`).toString('base64');
  await fetch(`${API_BASE()}/applications/${process.env.GITHUB_CLIENT_ID}/grant`, {
    method: 'DELETE', headers: { Authorization: `Basic ${basic}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'MAAC-AI-Bug-Tracking' },
    body: JSON.stringify({ access_token: token }), signal: AbortSignal.timeout(15000),
  }).catch(() => {});
};

const verifySignature = (raw, signature, secret) => {
  if (!signature || !secret || raw == null) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
  return expected.length === String(signature).length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature)));
};

module.exports = {
  isConfigured, authorizeUrl, signState, verifyState, exchangeCode, getUser, listRepos, createHook, deleteHook, revokeGrant,
  verifySignature, callbackUrl, webhookUrl, webhookPubliclyReachable, encrypt, decrypt, GitHubError, SCOPES,
};
