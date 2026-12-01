/**
 * Automated Bug Detection Service
 *
 * - detectBugsFromChecks(): turn REAL failed/warning checks into bug payloads (no DB writes)
 * - findDuplicateCandidates(): computed similarity against existing issues (no fixed scores)
 * - createBugIssues(): create Issues (existing model) with evidence, screenshot attachment, history,
 *   audit and assignment notification
 *
 * Only checks with status failed/warning become bug candidates. needs_review / blocked / not_tested
 * results are never turned into bugs automatically. AI analysis is appended, clearly labelled as an
 * unverified suggestion.
 */
const crypto = require('crypto');
const Issue = require('../models/Issue');
const Project = require('../models/Project');
const IssueHistory = require('../models/IssueHistory');
const AuditEvent = require('../models/AuditEvent');
const Notification = require('../models/Notification');
const Attachment = require('../models/Attachment');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');

const severityMap = { critical: 'critical', high: 'high', medium: 'medium', low: 'low', info: 'informational', warning: 'low' };
const priorityFor = (sev) => ({ critical: 'urgent', high: 'high', medium: 'medium', low: 'low', informational: 'low' }[sev] || 'medium');

// Category per check type when the check itself has none (spec categories)
const CATEGORY_BY_TYPE = {
  page_load: 'Functional', http_status: 'Functional', broken_link: 'Functional', js_error: 'Runtime', console_error: 'Runtime',
  network_error: 'API', form_validation: 'Functional', element_missing: 'UI', element_interaction: 'Functional', page_content: 'UI',
  asset_load: 'UI', redirect: 'Functional', responsive: 'UI', accessibility: 'Accessibility', security_header: 'Security',
  security_scan: 'Security', auth_login: 'Functional', ai_scenario: 'Functional', performance: 'Performance', load_test: 'Performance',
  api_check: 'API', static_analysis: 'Code Quality', lint: 'Code Quality', type_check: 'Code Quality', build_check: 'Build',
  dependency_audit: 'Security', test_script: 'Functional', visual_regression: 'UI', custom: 'Functional',
};
const NOT_BUGS = new Set(['screenshot']);

