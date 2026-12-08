/**
 * AI Fix Assistant endpoints (per issue). Mounted under /api/v1/issues/:id/fix-prompt.
 *
 * Access: org membership (requireOrgAccess) + the same confidential-issue rule as GET /issues/:id.
 * Generate / regenerate / edit additionally require the `lab:bugs` permission
 * (owner, admin, project manager, developer, QA lead). Viewers can read.
 */
const mongoose = require('mongoose');
const { z } = require('zod');
const Issue = require('../models/Issue');
const BugFixPrompt = require('../models/BugFixPrompt');
const { AppError, successResponse } = require('../utils/response');
const { can } = require('../middleware/labPermissions');
const svc = require('../services/lab/bugFixPromptService');
const ai = require('../services/lab/ai/aiService');

const MAX_PROMPT = 200000;

/** Load the issue the caller may see, or throw 404/403. */
const loadIssue = async (req) => {
  if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) throw new AppError('Issue not found', 404, 'NOT_FOUND');
  const issue = await Issue.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null })
    .select('_id type isConfidential assignee reporter identifier').lean();
  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');
  if (issue.isConfidential && !['org_owner', 'org_admin', 'project_manager', 'super_admin'].includes(req.orgRole)) {
    const involved = String(issue.assignee || '') === req.userId || String(issue.reporter || '') === req.userId;
    if (!involved) throw new AppError('Access denied', 403, 'FORBIDDEN');
  }
  if (!svc.isBugIssue(issue)) throw new AppError('Fix prompts are available for bug and security issues only', 400, 'NOT_A_BUG');
  return issue;
};

const requireWrite = (req) => {
  if (!can(req.orgRole, 'lab:bugs')) throw new AppError(`Your role (${req.orgRole || 'none'}) cannot generate or edit fix prompts`, 403, 'FORBIDDEN');
};

const current = async (req, issueId) => {
  const [doc, ctx] = await Promise.all([
    BugFixPrompt.findOne({ organization: req.orgId, issue: issueId }).populate('editedBy', 'firstName lastName').populate('generatedBy', 'firstName lastName').lean(),
    svc.collectEvidence(req.orgId, issueId),
  ]);
  return svc.toClient(doc, ctx?.hash);
};

// GET /issues/:id/fix-prompt
exports.getFixPrompt = async (req, res) => {
  const issue = await loadIssue(req);
  const fixPrompt = await current(req, issue._id);
  return successResponse(res, {
    fixPrompt,
    aiConfigured: ai.isConfigured(),
    canEdit: can(req.orgRole, 'lab:bugs'),
  });
};

// POST /issues/:id/fix-prompt   (generate or regenerate; asynchronous → 202, poll GET)
exports.generateFixPrompt = async (req, res) => {
  requireWrite(req);
  const issue = await loadIssue(req);
  if (!ai.isConfigured()) throw new AppError('Gemini is not configured on the server (GEMINI_API_KEY). Ask an administrator to configure it.', 503, 'AI_NOT_CONFIGURED');
  const existing = await BugFixPrompt.exists({ organization: req.orgId, issue: issue._id, prompt: { $nin: [null, ''] } });
  const { alreadyRunning } = await svc.requestGeneration({ orgId: req.orgId, issueId: issue._id, userId: req.userId, trigger: existing ? 'regenerate' : 'manual' });
  const fixPrompt = await current(req, issue._id);
  return successResponse(res, { fixPrompt, alreadyRunning }, 202);
};

const editSchema = z.object({
  editedPrompt: z.union([z.string().max(MAX_PROMPT), z.null()]),
  version: z.number().int().nonnegative().optional(),
}).strict();

// PATCH /issues/:id/fix-prompt   { editedPrompt: string|null, version? }  (null/empty reverts to the generated prompt)
exports.updateFixPrompt = async (req, res) => {
  requireWrite(req);
  const issue = await loadIssue(req);
  const parsed = editSchema.safeParse(req.body || {});
  if (!parsed.success) {
    throw new AppError('Invalid fix prompt edit', 400, 'VALIDATION_ERROR', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  }
  try {
    await svc.saveEdit({ orgId: req.orgId, issueId: issue._id, userId: req.userId, editedPrompt: parsed.data.editedPrompt, expectedVersion: parsed.data.version });
  } catch (e) {
    if (e.code === 'NO_PROMPT') throw new AppError(e.message, 409, 'NO_PROMPT');
    if (e.code === 'CONFLICT') throw new AppError(e.message, 409, 'CONFLICT');
    throw e;
  }
  return successResponse(res, { fixPrompt: await current(req, issue._id) });
};
