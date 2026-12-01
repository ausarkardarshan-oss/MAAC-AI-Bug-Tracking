/**
 * Slack message sending, per organization.
 *
 * Two ways to connect (Integrations page):
 *   webhook: a Slack Incoming Webhook URL (https://hooks.slack.com/services/…) — simplest, one channel
 *   bot:     a bot token (xoxb-…, scope chat:write) + channel ID — posts via chat.postMessage
 * A server-wide fallback is used when an org has no connection: SLACK_WEBHOOK_URL or SLACK_BOT_TOKEN + SLACK_CHANNEL.
 *
 * Events (chosen per org): issue_created, issue_critical (critical/high only), lab_job_finished, lab_bugs_created.
 * Sending never throws into the caller's request: failures are logged and stored as lastDelivery.
 */
const logger = require('../../utils/logger');
const { encrypt, decrypt } = require('../lab/credentialVault');

const SLACK_API = () => (process.env.SLACK_API_URL || 'https://slack.com/api').replace(/\/$/, '');
const EVENTS = ['issue_created', 'issue_critical', 'lab_job_finished', 'lab_bugs_created'];
const DEFAULT_EVENTS = ['issue_critical', 'lab_job_finished', 'lab_bugs_created'];

/** Only real Slack incoming-webhook URLs (prevents using this as an SSRF proxy). Tests may allow a mock host. */
const isValidWebhookUrl = (u) => {
  try {
    const url = new URL(u);
    if (process.env.SLACK_WEBHOOK_TEST_HOST && url.host === process.env.SLACK_WEBHOOK_TEST_HOST) return true;
    return url.protocol === 'https:' && url.hostname === 'hooks.slack.com' && /^\/services\/[A-Za-z0-9/_-]+$/.test(url.pathname);
  } catch { return false; }
};
const isValidBotToken = (t) => /^xox[bp]-[A-Za-z0-9-]{10,}$/.test(String(t || ''));

