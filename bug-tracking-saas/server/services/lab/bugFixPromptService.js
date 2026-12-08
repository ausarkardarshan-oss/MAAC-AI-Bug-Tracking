/**
 * AI Bug Fix Prompt Generator.
 *
 * Flow: collect the bug's REAL evidence (Issue + linked TestingCheck + TestingJob + artifacts + attachments)
 *   → redact secrets → Gemini analyses the evidence (aiService.analyzeBugForFix, zod-validated JSON)
 *   → file paths are kept only if they literally appear in the evidence
 *   → the developer prompt is assembled server-side so every required section (evidence, rules, tests,
 *     acceptance criteria) is always present and AI hypotheses are clearly separated from confirmed facts.
 *
 * Generation is asynchronous (in-process queue, one generation per issue at a time) and NEVER changes the
 * issue's status. A failed (re)generation keeps the previous prompt intact.
 */
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const Issue = require('../../models/Issue');
const Attachment = require('../../models/Attachment');
const AuditEvent = require('../../models/AuditEvent');
const BugFixPrompt = require('../../models/BugFixPrompt');
const { TestingCheck, TestingJob, TestingArtifact } = require('../../models/TestingLab');
const ai = require('./ai/aiService');
const logger = require('../../utils/logger');

const TEMPLATE_VERSION = 'fix-prompt-template@1.0.0';
const STUCK_MS = 30 * 1000; // queued/generating, not in this process's queue and older than this = abandoned (e.g. server restart)
const HISTORY_LIMIT = 10;
const BUG_TYPES = ['bug', 'security'];
// Issue fields that change the prompt's content. Editing any of them marks the prompt stale.
const PROMPT_FIELDS = ['title', 'description', 'stepsToReproduce', 'expectedResult', 'actualResult', 'severity', 'priority', 'type', 'environment', 'reproducibility', 'affectedVersions'];

const autoGenerateEnabled = () => String(process.env.LAB_AUTO_FIX_PROMPTS || 'true').toLowerCase() !== 'false';
const autoRegenerateEnabled = () => String(process.env.LAB_FIX_PROMPT_AUTO_REGENERATE || 'true').toLowerCase() !== 'false';

// ─── Redaction ───────────────────────────────────────────────────────────────
const REDACTIONS = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]{12,}=*/gi, '$1 [REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]'],
  [/\bAIza[0-9A-Za-z\-_]{20,}\b/g, '[REDACTED_API_KEY]'],
  [/\b(sk|pk|rk)_(live|test)_[0-9A-Za-z]{10,}\b/g, '[REDACTED_API_KEY]'],
  [/\bsk-[A-Za-z0-9\-_]{20,}\b/g, '[REDACTED_API_KEY]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED_TOKEN]'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED_TOKEN]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
  [/\b(mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis|amqp):\/\/[^:\s/]+:[^@\s]+@/gi, '$1://[REDACTED]@'],
  // key=value / "key": "value" pairs for sensitive names (query strings, JSON, headers, env dumps)
  [/((?:password|passwd|pwd|secret|client_secret|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|session[_-]?id)["']?\s*(?:=|:\s*["'])\s*)([^"'&\s,;}]{3,})/gi, '$1[REDACTED]'],
  [/^(\s*(?:authorization|cookie|set-cookie|x-api-key)\s*:\s*)(.+)$/gim, '$1[REDACTED]'],
];
const redact = (v) => {
  if (v == null) return '';
  let s = String(v);
  for (const [re, rep] of REDACTIONS) s = s.replace(re, rep);
  return s;
};
const clip = (v, n) => redact(v).slice(0, n);
const clipList = (arr, n, each) => (Array.isArray(arr) ? arr.filter(Boolean).slice(0, n).map((x) => clip(x, each)) : []);
const cleanDescription = (d) => String(d || '').replace(/<!--[\s\S]*?-->/g, '').trim();
/**
 * Lab-generated descriptions embed error/stack/console/network/AI blocks that the prompt already lists under
 * "Confirmed evidence" (taken from the check itself). Remove exactly those generated blocks; any text a
 * developer added to the description is kept.
 */
