/**
 * AI Innovation Hub — Gemini suggests improvements grounded in real testing facts.
 * Output is stored as AIImprovementSuggestion (never as a bug). Evidence refs are kept only if they
 * point at checks/pages/metrics that were actually given to the model; ungrounded suggestions are
 * forced to confidence "low". Nothing here ever modifies project source code.
 */
const { v4: uuidv4 } = require('uuid');
const { TestingJob, TestingCheck, TestingPage, AIImprovementSuggestion } = require('../../models/TestingLab');
const Project = require('../../models/Project');
const Issue = require('../../models/Issue');
const IssueHistory = require('../../models/IssueHistory');
const AuditEvent = require('../../models/AuditEvent');
const ai = require('./ai/aiService');
const { getProjectHealth } = require('./healthScoreService');
const { validateAssignee } = require('./bugAssignmentService');
const { AppError } = require('../../utils/response');

const collectFacts = async (orgId, projectId, jobId) => {
  const job = jobId
    ? await TestingJob.findOne({ _id: jobId, organization: orgId, project: projectId }).lean()
    : await TestingJob.findOne({ organization: orgId, project: projectId, status: { $in: ['completed', 'cancelled', 'timeout'] }, totalTests: { $gt: 0 } }).sort({ completedAt: -1 }).lean();
  if (!job) throw new AppError('Run at least one testing job for this project first — suggestions are based on real test results', 400, 'NO_TEST_DATA');
  const [project, pages, findings, health] = await Promise.all([
    Project.findById(projectId).select('name description').lean(),
    TestingPage.find({ job: job._id }).select('url title module status counts elements.kind sections').limit(40).lean(),
    TestingCheck.find({ job: job._id, status: { $in: ['failed', 'warning', 'needs_review'] } }).select('name category severity status checkType url module').limit(80).lean(),
    getProjectHealth(orgId, projectId),
  ]);
  const facts = {
    project: { name: project?.name, description: project?.description },
    target: job.targetUrl || job.projectDisplayName, jobType: job.jobType,
    totals: { tests: job.totalTests, passed: job.passedTests, failed: job.failedTests, blocked: job.blockedTests, passRate: job.passRate },
    metrics: { coveragePercent: job.coverage?.percent, pages: job.coverage?.pages, healthOverall: health.overall, ...Object.fromEntries(health.categories.map((c) => [`health_${c.name.replace(/\s/g, '_')}`, c.score])) },
    pages: pages.map((p) => ({ url: p.url, title: p.title, module: p.module, status: p.status, elementKinds: countKinds(p.elements), sections: (p.sections || []).slice(0, 8).map((s) => s.tag + (s.label ? `:${s.label}` : '')) })),
    findings: findings.map((f) => ({ id: String(f._id), name: f.name, category: f.category, severity: f.severity, status: f.status, module: f.module })),
    projectAnalysis: job.projectAnalysis ? { technology: job.projectAnalysis.technology, sourceFiles: job.projectAnalysis.sourceFiles, testFiles: job.projectAnalysis.testFiles } : undefined,
  };
  return { job, facts };
};

const countKinds = (els = []) => els.reduce((m, e) => { m[e.kind] = (m[e.kind] || 0) + 1; return m; }, {});