const clientUrl = () => (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Deliver one message. @returns {Promise<{ok:boolean, error?:string}>} */
const deliver = async (target, message) => {
  try {
    if (target.mode === 'webhook') {
      const res = await fetch(target.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(message), signal: AbortSignal.timeout(15000) });
      const body = await res.text();
      return res.ok ? { ok: true } : { ok: false, error: `Slack returned HTTP ${res.status}: ${body.slice(0, 200)}` };
    }
    const res = await fetch(`${SLACK_API()}/chat.postMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: `Bearer ${target.botToken}` },
      body: JSON.stringify({ channel: target.channel, ...message }), signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    return data.ok ? { ok: true } : { ok: false, error: `Slack API error: ${data.error || `HTTP ${res.status}`}` };
  } catch (e) {
    return { ok: false, error: `Could not reach Slack: ${e.message}` };
  }
};

/** Resolve where an org's messages go: its own connection, else the server-wide env fallback. */
const resolveTarget = async (orgId) => {
  const IntegrationConnection = require('../../models/IntegrationConnection');
  const conn = await IntegrationConnection.findOne({ organization: orgId, provider: 'slack', status: { $ne: 'disconnected' } })
    .select('+slack.webhookUrl +slack.botToken').lean();
  if (conn?.slack?.mode) {
    try {
      return {
        source: 'org', connId: conn._id, mode: conn.slack.mode, channel: conn.slack.channel, events: conn.slack.events?.length ? conn.slack.events : DEFAULT_EVENTS,
        webhookUrl: conn.slack.webhookUrl ? decrypt(conn.slack.webhookUrl) : undefined, botToken: conn.slack.botToken ? decrypt(conn.slack.botToken) : undefined,
      };
    } catch (e) {
      logger.warn(`Slack credentials for org ${orgId} cannot be decrypted (LAB_CREDENTIALS_KEY changed?) — reconnect Slack`);
      return null;
    }
  }
  if (process.env.SLACK_WEBHOOK_URL && isValidWebhookUrl(process.env.SLACK_WEBHOOK_URL)) return { source: 'env', mode: 'webhook', webhookUrl: process.env.SLACK_WEBHOOK_URL, events: DEFAULT_EVENTS };
  if (process.env.SLACK_BOT_TOKEN && process.env.SLACK_CHANNEL) return { source: 'env', mode: 'bot', botToken: process.env.SLACK_BOT_TOKEN, channel: process.env.SLACK_CHANNEL, events: DEFAULT_EVENTS };
  return null;
};

const recordDelivery = async (target, result) => {
  if (target.source !== 'org') return;
  const IntegrationConnection = require('../../models/IntegrationConnection');
  await IntegrationConnection.updateOne({ _id: target.connId }, { $set: { lastDelivery: { at: new Date(), ok: result.ok, error: result.error?.slice(0, 1000) }, status: result.ok ? 'connected' : 'error' } }).catch(() => {});
};

// ── Message builders (Block Kit + plain-text fallback) ──────────────────────
const SEV_EMOJI = { critical: ':red_circle:', high: ':large_orange_circle:', medium: ':large_yellow_circle:', low: ':white_circle:' };
const builders = {
  issue_created: ({ identifier, title, severity, priority, type, url, reporter }) => ({
    text: `New ${type || 'issue'} ${identifier}: ${title}`,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: `${SEV_EMOJI[severity] || ':small_blue_diamond:'} *<${url}|${esc(identifier)}: ${esc(title)}>*` } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: [type && `Type: *${esc(type)}*`, severity && `Severity: *${esc(severity)}*`, priority && `Priority: *${esc(priority)}*`, reporter && `Reported by ${esc(reporter)}`].filter(Boolean).join('  ·  ') }] },
    ],
  }),
  lab_job_finished: ({ label, status, message, url, passRate, failed }) => ({
    text: `Testing Lab run ${status}: ${label}`,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: `${status === 'completed' ? (failed ? ':warning:' : ':white_check_mark:') : ':x:'} *Testing Lab run ${esc(status)}* — <${url}|${esc(label)}>` } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: `${esc(message)}${passRate != null ? `  ·  Pass rate ${passRate}%` : ''}` }] },
    ],
  }),
  lab_bugs_created: ({ count, label, url, issues = [] }) => ({
    text: `${count} bug(s) created from Testing Lab: ${label}`,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: `:beetle: *${count} bug${count === 1 ? '' : 's'} created* from <${url}|${esc(label)}>` } },
      ...(issues.length ? [{ type: 'section', text: { type: 'mrkdwn', text: issues.slice(0, 10).map((i) => `${SEV_EMOJI[i.severity] || '•'} <${clientUrl()}/issues/${i._id}|${esc(i.identifier)}> ${esc(String(i.title).slice(0, 120))}`).join('\n') } }] : []),
    ],
  }),
};

/**
 * Send an event notification for an org if it has Slack and subscribed to the event.
 * Fire-and-forget safe: never throws.
 * @returns {Promise<{sent:boolean, reason?:string, error?:string}>}
 */
const notifyEvent = async (orgId, event, data) => {
  try {
    const target = await resolveTarget(orgId);
    if (!target) return { sent: false, reason: 'not_configured' };
    const wantsEvent = target.events.includes(event)
      || (event === 'issue_created' && target.events.includes('issue_critical') && ['critical', 'high'].includes(data.severity));
    if (!wantsEvent) return { sent: false, reason: 'event_not_selected' };
    const kind = event === 'issue_critical' ? 'issue_created' : event;
    const result = await deliver(target, builders[kind](data));
    await recordDelivery(target, result);
    if (!result.ok) logger.warn(`Slack delivery failed for org ${orgId} (${event}): ${result.error}`);
    return result.ok ? { sent: true } : { sent: false, error: result.error };
  } catch (e) {
    logger.warn(`Slack notify error: ${e.message}`);
    return { sent: false, error: e.message };
  }
};

/** Send a test message with explicit (not yet saved) or stored settings. */
const sendTest = async (target, orgName) => deliver(target, {
  text: `MAAC AI Bug Tracking is connected to Slack for ${orgName}.`,
  blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `:white_check_mark: *MAAC AI Bug Tracking is connected* for *${esc(orgName)}*. Notifications will appear here.` } }],
});

module.exports = { notifyEvent, sendTest, deliver, resolveTarget, isValidWebhookUrl, isValidBotToken, EVENTS, DEFAULT_EVENTS, encrypt, decrypt, builders };
