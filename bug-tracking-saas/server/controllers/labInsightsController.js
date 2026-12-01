/**
 * Testing Lab insights: developer assignment, Excel export, email reports, health score, AI Innovation Hub.
 * All queries are organization-scoped; permissions enforced in routes/testingLab.js.
 */
const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');
const Issue = require('../models/Issue');
const Project = require('../models/Project');
const AuditEvent = require('../models/AuditEvent');
const { TestingEmailHistory, AIImprovementSuggestion, TestingCheck } = require('../models/TestingLab');
const { AppError, successResponse, paginationMeta } = require('../utils/response');
const { recommendAssignees, assignIssue, assignableMembers } = require('../services/lab/bugAssignmentService');
const { exportBugsWorkbook } = require('../services/lab/excelExportService');
const { sendJobReport } = require('../services/lab/reportEmailService');
const { getProjectHealth } = require('../services/lab/healthScoreService');
const { generateSuggestions, convertSuggestion } = require('../services/lab/innovationService');
const { validateAssignee } = require('../services/lab/bugAssignmentService');
const { emitToUser } = require('../sockets/socketService');

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));
const audit = (req, type, aggregateType, id, metadata) => AuditEvent.create({ eventId: uuidv4(), organization: req.orgId, actor: req.userId, actorRole: req.orgRole, type, aggregateType, aggregateId: String(id), action: type.split('.').pop(), metadata, requestId: req.id }).catch(() => {});

const requireProject = async (req, id) => {
  if (!isId(id)) throw new AppError('Project is required', 400, 'VALIDATION_ERROR');
  const p = await Project.findOne({ _id: id, organization: req.orgId, status: { $ne: 'deleted' } }).lean();
  if (!p) throw new AppError('Project not found', 404, 'NOT_FOUND');
  return p;
};

// ── Assignment ──────────────────────────────────────────────────────────────
exports.getAssignees = async (req, res) => {
  const members = await assignableMembers(req.orgId);
  return successResponse(res, { members: members.map((m) => ({ user: m.user, role: m.role })) });
};

exports.recommend = async (req, res) => {
  if (!isId(req.params.issueId)) throw new AppError('Issue not found', 404, 'NOT_FOUND');
  const issue = await Issue.findOne({ _id: req.params.issueId, organization: req.orgId, deletedAt: null }).select('project description').lean();
  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');
  const check = await TestingCheck.findOne({ organization: req.orgId, linkedIssue: issue._id }).select('category').lean();
  const category = check?.category || (String(issue.description || '').match(/\*\*Category:\*\*\s*([A-Za-z ]+)/) || [])[1]?.trim();
  const recommendations = await recommendAssignees({ orgId: req.orgId, projectId: issue.project, category });
  return successResponse(res, { category: category || null, recommendations, basis: 'score = 3 × resolved issues of this category in the project − open assigned issues (+1 developer role)' });
};

exports.assign = async (req, res) => {
  const { assignee, confirmOverwrite } = req.body;
  const { issue, changed } = await assignIssue({
    orgId: req.orgId, issueId: req.params.issueId, assigneeId: assignee, actorId: req.userId, confirmOverwrite: confirmOverwrite === true,
    emit: (uid, data) => emitToUser(uid, 'notification:new', data),
  });
  const populated = await Issue.findById(issue._id).select('identifier title status assignee').populate('assignee', 'firstName lastName email').lean();
  return successResponse(res, { issue: populated, changed });
};

exports.bulkAssign = async (req, res) => {
  const { issueIds, assignee, confirmOverwrite } = req.body;
  if (!Array.isArray(issueIds) || !issueIds.length || issueIds.length > 100) throw new AppError('Select 1–100 issues', 400, 'VALIDATION_ERROR');
  await validateAssignee(req.orgId, assignee);
  const results = [];
  for (const id of issueIds) {
    try {
      const r = await assignIssue({ orgId: req.orgId, issueId: id, assigneeId: assignee, actorId: req.userId, confirmOverwrite: confirmOverwrite === true, emit: (uid, data) => emitToUser(uid, 'notification:new', data) });
      results.push({ issueId: id, status: r.changed ? 'assigned' : 'unchanged' });
    } catch (e) {
      results.push({ issueId: id, status: e.code === 'ASSIGNMENT_CONFLICT' ? 'conflict' : 'error', message: e.message });
    }
  }
  return successResponse(res, { results });
};

// ── Excel export ────────────────────────────────────────────────────────────
exports.exportBugs = async (req, res) => {
  const q = { ...req.query, ...(req.body || {}) };
  const ids = Array.isArray(q.ids) ? q.ids : q.ids ? String(q.ids).split(',') : [];
  if (q.project) await requireProject(req, q.project);
  const { buffer, count, fileName } = await exportBugsWorkbook(req.orgId, { ids, job: isId(q.job) ? q.job : undefined, project: q.project, assignee: q.assignee, severity: q.severity, status: q.status });
  await audit(req, 'testing_lab.report.exported', 'Report', q.job || q.project || 'all', { count, filters: { job: q.job, project: q.project, assignee: q.assignee, severity: q.severity, ids: ids.length } });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('X-Bug-Count', String(count));
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Bug-Count');
  return res.send(buffer);
};