const labNarrative = (d) => cleanDescription(d)
  .replace(/\*\*(?:Error|Stack Trace|Console Logs|Network Errors):\*\*\n```[\s\S]*?\n```/g, '')
  .replace(/\*\*Screenshot:\*\*[^\n]*/g, '')
  .replace(/---\n\*\*🤖[^\n]*\n\*\*Explanation:\*\*[^\n]*\n\*\*Possible root cause:\*\*[^\n]*\n\*\*Suggested fix:\*\*[^\n]*/g, '')
  .replace(/---\n\*Detected by MAAC AI Testing Lab[^\n]*/g, '')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

// ─── Evidence collection ─────────────────────────────────────────────────────
const isBugIssue = (issue) => BUG_TYPES.includes(issue.type);

/**
 * Load the issue and every piece of real evidence linked to it (org-scoped).
 * @returns {Promise<{issue, check, job, artifacts, attachments, evidence, hash, sourceCodeAvailable}>}
 */
const collectEvidence = async (orgId, issueId) => {
  const issue = await Issue.findOne({ _id: issueId, organization: orgId, deletedAt: null })
    .populate('project', 'name key').populate('assignee', 'firstName lastName').lean();
  if (!issue) return null;
  const [check, job, attachments] = await Promise.all([
    TestingCheck.findOne({ organization: orgId, linkedIssue: issue._id }).lean(),
    TestingJob.findOne({ organization: orgId, detectedBugs: issue._id })
      .select('_id jobType targetUrl websiteName projectDisplayName testingProjectName targetEnvironment browser linkedTestRun projectTechnology zipFileName createdAt').lean(),
    Attachment.find({ organization: orgId, issue: issue._id, deletedAt: null }).select('originalName url mimeType').limit(20).lean(),
  ]);
  const artifactQuery = [];
  if (check?._id) artifactQuery.push({ checkRef: check._id });
  if (check?.screenshotArtifact) artifactQuery.push({ _id: check.screenshotArtifact });
  const artifacts = artifactQuery.length
    ? await TestingArtifact.find({ organization: orgId, $or: artifactQuery, artifactType: { $nin: ['api_environment', 'api_collection'] } })
      .select('_id artifactType fileName mimeType viewport pageUrl description').limit(20).lean()
    : [];

  const evidence = {
    bug: {
      id: issue.identifier, title: clip(issue.title, 500), type: issue.type, severity: issue.severity, priority: issue.priority,
      status: issue.status, project: issue.project ? `${issue.project.name} (${issue.project.key})` : '',
      description: clip(check ? labNarrative(issue.description) : cleanDescription(issue.description), 12000), stepsToReproduce: clip(issue.stepsToReproduce, 4000),
      expectedResult: clip(issue.expectedResult, 2000), actualResult: clip(issue.actualResult, 2000),
      reproducibility: issue.reproducibility, affectedVersions: issue.affectedVersions || [],
      environment: issue.environment ? Object.fromEntries(Object.entries(issue.environment).filter(([, v]) => v).map(([k, v]) => [k, clip(v, 500)])) : {},
      source: check || job ? 'automated_testing_lab' : 'manual_report',
    },
    automatedCheck: check ? {
      checkType: check.checkType, name: clip(check.name, 500), category: check.category || '', origin: check.origin,
      url: clip(check.url, 1000), module: clip(check.module, 200), section: clip(check.section, 300), viewport: check.viewport || '',
      element: check.element ? { kind: check.element.kind, role: check.element.role, name: clip(check.element.name, 300), selector: clip(check.element.selector, 500) } : null,
      steps: clipList(check.steps, 20, 500), expectedResult: clip(check.expectedResult, 1500), actualResult: clip(check.actualResult, 1500),
      errorMessage: clip(check.errorMessage, 4000), stackTrace: clip(check.stackTrace, 6000),
      consoleErrors: clipList(check.consoleLogs, 15, 1000), networkErrors: clipList(check.networkErrors, 15, 1000),
      sourceLocation: check.sourceFile ? `${clip(check.sourceFile, 500)}${check.sourceLine ? `:${check.sourceLine}` : ''}${check.sourceColumn ? `:${check.sourceColumn}` : ''}` : '',
      previousAiAnalysis: check.aiAnalysis?.explanation ? { label: 'AI-assisted (unverified)', explanation: clip(check.aiAnalysis.explanation, 1500), rootCause: clip(check.aiAnalysis.rootCause, 1500), suggestedFix: clip(check.aiAnalysis.suggestedFix, 1500) } : null,
    } : null,
    testRun: job ? {
      jobType: job.jobType, target: clip(job.targetUrl || job.zipFileName || '', 1000), environment: job.targetEnvironment || '',
      browser: job.browser || '', technology: job.projectTechnology || '',
    } : null,
    evidenceFiles: [
      ...artifacts.map((a) => ({ kind: a.artifactType, name: a.fileName, viewport: a.viewport || '' })),
      ...attachments.map((a) => ({ kind: 'attachment', name: clip(a.originalName, 200) })),
    ],
    sourceCodeProvided: false,
  };

  const hash = crypto.createHash('sha256').update(JSON.stringify({
    ...Object.fromEntries(PROMPT_FIELDS.map((f) => [f, issue[f] ?? null])),
    check: check ? [check._id, check.errorMessage, check.stackTrace, check.consoleLogs, check.networkErrors, check.actualResult] : null,
    files: evidence.evidenceFiles.length,
  })).digest('hex');

  return { issue, check, job, artifacts, attachments, evidence, hash, sourceCodeAvailable: false };
};

