/**
 * "Send Bug Report Email" for a testing run.
 *
 * Recipient modes (combinable):
 *   assigned          every developer assigned to a bug of this run — each receives an Excel of THEIR bugs
 *   project_managers  active members with role project_manager (+ project owner)
 *   qa_team           active members with role qa_lead
 *   custom            explicit addresses — must belong to active org members unless
 *                     LAB_ALLOW_EXTERNAL_REPORT_RECIPIENTS=true (prevents leaking reports outside the tenant)
 *
 * Only ever triggered by an explicit user action. One TestingEmailHistory row per recipient with the
 * provider's real outcome: sent | failed (with error) | skipped (SMTP not configured).
 */
const validator = require('validator');
const crypto = require('crypto');
const Membership = require('../../models/Membership');
const Project = require('../../models/Project');
const Issue = require('../../models/Issue');
const { TestingJob, TestingEmailHistory } = require('../../models/TestingLab');
const { sendEmail, isEmailConfigured } = require('../emailService');
const { exportBugsWorkbook } = require('./excelExportService');
const { AppError } = require('../../utils/response');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MAX_RECIPIENTS = 25;

const resolveRecipients = async ({ orgId, job, modes = [], custom = [] }) => {
  const out = new Map(); // email -> { email, name, userId, assigneeFilter }
  const add = (u, extra = {}) => { if (u?.email) out.set(u.email.toLowerCase(), { email: u.email.toLowerCase(), name: `${u.firstName || ''} ${u.lastName || ''}`.trim(), userId: u._id, ...extra }); };
  const members = await Membership.find({ organization: orgId, status: 'active' }).populate('user', 'firstName lastName email isActive').lean();
  const active = members.filter((m) => m.user && m.user.isActive !== false);

  if (modes.includes('assigned')) {
    const bugs = await Issue.find({ _id: { $in: job.detectedBugs || [] }, organization: orgId, assignee: { $ne: null } }).select('assignee').populate('assignee', 'firstName lastName email').lean();
    for (const b of bugs) add(b.assignee, { assigneeFilter: String(b.assignee._id) });
  }
  if (modes.includes('project_managers')) {
    active.filter((m) => m.role === 'project_manager').forEach((m) => add(m.user));
    const p = await Project.findById(job.project).populate('owner', 'firstName lastName email').lean();
    if (p?.owner) add(p.owner);
  }
  if (modes.includes('qa_team')) active.filter((m) => m.role === 'qa_lead').forEach((m) => add(m.user));
  if (custom.length) {
    const allowExternal = process.env.LAB_ALLOW_EXTERNAL_REPORT_RECIPIENTS === 'true';
    const byEmail = Object.fromEntries(active.map((m) => [m.user.email.toLowerCase(), m.user]));
    for (const raw of custom) {
      const e = String(raw || '').trim().toLowerCase();
      if (!validator.isEmail(e)) throw new AppError(`Invalid email address: ${String(raw).slice(0, 100)}`, 400, 'INVALID_EMAIL');
      if (byEmail[e]) add(byEmail[e]);
      else if (allowExternal) out.set(e, { email: e, name: '' });
      else throw new AppError(`${e} is not an active member of this organization. External recipients are disabled.`, 400, 'RECIPIENT_NOT_MEMBER');
    }
  }
  if (out.size > MAX_RECIPIENTS) throw new AppError(`Too many recipients (max ${MAX_RECIPIENTS})`, 400, 'TOO_MANY_RECIPIENTS');
  return [...out.values()];
};