// ── Email report ────────────────────────────────────────────────────────────
exports.emailReport = async (req, res) => {
  const { modes = [], recipients = [], includeExcel = true } = req.body || {};
  const allowed = ['assigned', 'project_managers', 'qa_team'];
  if (!Array.isArray(modes) || modes.some((m) => !allowed.includes(m))) throw new AppError('Invalid recipient group', 400, 'VALIDATION_ERROR');
  if (!Array.isArray(recipients) || recipients.length > 25) throw new AppError('Invalid recipients', 400, 'VALIDATION_ERROR');
  const out = await sendJobReport({ orgId: req.orgId, jobId: req.params.jobId, userId: req.userId, modes, custom: recipients, includeExcel: includeExcel !== false });
  await audit(req, 'testing_lab.report.emailed', 'TestingJob', req.params.jobId, { reportId: out.reportId, results: out.results.map((r) => ({ email: r.email, status: r.status })) });
  const sent = out.results.filter((r) => r.status === 'sent').length;
  return successResponse(res, { ...out, sent, failed: out.results.filter((r) => r.status === 'failed').length, skipped: out.results.filter((r) => r.status === 'skipped').length }, sent ? 200 : out.smtpConfigured ? 502 : 200);
};

exports.emailHistory = async (req, res) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
  const f = { organization: req.orgId };
  if (isId(req.query.job)) f.job = req.query.job;
  if (isId(req.query.project)) f.project = req.query.project;
  const [rows, total] = await Promise.all([
    TestingEmailHistory.find(f).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('sentBy', 'firstName lastName email').populate('job', 'testingProjectName websiteName projectDisplayName').lean(),
    TestingEmailHistory.countDocuments(f),
  ]);
  return successResponse(res, { history: rows }, 200, paginationMeta(total, page, limit));
};

// ── Health score ────────────────────────────────────────────────────────────
exports.health = async (req, res) => {
  const p = await requireProject(req, req.query.project);
  const health = await getProjectHealth(req.orgId, p._id);
  return successResponse(res, { project: { _id: p._id, name: p.name, key: p.key }, ...health });
};

// ── AI Innovation Hub ───────────────────────────────────────────────────────
exports.generateIdeas = async (req, res) => {
  const p = await requireProject(req, req.body.project);
  const out = await generateSuggestions({ orgId: req.orgId, projectId: p._id, jobId: isId(req.body.job) ? req.body.job : undefined, userId: req.userId });
  await audit(req, 'ai_suggestion.generated', 'Project', p._id, { count: out.suggestions.length, job: String(out.basedOnJob), tokens: out.usage.totalTokens });
  return successResponse(res, out, 201);
};

exports.listIdeas = async (req, res) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
  const f = { organization: req.orgId };
  if (isId(req.query.project)) f.project = req.query.project;
  if (req.query.status) f.status = { $in: String(req.query.status).split(',') };
  if (req.query.category) f.category = req.query.category;
  const [ideas, total, byStatus] = await Promise.all([
    AIImprovementSuggestion.find(f).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      .populate('project', 'name key').populate('convertedIssue', 'identifier title status').populate('assignee', 'firstName lastName email').populate('reviewedBy', 'firstName lastName').lean(),
    AIImprovementSuggestion.countDocuments(f),
    AIImprovementSuggestion.aggregate([{ $match: { organization: new mongoose.Types.ObjectId(String(req.orgId)), ...(f.project ? { project: new mongoose.Types.ObjectId(String(f.project)) } : {}) } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  return successResponse(res, { suggestions: ideas, counts: Object.fromEntries(byStatus.map((b) => [b._id, b.n])) }, 200, paginationMeta(total, page, limit));
};

exports.reviewIdea = async (req, res) => {
  const { status, reviewNote, assignee } = req.body;
  if (!isId(req.params.id)) throw new AppError('Suggestion not found', 404, 'NOT_FOUND');
  const s = await AIImprovementSuggestion.findOne({ _id: req.params.id, organization: req.orgId });
  if (!s) throw new AppError('Suggestion not found', 404, 'NOT_FOUND');
  if (status !== undefined) {
    if (!['new', 'reviewed', 'accepted', 'rejected'].includes(status)) throw new AppError('Invalid status (use "convert" to create a task)', 400, 'VALIDATION_ERROR');
    if (s.status === 'converted') throw new AppError('Converted suggestions cannot change status', 409, 'ALREADY_CONVERTED');
    s.status = status;
  }
  if (assignee !== undefined) {
    if (assignee) await validateAssignee(req.orgId, assignee);
    s.assignee = assignee || undefined;
  }
  if (reviewNote !== undefined) s.reviewNote = String(reviewNote).slice(0, 1000);
  s.reviewedBy = req.userId;
  s.reviewedAt = new Date();
  await s.save();
  await audit(req, 'ai_suggestion.reviewed', 'AIImprovementSuggestion', s._id, { status: s.status });
  return successResponse(res, { suggestion: s });
};

exports.convertIdea = async (req, res) => {
  const { type = 'improvement', assignee } = req.body || {};
  const out = await convertSuggestion({ orgId: req.orgId, id: req.params.id, userId: req.userId, type, assignee });
  if (assignee && String(assignee) !== String(req.userId)) emitToUser(String(assignee), 'notification:new', { title: `New task ${out.issue.identifier}`, link: `/issues/${out.issue._id}` });
  return successResponse(res, { suggestion: out.suggestion, issue: { _id: out.issue._id, identifier: out.issue.identifier, title: out.issue.title, type: out.issue.type } }, 201);
};