/** Stable signature of an error: strip numbers, ids, quotes and URLs so the same defect matches across runs. */
const errorSignature = (check) => {
  const raw = [check.checkType, check.name, check.errorMessage || check.actualResult || ''].join('|').toLowerCase();
  const norm = raw
    .replace(/https?:\/\/[^\s"')]+/g, (u) => { try { return new URL(u).pathname; } catch { return 'url'; } })
    .replace(/\b[0-9a-f]{8,}\b/g, 'id').replace(/\d+/g, 'n').replace(/["'`]/g, '').replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha1').update(norm).digest('hex').slice(0, 16);
};

const fmtList = (title, arr, n = 10) => (arr && arr.length ? ['', `**${title}:**`, '```', ...arr.slice(0, n), '```'] : []);

const detectBugsFromChecks = (checks, jobMeta) => {
  const bugs = [];
  for (const check of checks) {
    if (!['failed', 'warning'].includes(check.status)) continue;
    if (NOT_BUGS.has(check.checkType)) continue;
    const severity = severityMap[check.severity] || 'medium';
    const category = check.category || CATEGORY_BY_TYPE[check.checkType] || 'Functional';
    const sig = errorSignature(check);
    bugs.push({
      checkId: check._id ? check._id.toString() : undefined,
      title: generateBugTitle(check, jobMeta),
      description: generateBugDescription(check, jobMeta, category, sig),
      category, severity, priority: priorityFor(severity),
      checkType: check.checkType, checkName: check.name,
      errorMessage: check.errorMessage || null, stackTrace: check.stackTrace || null,
      screenshotArtifact: check.screenshotArtifact ? String(check.screenshotArtifact) : null,
      sourceFile: check.sourceFile || null, sourceLine: check.sourceLine || null,
      url: check.url || jobMeta.targetUrl || null, module: check.module || null,
      element: check.element?.name || check.element?.selector || null,
      environment: jobMeta.targetEnvironment || 'production', browser: jobMeta.browser || 'chromium',
      stepsToReproduce: generateStepsToReproduce(check, jobMeta),
      expectedResult: check.expectedResult || 'No errors',
      actualResult: check.actualResult || check.errorMessage || 'Error detected',
      aiAssisted: check.origin === 'ai_generated',
      aiAnalysis: check.aiAnalysis?.explanation ? check.aiAnalysis : null,
      signature: sig,
      _sourceCheck: check,
    });
  }
  return bugs;
};

const generateBugTitle = (check, jobMeta) => {
  const where = check.module ? `[${check.module}] ` : jobMeta.jobType === 'zip_upload' ? `[${jobMeta.projectDisplayName || 'Project'}] ` : '';
  return `${where}${check.name}`.slice(0, 480);
};

const generateBugDescription = (check, jobMeta, category, sig) => {
  const lines = [
    `**Automated testing detected a ${check.status === 'failed' ? 'failure' : 'warning'}.**`,
    check.origin === 'ai_generated' ? '\n> ⚠ This failure came from an **AI-generated test scenario**. The failure itself was observed, but the expected behaviour was proposed by AI — verify it before fixing.' : '',
    '',
    `**Category:** ${category}`,
    `**Check:** ${check.name}`,
    check.url ? `**Page URL:** ${check.url}` : '',
    check.module ? `**Page / Module:** ${check.module}` : '',
    check.section ? `**Section:** ${check.section}` : '',
    check.element?.name || check.element?.selector ? `**Element:** ${check.element.kind || ''} ${check.element.name ? `"${check.element.name}"` : ''} ${check.element.selector ? `(\`${check.element.selector}\`)` : ''}` : '',
    check.viewport ? `**Viewport:** ${check.viewport}` : '',
    jobMeta.browser ? `**Browser:** ${jobMeta.browser}` : '',
    `**Operating System:** Linux/Windows headless worker`,
    jobMeta.targetEnvironment ? `**Environment:** ${jobMeta.targetEnvironment}` : '',
    check.sourceFile ? `**Source:** ${check.sourceFile}${check.sourceLine ? `:${check.sourceLine}` : ''}` : '',
    check.description ? `\n${check.description}` : '',
  ].filter((l) => l !== '');
  if (check.errorMessage) lines.push('', '**Error:**', '```', String(check.errorMessage).slice(0, 2000), '```');
  if (check.stackTrace) lines.push('', '**Stack Trace:**', '```', String(check.stackTrace).slice(0, 3000), '```');
  lines.push(...fmtList('Console Logs', check.consoleLogs));
  lines.push(...fmtList('Network Errors', check.networkErrors));
  if (check.screenshotArtifact) lines.push('', `**Screenshot:** /api/v1/lab/artifacts/${check.screenshotArtifact} (attached)`);
  if (check.aiAnalysis?.explanation) {
    lines.push('', '---', `**🤖 ${check.aiAnalysis.label || 'AI-assisted suggestion (unverified)'}** — confidence: ${check.aiAnalysis.confidence || 'low'}`,
      `**Explanation:** ${check.aiAnalysis.explanation}`, `**Possible root cause:** ${check.aiAnalysis.rootCause}`, `**Suggested fix:** ${check.aiAnalysis.suggestedFix}`);
  }
  lines.push('', '---', `*Detected by MAAC AI Testing Lab — Job ${jobMeta.jobId || 'N/A'} · check ${check._id || ''}*`, `<!-- maac-sig:${sig} -->`);
  return lines.join('\n').slice(0, 49000);
};

const generateStepsToReproduce = (check, jobMeta) => {
  if (Array.isArray(check.steps) && check.steps.length) return check.steps.map((s, i) => (/^\d+\./.test(s) ? s : `${i + 1}. ${s}`)).join('\n');
  if (jobMeta.jobType === 'website_url') {
    return [`1. Open ${jobMeta.browser || 'Chromium'}`, `2. Navigate to ${check.url || jobMeta.targetUrl}`, `3. Observe: ${check.name}`].join('\n');
  }
  return `1. Extract the uploaded project\n2. Run: ${check.name}\n3. Observe: ${(check.errorMessage || check.actualResult || '').slice(0, 300)}`;
};

// ─── Duplicate detection ─────────────────────────────────────────────────────
const tokenize = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length > 2 && !STOP.has(t));
const STOP = new Set(['the', 'and', 'for', 'with', 'page', 'failed', 'error', 'from', 'this', 'that', 'not', 'are', 'was', 'automated', 'testing', 'detected', 'check', 'maac', 'lab', 'job']);
const jaccard = (a, b) => {
  const A = new Set(a); const B = new Set(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
};
const pathOf = (u) => { try { return new URL(u).pathname.replace(/\/+$/, '') || '/'; } catch { return null; } };
const extractUrl = (text) => (String(text || '').match(/\*\*(?:Page URL|URL):\*\*\s*(\S+)/) || String(text || '').match(/Tested URL:\s*(\S+)/) || [])[1];
const topFrames = (st) => (String(st || '').match(/at [^\n(]+/g) || []).slice(0, 3).map((f) => f.trim());

/**
 * Weighted similarity (0–1) with an explanation of which signals matched.
 * Signals: error signature (0.35), title tokens (0.25), description/error tokens (0.15), same page path (0.15), stack frames (0.10)
 */
const calculateSimilarity = (bug, issue) => {
  const reasons = [];
  let score = 0;
  const sigMatch = bug.signature && String(issue.description || '').includes(`maac-sig:${bug.signature}`);
  if (sigMatch) { score += 0.35; reasons.push('identical error signature'); }
  const t = jaccard(tokenize(bug.title), tokenize(issue.title));
  score += 0.25 * t;
  if (t >= 0.5) reasons.push(`title ${Math.round(t * 100)}% similar`);
  const d = jaccard(tokenize(`${bug.errorMessage || ''} ${bug.actualResult || ''}`), tokenize(`${issue.description || ''} ${issue.actualResult || ''}`));
  score += 0.15 * Math.min(1, d * 2);
  if (d >= 0.25) reasons.push('similar error text');
  const p1 = pathOf(bug.url);
  const p2 = pathOf(extractUrl(issue.description) || extractUrl(issue.environment?.additionalInfo));
  if (p1 && p2 && p1 === p2) { score += 0.15; reasons.push(`same page (${p1})`); }
  const f1 = topFrames(bug.stackTrace);
  if (f1.length && f1.some((f) => String(issue.description || '').includes(f))) { score += 0.10; reasons.push('shared stack frame'); }
  return { score: Math.min(1, score), reasons };
};

const DUP_THRESHOLD = 0.45;

/**
 * @param {object|string} bugOrTitle  bug payload from detectBugsFromChecks (preferred) or a title (legacy)
 */
const findDuplicateCandidates = async (bugOrTitle, errorMessage, projectId, orgId) => {
  const bug = typeof bugOrTitle === 'string' ? { title: bugOrTitle, errorMessage } : bugOrTitle;
  try {
    const recent = await Issue.find({ organization: orgId, project: projectId, deletedAt: null, type: { $in: ['bug', 'security'] } })
      .select('_id identifier title description actualResult environment status severity createdAt')
      .sort({ createdAt: -1 }).limit(300).lean();
    return recent
      .map((issue) => {
        const { score, reasons } = calculateSimilarity(bug, issue);
        return { _id: issue._id, identifier: issue.identifier, title: issue.title, status: issue.status, severity: issue.severity, similarityScore: Math.round(score * 100), matchReasons: reasons };
      })
      .filter((c) => c.similarityScore >= DUP_THRESHOLD * 100)
      .sort((a, b) => b.similarityScore - a.similarityScore)
      .slice(0, 5);
  } catch (err) {
    logger.error('Duplicate detection error: ' + err.message);
    return [];
  }
};

/** Create Issues for selected detected bugs (existing Issue model). */
const createBugIssues = async ({ selectedBugs, projectId, orgId, reporterId, assigneeId, linkedTestRunId, jobId }) => {
  const project = await Project.findOne({ _id: projectId, organization: orgId, status: 'active' });
  if (!project) throw new Error('Project not found');
  const created = [];
  for (const bug of selectedBugs) {
    const updated = await Project.findByIdAndUpdate(projectId, { $inc: { issueCounter: 1 } }, { new: true, select: 'issueCounter key' });
    const identifier = `${updated.key}-${String(updated.issueCounter).padStart(3, '0')}`;
    const issue = await Issue.create({
      organization: orgId, project: projectId, number: updated.issueCounter, identifier,
      type: bug.category === 'Security' ? 'security' : 'bug',
      title: bug.title, description: bug.description, stepsToReproduce: bug.stepsToReproduce,
      expectedResult: String(bug.expectedResult).slice(0, 5000), actualResult: String(bug.actualResult).slice(0, 5000),
      severity: bug.severity, priority: bug.priority, status: assigneeId ? 'assigned' : 'new',
      reporter: reporterId, ...(assigneeId ? { assignee: assigneeId } : {}),
      reproducibility: 'always', isConfidential: false,
      environment: { browser: bug.browser, additionalInfo: [bug.url ? `Tested URL: ${bug.url}` : '', bug.environment ? `Environment: ${bug.environment}` : ''].filter(Boolean).join(' · ') || undefined },
    });

    if (bug.screenshotArtifact) {
      await Attachment.create({
        organization: orgId, issue: issue._id, uploader: reporterId, originalName: `testing-lab-screenshot-${issue.identifier}.png`,
        storedName: `lab-artifact-${bug.screenshotArtifact}`, mimeType: 'image/png', size: 0, path: `lab-artifact:${bug.screenshotArtifact}`,
        url: `/api/v1/lab/artifacts/${bug.screenshotArtifact}`, scanStatus: 'skipped',
      }).catch((e) => logger.warn(`Could not attach screenshot: ${e.message}`));
    }

    if (assigneeId && assigneeId.toString() !== reporterId.toString()) {
      await Notification.create({
        organization: orgId, recipient: assigneeId, actor: reporterId, type: 'issue_assigned',
        title: `You've been assigned ${identifier}`, body: bug.title.slice(0, 2000), link: `/issues/${issue._id}`,
        metadata: { issueId: issue._id, identifier, source: 'automated_testing', jobId },
      });
    }
    await IssueHistory.create({ organization: orgId, issue: issue._id, actor: reporterId, action: 'created', changes: [] });
    await AuditEvent.create({
      eventId: uuidv4(), organization: orgId, actor: reporterId, type: 'issue.created', aggregateType: 'Issue', aggregateId: issue._id.toString(), action: 'create',
      metadata: { identifier, title: bug.title, source: 'automated_testing', jobId, linkedTestRun: linkedTestRunId, checkId: bug.checkId, assignee: assigneeId || null },
    });
    created.push(issue);
  }
  return created;
};

module.exports = { detectBugsFromChecks, findDuplicateCandidates, createBugIssues, calculateSimilarity, errorSignature, CATEGORY_BY_TYPE, DUP_THRESHOLD };