const buildEmail = ({ job, projectName, bugs, recipient, reportId }) => {
  const label = job.testingProjectName || job.websiteName || job.projectDisplayName || job.targetUrl || 'Testing run';
  const count = (sev) => bugs.filter((b) => b.severity === sev).length;
  const assigned = bugs.filter((b) => b.assignee).length;
  const link = `${(process.env.CLIENT_URL || '').replace(/\/$/, '')}/lab/jobs/${job._id}`;
  const subject = `[MAAC AI] Bug report — ${label} (${bugs.length} bug${bugs.length === 1 ? '' : 's'})`.slice(0, 480);
  const rows = bugs.slice(0, 30).map((b) => `<tr><td style="padding:4px 8px;border-bottom:1px solid #e5e7eb">${esc(b.identifier)}</td><td style="padding:4px 8px;border-bottom:1px solid #e5e7eb">${esc(b.title)}</td><td style="padding:4px 8px;border-bottom:1px solid #e5e7eb">${esc(b.severity)}</td><td style="padding:4px 8px;border-bottom:1px solid #e5e7eb">${esc(b.status)}</td></tr>`).join('');
  const html = `<div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;color:#111827">
  <h2 style="color:#4f46e5;margin-bottom:4px">Testing Lab bug report</h2>
  <p style="margin-top:0;color:#6b7280">${esc(projectName)} · ${esc(label)}</p>
  ${recipient.name ? `<p>Hi ${esc(recipient.name)},</p>` : ''}
  <p>${recipient.assigneeFilter ? 'Here are the bugs from this testing run that are assigned to you.' : 'Here is the bug report for this testing run.'}</p>
  <table style="border-collapse:collapse;margin:12px 0"><tbody>
    <tr><td style="padding:2px 12px 2px 0">Target</td><td><b>${esc(job.targetUrl || job.zipFileName || '')}</b></td></tr>
    <tr><td style="padding:2px 12px 2px 0">Tests executed</td><td><b>${job.totalTests}</b> (passed ${job.passedTests}, failed ${job.failedTests}, blocked ${job.blockedTests})</td></tr>
    <tr><td style="padding:2px 12px 2px 0">Total bugs</td><td><b>${bugs.length}</b></td></tr>
    <tr><td style="padding:2px 12px 2px 0">Critical / High</td><td><b style="color:#dc2626">${count('critical')}</b> / <b style="color:#ea580c">${count('high')}</b></td></tr>
    <tr><td style="padding:2px 12px 2px 0">Assigned</td><td><b>${assigned}</b></td></tr>
  </tbody></table>
  ${rows ? `<table style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr style="background:#eef2ff;text-align:left"><th style="padding:4px 8px">ID</th><th style="padding:4px 8px">Title</th><th style="padding:4px 8px">Severity</th><th style="padding:4px 8px">Status</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>No bugs.</p>'}
  ${bugs.length > 30 ? `<p style="color:#6b7280">…and ${bugs.length - 30} more in the attached spreadsheet.</p>` : ''}
  ${job.aiSummary?.summary ? `<p style="background:#f5f3ff;padding:10px;border-radius:6px"><b>AI summary (AI-generated, unverified):</b> ${esc(job.aiSummary.summary).slice(0, 1500)}</p>` : ''}
  ${link.startsWith('http') ? `<p><a href="${esc(link)}" style="background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block">Open testing report</a></p>` : ''}
  <p style="color:#9ca3af;font-size:12px">Report ${esc(reportId)} · sent from MAAC AI Testing Lab</p></div>`;
  const text = `Testing Lab bug report — ${label}\nTarget: ${job.targetUrl || job.zipFileName || ''}\nTests: ${job.totalTests} (passed ${job.passedTests}, failed ${job.failedTests})\nBugs: ${bugs.length} (critical ${count('critical')}, high ${count('high')}, assigned ${assigned})\n${link}\nReport ${reportId}`;
  return { subject, html, text };
};

/**
 * @returns {Promise<{reportId, results: Array<{email, status, errorMessage?}>}>}
 */
const sendJobReport = async ({ orgId, jobId, userId, modes = [], custom = [], includeExcel = true }) => {
  const job = await TestingJob.findOne({ _id: jobId, organization: orgId }).populate('project', 'name key').lean();
  if (!job) throw new AppError('Testing job not found', 404, 'NOT_FOUND');
  if (!modes.length && !custom.length) throw new AppError('Choose at least one recipient group or address', 400, 'VALIDATION_ERROR');
  const recipients = await resolveRecipients({ orgId, job, modes, custom });
  if (!recipients.length) throw new AppError('No recipients matched the selected groups (e.g. no bugs are assigned yet)', 400, 'NO_RECIPIENTS');

  const reportId = `RPT-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const configured = isEmailConfigured();
  const allBugs = await Issue.find({ _id: { $in: job.detectedBugs || [] }, organization: orgId, deletedAt: null }).select('identifier title severity status assignee').lean();
  const results = [];
  const fullWorkbook = includeExcel ? await exportBugsWorkbook(orgId, { job: jobId }) : null;

  for (const r of recipients) {
    const bugs = r.assigneeFilter ? allBugs.filter((b) => String(b.assignee) === r.assigneeFilter) : allBugs;
    const { subject, html, text } = buildEmail({ job, projectName: job.project?.name || '', bugs, recipient: r, reportId });
    let attachment = null;
    if (includeExcel) {
      const wb = r.assigneeFilter ? await exportBugsWorkbook(orgId, { job: jobId, assignee: r.assigneeFilter }) : fullWorkbook;
      attachment = { filename: wb.fileName, content: wb.buffer, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    }
    const base = { organization: orgId, project: job.project?._id, job: jobId, recipients: [r.email], subject, reportFile: attachment?.filename || reportId, bugCount: bugs.length, sentBy: userId };
    if (!configured) {
      await TestingEmailHistory.create({ ...base, status: 'skipped', errorMessage: 'SMTP is not configured (set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM). Nothing was sent.' });
      results.push({ email: r.email, status: 'skipped', errorMessage: 'SMTP not configured' });
      continue;
    }
    try {
      const info = await sendEmail({ to: r.email, subject, html, text, attachments: attachment ? [attachment] : undefined });
      if (info?.skipped) throw new Error('Email transport unavailable');
      const rejected = (info.rejected || []).length > 0;
      await TestingEmailHistory.create({ ...base, status: rejected ? 'failed' : 'sent', providerMessageId: info.messageId, errorMessage: rejected ? `Rejected by provider: ${info.rejected.join(', ')}` : undefined });
      results.push({ email: r.email, status: rejected ? 'failed' : 'sent', errorMessage: rejected ? 'Rejected by provider' : undefined });
    } catch (e) {
      const msg = String(e.message || 'Send failed').replace(/(pass(word)?|auth)[^\s]*/gi, '[redacted]').slice(0, 1000);
      await TestingEmailHistory.create({ ...base, status: 'failed', errorMessage: msg });
      results.push({ email: r.email, status: 'failed', errorMessage: msg });
    }
  }
  return { reportId, results, smtpConfigured: configured };
};

module.exports = { sendJobReport, resolveRecipients, buildEmail, _internal: { esc } };