// ─── File-path verification ──────────────────────────────────────────────────
const normPath = (p) => String(p || '').replace(/\\/g, '/').replace(/^\.?\/+/, '').trim();
/** Keep only paths that literally appear in the (raw) evidence text. Anything else is an invention and is dropped. */
const verifyFilePaths = (files, evidenceText) => {
  const hay = String(evidenceText || '').replace(/\\/g, '/');
  const kept = [];
  const dropped = [];
  for (const f of files || []) {
    const p = normPath(f.path);
    if (p.length >= 3 && /[./]/.test(p) && hay.includes(p)) kept.push({ path: p, reason: f.reason, evidenceVerified: true });
    else dropped.push(f.path);
  }
  return { kept, dropped };
};

// ─── Prompt assembly ─────────────────────────────────────────────────────────
const fence = (s) => {
  const body = String(s);
  const ticks = (body.match(/`{3,}/g) || []).reduce((m, t) => Math.max(m, t.length + 1), 3);
  const f = '`'.repeat(ticks);
  return `${f}\n${body}\n${f}`;
};
const bullets = (arr, empty = '- None captured.') => (arr && arr.length ? arr.map((x) => `- ${x}`).join('\n') : empty);
const numbered = (arr, empty) => (arr && arr.length ? arr.map((x, i) => `${i + 1}. ${x}`).join('\n') : empty);
const clientBase = () => (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
const apiBase = () => (process.env.API_PUBLIC_URL || process.env.SERVER_URL || '').replace(/\/$/, '');

const buildPrompt = (ctx, analysis, meta) => {
  const { issue, check, job, artifacts, attachments, evidence } = ctx;
  const b = evidence.bug;
  const c = evidence.automatedCheck;
  const affected = [c?.module && `Module/page: ${c.module}`, c?.section && `Section: ${c.section}`,
    c?.element && (c.element.name || c.element.selector) && `Component/element: ${[c.element.kind, c.element.name && `"${c.element.name}"`, c.element.selector && `(${c.element.selector})`].filter(Boolean).join(' ')}`,
    c?.url && `URL / route: ${c.url}`, c?.checkType && ['api_check', 'network_error'].includes(c.checkType) && `API / network check: ${c.name}`,
    !c && (b.environment.additionalInfo || '').match(/Tested URL:\s*\S+/)?.[0]].filter(Boolean);
  const envBits = [b.environment.browser && `Browser: ${b.environment.browser}`, b.environment.os && `OS: ${b.environment.os}`, b.environment.device && `Device: ${b.environment.device}`,
    b.environment.version && `Version: ${b.environment.version}`, c?.viewport && `Viewport: ${c.viewport}`, evidence.testRun?.environment && `Target environment: ${evidence.testRun.environment}`,
    b.environment.additionalInfo && b.environment.additionalInfo].filter(Boolean);
  const evidenceRefs = [
    ...artifacts.map((a) => `${a.artifactType}${a.viewport ? ` (${a.viewport})` : ''}: ${a.fileName || a._id} — ${apiBase()}/api/v1/lab/artifacts/${a._id} (authenticated)`),
    ...attachments.map((a) => `attachment: ${redact(a.originalName)}${a.url ? ` — ${a.url}` : ''}`),
  ];
  const verifiedFiles = analysis.filesToInspect || [];
  const sourceLine = c?.sourceLocation ? [`Source location reported by the tool: \`${c.sourceLocation}\``] : [];

  const sections = [
    `# Bug Fix Task: ${issue.identifier} — ${redact(issue.title)}`,
    '',
    'You are an AI coding agent working inside this project\'s existing codebase. Investigate and fix the bug described below.',
    'Everything under "Confirmed evidence" was captured or reported for this bug. Everything under "AI-assisted analysis" is an UNVERIFIED hypothesis: confirm it against the actual code before changing anything. If the code or a reproduction contradicts the hypothesis, trust the code.',
    '',
    '## 1. Bug summary',
    bullets([
      `Bug ID: ${issue.identifier}`, `Title: ${redact(issue.title)}`, `Type: ${issue.type}`, `Severity: ${issue.severity}`, `Priority: ${issue.priority}`,
      `Current status: ${issue.status}`, c?.category && `Category: ${c.category}`, b.project && `Project: ${b.project}`, `Reproducibility: ${issue.reproducibility || 'unknown'}`,
      `Source: ${job ? `MAAC AI Testing Lab (run ${job._id}${job.linkedTestRun ? `, test run ${job.linkedTestRun}` : ''}${c ? `, check ${check._id}` : ''})` : 'Manually reported bug'}`,
      c?.origin === 'ai_generated' && 'Note: the failing test was an AI-generated scenario. The failure was observed, but the expected behaviour was proposed by AI — verify the requirement before fixing.',
      `Bug link: ${clientBase()}/issues/${issue._id}`,
    ].filter(Boolean)),
    '',
    '### Affected page / module / component / API',
    bullets(affected, '- Not identified in the evidence. Determine it from the description and reproduction steps.'),
    '',
    '### Environment',
    bullets(envBits, '- Not recorded.'),
    '',
    '## 2. Description',
    b.description ? b.description : '_No description provided._',
    '',
    '## 3. Steps to reproduce',
    b.stepsToReproduce || (c?.steps?.length ? numbered(c.steps) : '_Not provided. Derive a reproduction from the evidence below before fixing._'),
    '',
    '## 4. Expected behavior',
    b.expectedResult || c?.expectedResult || '_Not specified. Confirm the intended behaviour with the team before changing it._',
    '',
    '## 5. Actual behavior',
    b.actualResult || c?.actualResult || '_Not specified._',
    '',
    '## 6. Confirmed evidence',
    '### Browser console errors',
    c?.consoleErrors?.length ? fence(c.consoleErrors.join('\n')) : '- None captured.',
    '',
    '### Network / API errors',
    c?.networkErrors?.length ? fence(c.networkErrors.join('\n')) : '- None captured.',
    '',
    '### Error message',
    c?.errorMessage ? fence(c.errorMessage) : '- None captured.',
    '',
    '### Stack trace and logs',
    c?.stackTrace ? fence(c.stackTrace) : '- No stack trace captured.',
    ...(sourceLine.length ? ['', ...sourceLine] : []),
    '',
    '### Screenshots, videos, traces and attachments',
    bullets(evidenceRefs, '- No screenshot, video or trace was captured for this bug.'),
    '',
    `## 7. Root cause analysis (AI-assisted, unverified — confidence: ${analysis.confidence})`,
    analysis.rootCauseSummary || '_The AI could not determine a root cause from the available evidence._',
    '',
    '### Confirmed facts (directly supported by the evidence)',
    bullets(analysis.confirmedFacts, '- None beyond the evidence above.'),
    '',
    '### Possible causes (hypotheses — confirm before changing code)',
    analysis.possibleCauses.length
      ? analysis.possibleCauses.map((p, i) => `${i + 1}. [${p.confidence} confidence] ${p.cause}${p.supportingEvidence ? `\n   Evidence: ${p.supportingEvidence}` : ''}`).join('\n')
      : '- Insufficient evidence to propose a cause. Reproduce the bug and inspect the code first.',
    '',
    '### Evidence gaps',
    bullets(analysis.evidenceGaps, '- None noted.'),
    '',
    '## 8. Suggested solution (AI-assisted — apply only after confirming the root cause)',
    analysis.suggestedSolution || '_No solution suggested. Determine the fix after confirming the root cause._',
    '',
    '## 9. Where to look',
    '### Files referenced in the evidence',
    verifiedFiles.length ? verifiedFiles.map((f) => `- \`${f.path}\`${f.reason ? ` — ${f.reason}` : ''}`).join('\n')
      : '- No file path appears in the evidence. Do not assume file names.',
    '',
    '### Components / modules / routes to locate in the codebase',
    bullets(analysis.areasToInspect, '- Search the codebase for the page, route, component or API named in the bug summary.'),
    '',
    'Source code was NOT available to the analysis. Inspect the relevant files yourself (search for the route, component, API endpoint, error text or selector above) before making changes.',
    '',
    '## 10. Required code changes',
    numbered(analysis.requiredChanges, '1. Determine the minimal change after confirming the root cause.'),
    '',
    '## 11. Tests to add or update',
    numbered(analysis.testCases, '1. Add a regression test that reproduces the steps above and asserts the expected behaviour.'),
    '',
    '## 12. Acceptance criteria',
    bullets([...(analysis.acceptanceCriteria || []),
      'The reproduction steps above no longer produce the actual (wrong) behaviour.',
      'All existing tests and the new regression test(s) pass.'].filter((v, i, a) => a.indexOf(v) === i)),
    '',
    '## 13. Rules for this fix',
    bullets([
      'First read the relevant code and reproduce the bug. Confirm the root cause before editing.',
      'Respect the existing project architecture, conventions, libraries and patterns. Reuse existing utilities.',
      'Keep the change minimal and scoped to this bug. No unrelated refactoring, renaming, reformatting or dependency upgrades.',
      'Never hardcode, print, log or commit credentials, API keys, tokens, passwords or personal data. Keep secrets in environment configuration.',
      'No destructive database operations (dropping collections/tables, bulk deletes, irreversible migrations). If a schema or data change is needed, propose a reversible migration and stop for developer review.',
      'Stop and ask for developer review before risky changes: authentication, authorization, security, payments, data migrations, public API contracts, or deleting existing functionality.',
      'Add or update automated tests for this bug and run the relevant test suites.',
      'Do not claim the bug is fixed or verified unless the tests actually ran and passed. Report failures honestly.',
      'Do not change the bug\'s status in the tracker. A developer updates it and QA retests.',
    ]),
    '',
    '## 14. What to report back',
    bullets([
      'The confirmed root cause, with file and line references.',
      'A summary of the changes and the list of files changed.',
      'Tests added/updated, the exact commands run and their real results.',
      'Remaining risks, assumptions or follow-ups that need developer or QA attention.',
    ]),
    '',
    '---',
    `Generated by MAAC AI Bug Fix Prompt Generator · ${meta.provider}/${meta.model} · prompt v${meta.version} · ${meta.generatedAt.toISOString()} · ${TEMPLATE_VERSION}`,
  ];
  return sections.join('\n');
};

// ─── Queue ───────────────────────────────────────────────────────────────────
let chain = Promise.resolve();
const pending = new Set();

const audit = (orgId, actor, type, issueId, metadata) => AuditEvent.create({
  eventId: uuidv4(), organization: orgId, actor, type, aggregateType: 'Issue', aggregateId: String(issueId), action: type.split('.').pop(), metadata,
}).catch(() => {});

const emit = (issueId, data) => {
  try { require('../../sockets/socketService').emitToIssue(String(issueId), 'issue:fix_prompt', data); } catch { /* sockets optional */ }
};

const isStuck = (doc) => ['queued', 'generating'].includes(doc.status)
  && !pending.has(`${doc.organization}:${doc.issue}`)
  && Date.now() - new Date(doc.updatedAt).getTime() > STUCK_MS;

/** Run one generation. Never throws; the outcome is persisted on the BugFixPrompt document. */
const runGeneration = async (orgId, issueId) => {
  const doc = await BugFixPrompt.findOneAndUpdate(
    { organization: orgId, issue: issueId },
    { $set: { status: 'generating', errorCode: null, errorMessage: null }, $inc: { attempts: 1 } },
    { new: true }
  );
  if (!doc) return;
  emit(issueId, { status: 'generating' });
  const fail = async (code, message) => {
    await BugFixPrompt.updateOne({ _id: doc._id }, { $set: { status: code === 'AI_NOT_CONFIGURED' ? 'not_configured' : 'failed', errorCode: code, errorMessage: String(message).slice(0, 1000) } });
    emit(issueId, { status: 'failed', errorCode: code });
    logger.warn(`Fix prompt generation failed for issue ${issueId}: ${code} ${message}`);
  };

  try {
    const ctx = await collectEvidence(orgId, issueId);
    if (!ctx) return fail('NOT_FOUND', 'The bug no longer exists');
    if (!ai.isConfigured()) return fail('AI_NOT_CONFIGURED', 'Gemini is not configured on the server (GEMINI_API_KEY). Ask an administrator to configure it, then generate again.');

    const usage = { requests: 0, failures: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    let analysis;
    try {
      analysis = await ai.analyzeBugForFix(ctx.evidence, usage);
    } catch (e) {
      // Provider already retries 429/5xx/timeouts with backoff. One extra attempt for malformed model output only.
      if (/schema validation|valid JSON|no analysis/i.test(e.message)) analysis = await ai.analyzeBugForFix(ctx.evidence, usage);
      else throw e;
    }

    const rawEvidenceText = JSON.stringify(ctx.evidence);
    const { kept, dropped } = verifyFilePaths(analysis.filesToInspect, rawEvidenceText);
    if (dropped.length) logger.info(`Fix prompt ${ctx.issue.identifier}: dropped ${dropped.length} file path(s) not present in evidence`);
    analysis.filesToInspect = kept;
    // Redact anything the model may have echoed back
    const r = (s) => redact(s);
    analysis.rootCauseSummary = r(analysis.rootCauseSummary);
    analysis.suggestedSolution = r(analysis.suggestedSolution);
    for (const k of ['confirmedFacts', 'evidenceGaps', 'areasToInspect', 'requiredChanges', 'testCases', 'acceptanceCriteria']) analysis[k] = (analysis[k] || []).map(r);
    analysis.possibleCauses = analysis.possibleCauses.map((p) => ({ ...p, cause: r(p.cause), supportingEvidence: r(p.supportingEvidence) }));

    const fresh = await BugFixPrompt.findById(doc._id).lean();
    const version = (fresh.version || 0) + 1;
    const generatedAt = new Date();
    const provider = ai.providerName();
    const prompt = buildPrompt(ctx, analysis, { provider, model: analysis.model, version, generatedAt });

    const archive = fresh.prompt
      ? [{ version: fresh.version, prompt: fresh.prompt, editedPrompt: fresh.editedPrompt, model: fresh.model, inputHash: fresh.inputHash, generatedAt: fresh.generatedAt, reason: fresh.trigger }]
      : [];
    await BugFixPrompt.updateOne({ _id: doc._id }, {
      $set: {
        status: 'completed', version, templateVersion: `${TEMPLATE_VERSION} / ${analysis.promptVersion}`, prompt,
        rootCauseAnalysis: { summary: analysis.rootCauseSummary, confirmedFacts: analysis.confirmedFacts, possibleCauses: analysis.possibleCauses, evidenceGaps: analysis.evidenceGaps },
        suggestedSolution: analysis.suggestedSolution, filesToInspect: kept, requiredChanges: analysis.requiredChanges,
        testCases: analysis.testCases, acceptanceCriteria: analysis.acceptanceCriteria, confidence: analysis.confidence,
        sourceCodeAvailable: ctx.sourceCodeAvailable, provider, model: analysis.model,
        usage: { inputTokens: Number(usage.inputTokens) || 0, outputTokens: Number(usage.outputTokens) || 0 },
        inputHash: ctx.hash, generatedAt, generatedBy: fresh.requestedBy, errorCode: null, errorMessage: null,
        editedPrompt: null, editedBy: null, editedAt: null,
      },
      ...(archive.length ? { $push: { history: { $each: archive, $slice: -HISTORY_LIMIT } } } : {}),
    });
    await audit(orgId, fresh.requestedBy, 'issue.fix_prompt.generated', issueId, { version, model: analysis.model, trigger: fresh.trigger, droppedPaths: dropped.length });
    emit(issueId, { status: 'completed', version });
  } catch (e) {
    await fail(e.code || 'AI_ERROR', e.message || 'Generation failed');
  }
};

const enqueue = (orgId, issueId) => {
  const key = `${orgId}:${issueId}`;
  if (pending.has(key)) return chain;
  pending.add(key);
  const job = () => runGeneration(orgId, issueId).catch((e) => logger.error(`Fix prompt worker error: ${e.message}`)).finally(() => pending.delete(key));
  chain = chain.then(job, job);
  return chain;
};

/**
 * Request (re)generation for one issue. Idempotent: a request while one is already queued/generating
 * returns the in-flight record instead of starting another.
 * @returns {Promise<{doc, alreadyRunning: boolean}>}
 */
const requestGeneration = async ({ orgId, issueId, userId, trigger = 'manual' }) => {
  const issue = await Issue.findOne({ _id: issueId, organization: orgId, deletedAt: null }).select('_id project type').lean();
  if (!issue) { const e = new Error('Issue not found'); e.code = 'NOT_FOUND'; throw e; }
  const existing = await BugFixPrompt.findOne({ organization: orgId, issue: issueId });
  if (existing && ['queued', 'generating'].includes(existing.status) && pending.has(`${orgId}:${issueId}`)) {
    return { doc: existing, alreadyRunning: true };
  }
  const doc = await BugFixPrompt.findOneAndUpdate(
    { organization: orgId, issue: issueId },
    {
      $set: { status: 'queued', trigger, requestedBy: userId, requestedAt: new Date(), errorCode: null, errorMessage: null, project: issue.project },
      $setOnInsert: { organization: orgId, issue: issueId },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  emit(issueId, { status: 'queued' });
  enqueue(String(orgId), String(issueId));
  return { doc, alreadyRunning: false };
};

/** Lab-created bugs: queue a prompt for each (background; never blocks bug creation). */
const autoGenerateForIssues = (orgId, issues, userId) => {
  if (!autoGenerateEnabled() || !ai.isConfigured()) return;
  for (const i of issues || []) {
    if (!BUG_TYPES.includes(i.type)) continue;
    requestGeneration({ orgId, issueId: i._id, userId, trigger: 'auto_lab' }).catch((e) => logger.warn(`Auto fix prompt not queued for ${i.identifier}: ${e.message}`));
  }
};

/** Called after an issue update. Regenerates an existing prompt when prompt-relevant fields changed. */
const onIssueUpdated = async (orgId, issueId, changedFields, userId) => {
  if (!changedFields.some((f) => PROMPT_FIELDS.includes(f))) return false;
  const doc = await BugFixPrompt.findOne({ organization: orgId, issue: issueId }).select('status').lean();
  if (!doc || !['completed', 'failed'].includes(doc.status)) return false;
  if (!autoRegenerateEnabled() || !ai.isConfigured()) return false;
  await requestGeneration({ orgId, issueId, userId, trigger: 'issue_updated' });
  return true;
};

/** Shape returned to clients. `stale` = the bug's details changed after this prompt was generated. */
const toClient = (doc, currentHash) => {
  if (!doc) return null;
  const d = doc.toObject ? doc.toObject() : doc;
  return {
    _id: d._id, issue: d.issue, status: isStuck(d) ? 'failed' : d.status, trigger: d.trigger, version: d.version, templateVersion: d.templateVersion,
    prompt: d.prompt || '', editedPrompt: d.editedPrompt || '', effectivePrompt: d.editedPrompt || d.prompt || '', isEdited: Boolean(d.editedPrompt),
    editedBy: d.editedBy, editedAt: d.editedAt,
    rootCauseAnalysis: d.rootCauseAnalysis || {}, suggestedSolution: d.suggestedSolution || '', filesToInspect: d.filesToInspect || [],
    requiredChanges: d.requiredChanges || [], testCases: d.testCases || [], acceptanceCriteria: d.acceptanceCriteria || [], confidence: d.confidence,
    sourceCodeAvailable: d.sourceCodeAvailable, provider: d.provider, model: d.model, generatedAt: d.generatedAt, generatedBy: d.generatedBy,
    requestedAt: d.requestedAt, attempts: d.attempts, updatedAt: d.updatedAt, createdAt: d.createdAt,
    errorCode: isStuck(d) ? 'GENERATION_INTERRUPTED' : d.errorCode, errorMessage: isStuck(d) ? 'Generation was interrupted. Regenerate the prompt.' : d.errorMessage,
    stale: Boolean(d.prompt && currentHash && d.inputHash && d.inputHash !== currentHash),
    historyCount: (d.history || []).length,
  };
};

/** Save (or clear with an empty string/null) the developer's edited prompt. */
const saveEdit = async ({ orgId, issueId, userId, editedPrompt, expectedVersion }) => {
  const doc = await BugFixPrompt.findOne({ organization: orgId, issue: issueId });
  if (!doc || !doc.prompt) { const e = new Error('Generate a fix prompt before editing it'); e.code = 'NO_PROMPT'; throw e; }
  if (expectedVersion != null && Number(expectedVersion) !== doc.version) {
    const e = new Error('The prompt was regenerated since you started editing. Reload it and re-apply your edits.'); e.code = 'CONFLICT'; throw e;
  }
  const text = editedPrompt == null ? '' : String(editedPrompt);
  const clear = !text.trim() || text === doc.prompt;
  doc.editedPrompt = clear ? undefined : text;
  doc.editedBy = clear ? undefined : userId;
  doc.editedAt = clear ? undefined : new Date();
  await doc.save();
  await audit(orgId, userId, clear ? 'issue.fix_prompt.edit_reverted' : 'issue.fix_prompt.edited', issueId, { version: doc.version, length: text.length });
  return doc;
};

/** Map issueId → effective prompt + analysis for Excel export. */
const promptsForIssues = async (orgId, issueIds) => {
  const docs = await BugFixPrompt.find({ organization: orgId, issue: { $in: issueIds } })
    .select('issue status prompt editedPrompt rootCauseAnalysis suggestedSolution version model generatedAt confidence').lean();
  return Object.fromEntries(docs.map((d) => [String(d.issue), d]));
};

/** For tests: resolves when the queue is idle. */
const drain = async () => {
  while (pending.size) await chain; // eslint-disable-line no-await-in-loop
};

module.exports = {
  requestGeneration, autoGenerateForIssues, onIssueUpdated, collectEvidence, toClient, saveEdit, promptsForIssues, drain,
  PROMPT_FIELDS, TEMPLATE_VERSION, isBugIssue,
  _internal: { redact, verifyFilePaths, buildPrompt, runGeneration, fence },
};