const generateSuggestions = async ({ orgId, projectId, jobId, userId }) => {
  if (!ai.isConfigured()) throw new AppError('Gemini is not configured (set GEMINI_API_KEY). The Innovation Hub needs AI to generate suggestions.', 400, 'AI_NOT_CONFIGURED');
  const { job, facts } = await collectFacts(orgId, projectId, jobId);
  const usage = { requests: 0, failures: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let res;
  try {
    res = await ai.generateImprovements(facts, usage);
  } catch (e) {
    throw new AppError(`AI suggestion generation failed: ${String(e.message).slice(0, 300)}`, e.code === 'AI_RATE_LIMITED' ? 429 : 502, e.code || 'AI_ERROR');
  }
  const validChecks = new Set(facts.findings.map((f) => f.id));
  const validPages = new Set(facts.pages.map((p) => p.url));
  const validMetrics = new Set(Object.keys(facts.metrics));
  const docs = res.suggestions.map((s) => {
    const evidence = (s.evidence || []).filter((e) => (e.kind === 'check' && validChecks.has(e.ref)) || (e.kind === 'page' && validPages.has(e.ref)) || (e.kind === 'metric' && validMetrics.has(e.ref)));
    return {
      organization: orgId, project: projectId, job: job._id, title: s.title, description: s.description, rationale: s.rationale, expectedBenefit: s.expectedBenefit,
      category: s.category, priority: s.priority, effort: s.effort, relatedModule: s.relatedModule, relatedUrl: validPages.has(s.relatedUrl) ? s.relatedUrl : undefined,
      evidence, confidence: evidence.length ? s.confidence : 'low', model: res.model, promptVersion: res.promptVersion, status: 'new', createdBy: userId,
    };
  });
  const saved = docs.length ? await AIImprovementSuggestion.insertMany(docs) : [];
  await TestingJob.updateOne({ _id: job._id }, { $inc: { 'aiUsage.requests': usage.requests, 'aiUsage.failures': usage.failures, 'aiUsage.inputTokens': usage.inputTokens, 'aiUsage.outputTokens': usage.outputTokens, 'aiUsage.totalTokens': usage.totalTokens } });
  return { suggestions: saved, rejected: res.rejected, usage, basedOnJob: job._id };
};

const CONVERT_TYPE = { feature: 'feature', task: 'task', improvement: 'improvement' };

const convertSuggestion = async ({ orgId, id, userId, type = 'improvement', assignee }) => {
  const s = await AIImprovementSuggestion.findOne({ _id: id, organization: orgId });
  if (!s) throw new AppError('Suggestion not found', 404, 'NOT_FOUND');
  if (s.convertedIssue) throw new AppError('Suggestion was already converted', 409, 'ALREADY_CONVERTED');
  if (assignee) await validateAssignee(orgId, assignee);
  const project = await Project.findOneAndUpdate({ _id: s.project, organization: orgId, status: 'active' }, { $inc: { issueCounter: 1 } }, { new: true });
  if (!project) throw new AppError('Project not found', 404, 'NOT_FOUND');
  const identifier = `${project.key}-${String(project.issueCounter).padStart(3, '0')}`;
  const description = [
    '> 🤖 Created from an **AI-generated recommendation** (AI Innovation Hub). Not a confirmed defect — review scope before starting.',
    '', s.description, '', `**Why it is recommended:** ${s.rationale}`, `**Expected benefit:** ${s.expectedBenefit}`,
    `**Effort:** ${s.effort} · **AI confidence:** ${s.confidence} · **Category:** ${s.category}`,
    s.relatedModule ? `**Related module:** ${s.relatedModule}` : '', s.relatedUrl ? `**Related page:** ${s.relatedUrl}` : '',
    s.evidence.length ? `\n**Supporting evidence:**\n${s.evidence.map((e) => `- ${e.kind} ${e.ref}${e.summary ? ` — ${e.summary}` : ''}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');
  const issue = await Issue.create({
    organization: orgId, project: s.project, number: project.issueCounter, identifier, type: CONVERT_TYPE[type] || 'improvement',
    title: s.title, description, severity: 'informational', priority: { critical: 'urgent', high: 'high', medium: 'medium', low: 'low' }[s.priority] || 'medium',
    status: assignee ? 'assigned' : 'new', reporter: userId, ...(assignee ? { assignee } : {}), reproducibility: 'not_applicable',
  });
  await IssueHistory.create({ organization: orgId, issue: issue._id, actor: userId, action: 'created', changes: [], metadata: { source: 'ai_innovation_hub', suggestion: s._id } });
  await AuditEvent.create({ eventId: uuidv4(), organization: orgId, actor: userId, type: 'ai_suggestion.converted', aggregateType: 'AIImprovementSuggestion', aggregateId: s._id.toString(), action: 'convert', metadata: { issueId: issue._id, identifier } });
  s.status = 'converted'; s.convertedIssue = issue._id; s.reviewedBy = userId; s.reviewedAt = new Date(); if (assignee) s.assignee = assignee;
  await s.save();
  return { suggestion: s, issue };
};

module.exports = { generateSuggestions, convertSuggestion, collectFacts };
