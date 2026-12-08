const { v4: uuidv4 } = require('uuid');
const mongoose = require('mongoose');
const Issue = require('../models/Issue');
const Label = require('../models/Label');
const Sprint = require('../models/Sprint');
const IssueComment = require('../models/IssueComment');
const IssueHistory = require('../models/IssueHistory');
const IssueLink = require('../models/IssueLink');
const Attachment = require('../models/Attachment');
const Project = require('../models/Project');
const { TestingJob } = require('../models/TestingLab');
const Notification = require('../models/Notification');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse, paginationMeta } = require('../utils/response');
const { emitToOrg, emitToIssue } = require('../sockets/socketService');
const { evaluateRules } = require('../services/automationService');

const DEFAULT_WORKFLOW = [
  'intake', 'new', 'triaged', 'assigned', 'in_progress', 'in_review',
  'ready_for_qa', 'verified', 'resolved', 'closed', 'reopened', 'investigation',
];

const ALLOWED_TRANSITIONS = {
  intake: ['new'],
  new: ['triaged', 'assigned', 'closed'],
  triaged: ['assigned', 'investigation', 'closed'],
  assigned: ['in_progress', 'investigation', 'closed'],
  in_progress: ['in_review', 'assigned', 'investigation'],
  in_review: ['in_progress', 'ready_for_qa', 'investigation'],
  ready_for_qa: ['verified', 'in_progress', 'in_review'],
  verified: ['resolved', 'ready_for_qa'],
  resolved: ['closed', 'reopened'],
  closed: ['reopened'],
  reopened: ['assigned', 'investigation', 'in_progress'],
  investigation: ['assigned', 'in_progress', 'closed'],
};

// Generate next issue number atomically
const getNextIssueNumber = async (projectId) => {
  const project = await Project.findByIdAndUpdate(
    projectId,
    { $inc: { issueCounter: 1 } },
    { new: true, select: 'issueCounter key' }
  );
  return { number: project.issueCounter, key: project.key };
};

// POST /api/v1/issues
exports.createIssue = async (req, res) => {
  const orgId = req.orgId;
  const {
    project: projectId, type, title, description, stepsToReproduce,
    expectedResult, actualResult, environment, severity, priority,
    assignee, labels, affectedVersions, reproducibility, isConfidential,
    isCustomerVisible, estimate, dueDate, epic, sprint, parent,
  } = req.body;

  if (!projectId || !title) throw new AppError('Project and title are required', 400, 'VALIDATION_ERROR');

  const project = await Project.findOne({ _id: projectId, organization: orgId, status: 'active' });
  if (!project) throw new AppError('Project not found', 404, 'NOT_FOUND');

  const { number, key } = await getNextIssueNumber(projectId);
  const identifier = `${key}-${String(number).padStart(3, '0')}`;

  const issue = await Issue.create({
    organization: orgId,
    project: projectId,
    number,
    identifier,
    type: type || 'bug',
    title,
    description,
    stepsToReproduce,
    expectedResult,
    actualResult,
    environment,
    severity: severity || 'medium',
    priority: priority || 'medium',
    status: 'new',
    assignee,
    reporter: req.userId,
    labels,
    affectedVersions,
    reproducibility: reproducibility || 'always',
    isConfidential: isConfidential || false,
    isCustomerVisible: isCustomerVisible || false,
    estimate,
    dueDate,
    epic,
    sprint,
    parent,
  });

  // Record history
  await IssueHistory.create({
    organization: orgId,
    issue: issue._id,
    actor: req.userId,
    action: 'created',
    changes: [],
  });

  // Audit event
  await AuditEvent.create({
    eventId: uuidv4(),
    organization: orgId,
    actor: req.userId,
    type: 'issue.created',
    aggregateType: 'Issue',
    aggregateId: issue._id.toString(),
    action: 'create',
    metadata: { identifier, title, severity, priority },
  });

  // Notify assignee
  if (assignee && assignee.toString() !== req.userId.toString()) {
    await Notification.create({
      organization: orgId,
      recipient: assignee,
      actor: req.userId,
      type: 'issue_assigned',
      title: `You've been assigned ${identifier}`,
      body: title,
      link: `/issues/${issue._id}`,
      metadata: { issueId: issue._id, identifier },
    });
    emitToOrg(orgId, 'notification:new', { recipientId: assignee });
  }

  // Real-time update
  emitToOrg(orgId, 'issue:created', { issue: issue.toJSON() });

  // Slack (if this org connected it and subscribed to new issues / critical issues). Not awaited; never throws.
  require('../services/integrations/slackService').notifyEvent(orgId, 'issue_created', {
    identifier, title, severity: issue.severity, priority: issue.priority, type: issue.type,
    url: `${(process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '')}/issues/${issue._id}`,
    reporter: [req.user?.firstName, req.user?.lastName].filter(Boolean).join(' ') || undefined,
  });

  // Evaluate active automation rules for this trigger
  evaluateRules('issue.created', {
    orgId,
    projectId,
    entity: issue,
    actorId: req.userId,
  }).catch(() => {});

  const populated = await Issue.findById(issue._id)
    .populate('reporter', 'firstName lastName email avatar')
    .populate('assignee', 'firstName lastName email avatar')
    .populate('labels', 'name color');

  return successResponse(res, { issue: populated }, 201);
};

// GET /api/v1/issues
exports.getIssues = async (req, res) => {
  const orgId = req.orgId;
  const {
    page = 1, limit = 25, search, project, status, severity, priority,
    assignee, reporter, type, sprint, epic, sort = '-updatedAt',
    isConfidential,
  } = req.query;

  const query = { organization: orgId, deletedAt: null };
  if (project) query.project = project;
  if (status) query.status = { $in: status.split(',') };
  if (severity) query.severity = { $in: severity.split(',') };
  if (priority) query.priority = { $in: priority.split(',') };
  if (assignee) query.assignee = assignee;
  if (reporter) query.reporter = reporter;
  if (type) query.type = type;
  if (sprint) query.sprint = sprint;
  if (epic) query.epic = epic;
  if (isConfidential !== undefined) query.isConfidential = isConfidential === 'true';

  if (search) {
    query.$or = [
      { title: { $regex: search, $options: 'i' } },
      { identifier: { $regex: search, $options: 'i' } },
      { description: { $regex: search, $options: 'i' } },
    ];
  }

  // Non-admins can't see confidential issues unless they're the assignee/reporter
  if (!['org_owner', 'org_admin', 'project_manager'].includes(req.orgRole)) {
    query.$or = [
      { isConfidential: false },
      { assignee: req.userId },
      { reporter: req.userId },
    ];
  }

  const [issues, total] = await Promise.all([
    Issue.find(query)
      .populate('reporter', 'firstName lastName email avatar')
      .populate('assignee', 'firstName lastName email avatar')
      .populate('labels', 'name color')
      .populate('project', 'name key')
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    Issue.countDocuments(query),
  ]);

  return successResponse(res, { issues }, 200, paginationMeta(total, page, limit));
};

// GET /api/v1/issues/:id
exports.getIssue = async (req, res) => {
  const orgId = req.orgId;
  const issue = await Issue.findOne({ _id: req.params.id, organization: orgId, deletedAt: null })
    .populate('reporter', 'firstName lastName email avatar')
    .populate('assignee', 'firstName lastName email avatar')
    .populate('triageBy', 'firstName lastName email avatar')
    .populate('labels', 'name color')
    .populate('project', 'name key settings')
    .populate('epic', 'identifier title')
    .populate('sprint', 'name status')
    .populate('duplicateOf', 'identifier title status')
    .populate('watchers', 'firstName lastName email avatar');

  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');

  // Check confidential access
  if (issue.isConfidential && !['org_owner', 'org_admin', 'project_manager'].includes(req.orgRole)) {
    const isInvolved = issue.assignee?._id.toString() === req.userId || issue.reporter._id.toString() === req.userId;
    if (!isInvolved) throw new AppError('Access denied', 403, 'FORBIDDEN');
  }

  // Get link count and optional Testing Lab origin
  const [linkCount, labJob] = await Promise.all([
    IssueLink.countDocuments({
      $or: [{ sourceIssue: issue._id }, { targetIssue: issue._id }],
      deletedAt: null,
    }),
    TestingJob.findOne({ organization: orgId, detectedBugs: issue._id })
      .select('_id jobType websiteName projectDisplayName targetUrl zipFileName status passRate createdAt')
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  return successResponse(res, { issue: { ...issue.toJSON(), linkCount, labJob: labJob || null } });
};

// PUT /api/v1/issues/:id
exports.updateIssue = async (req, res) => {
  const orgId = req.orgId;
  const issue = await Issue.findOne({ _id: req.params.id, organization: orgId, deletedAt: null });
  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');

  // Optimistic concurrency
  if (req.body.version !== undefined && req.body.version !== issue.version) {
    throw new AppError('Stale update — the issue has been modified. Please refresh and try again.', 409, 'CONFLICT');
  }

  const changes = [];
  const allowedFields = [
    'title', 'description', 'stepsToReproduce', 'expectedResult', 'actualResult',
    'environment', 'severity', 'priority', 'assignee', 'labels', 'affectedVersions',
    'fixedInVersion', 'reproducibility', 'isConfidential', 'isCustomerVisible',
    'estimate', 'dueDate', 'epic', 'sprint', 'resolutionReason',
  ];

  const prevAssignee = issue.assignee?.toString();

  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined && JSON.stringify(issue[field]) !== JSON.stringify(req.body[field])) {
      changes.push({ field, oldValue: issue[field], newValue: req.body[field] });
      issue[field] = req.body[field];
    }
  });

  issue.version = (issue.version || 1) + 1;
  await issue.save();

  if (changes.length > 0) {
    await IssueHistory.create({
      organization: orgId,
      issue: issue._id,
      actor: req.userId,
      action: 'updated',
      changes,
    });

    // Notify new assignee
    const newAssignee = issue.assignee?.toString();
    if (newAssignee && newAssignee !== prevAssignee && newAssignee !== req.userId) {
      await Notification.create({
        organization: orgId,
        recipient: issue.assignee,
        actor: req.userId,
        type: 'issue_assigned',
        title: `You've been assigned ${issue.identifier}`,
        body: issue.title,
        link: `/issues/${issue._id}`,
      });
      emitToOrg(orgId, 'notification:new', { recipientId: issue.assignee });
    }

    emitToIssue(issue._id.toString(), 'issue:updated', { issueId: issue._id, changes });

    // Regenerate an existing AI fix prompt when bug details it depends on changed (background, best effort)
    require('../services/lab/bugFixPromptService')
      .onIssueUpdated(orgId, issue._id, changes.map((c) => c.field), req.userId)
      .catch(() => {});
  }

  const populated = await Issue.findById(issue._id)
    .populate('reporter', 'firstName lastName email avatar')
    .populate('assignee', 'firstName lastName email avatar')
    .populate('labels', 'name color')
    .populate('project', 'name key');

  return successResponse(res, { issue: populated });
};

// POST /api/v1/issues/:id/transitions
exports.transitionIssue = async (req, res) => {
  const orgId = req.orgId;
  const { status: newStatus, comment, resolutionReason } = req.body;

  const issue = await Issue.findOne({ _id: req.params.id, organization: orgId, deletedAt: null });
  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');

  // Determine allowed transitions: check project custom workflow or fall back to default
  let allowedNext = ALLOWED_TRANSITIONS[issue.status] || [];
  if (issue.project) {
    try {
      const { Workflow } = require('../models/Workflow');
      const customWorkflow = await Workflow.findOne({
        organization: orgId,
        $or: [{ project: issue.project }, { isDefault: true }],
        deletedAt: null,
      }).populate('currentVersion');

      if (customWorkflow?.currentVersion?.transitions?.length > 0) {
        const customTransitions = customWorkflow.currentVersion.transitions
          .filter((t) => t.from === issue.status)
          .map((t) => t.to);
        if (customTransitions.length > 0) {
          allowedNext = customTransitions;
        }
      }
    } catch (_) {}
  }

  if (!allowedNext.includes(newStatus)) {
    throw new AppError(
      `Invalid transition from '${issue.status}' to '${newStatus}'. Allowed: ${allowedNext.join(', ')}`,
      409,
      'WORKFLOW_TRANSITION_INVALID',
      [{ field: 'status', reason: `Cannot transition from ${issue.status} to ${newStatus}` }]
    );
  }

  // Critical issue close requires resolution reason
  if (newStatus === 'closed' && issue.severity === 'critical' && !resolutionReason) {
    throw new AppError('Resolution reason required when closing a critical issue', 422, 'RESOLUTION_REASON_REQUIRED');
  }

  const oldStatus = issue.status;
  issue.status = newStatus;
  issue.version = (issue.version || 1) + 1;

  if (newStatus === 'resolved') issue.resolvedAt = new Date();
  if (newStatus === 'closed') issue.closedAt = new Date();
  if (resolutionReason) issue.resolutionReason = resolutionReason;

  await issue.save();

  await IssueHistory.create({
    organization: orgId,
    issue: issue._id,
    actor: req.userId,
    action: 'status_changed',
    changes: [{ field: 'status', oldValue: oldStatus, newValue: newStatus }],
    metadata: { comment, resolutionReason },
  });

  if (comment) {
    await IssueComment.create({
      organization: orgId,
      issue: issue._id,
      author: req.userId,
      body: comment,
      isInternal: true,
    });
  }

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: orgId,
    actor: req.userId,
    type: 'issue.transitioned',
    aggregateType: 'Issue',
    aggregateId: issue._id.toString(),
    action: 'transition',
    metadata: { from: oldStatus, to: newStatus, identifier: issue.identifier },
  });

  // Notify watchers
  const watcherIds = issue.watchers.filter((w) => w.toString() !== req.userId);
  if (watcherIds.length > 0) {
    await Notification.insertMany(watcherIds.map((w) => ({
      organization: orgId,
      recipient: w,
      actor: req.userId,
      type: 'issue_status_changed',
      title: `${issue.identifier} moved to ${newStatus}`,
      body: issue.title,
      link: `/issues/${issue._id}`,
    })));
    watcherIds.forEach((w) => emitToOrg(orgId, 'notification:new', { recipientId: w }));
  }

  emitToIssue(issue._id.toString(), 'issue:transitioned', { issueId: issue._id, oldStatus, newStatus });

  // Evaluate active automation rules for status change
  evaluateRules('issue.status_changed', {
    orgId,
    projectId: issue.project,
    entity: issue,
    actorId: req.userId,
  }).catch(() => {});

  return successResponse(res, { issue: { ...issue.toJSON(), allowedTransitions: allowedNext } });
};

// POST /api/v1/issues/:id/comments
exports.addComment = async (req, res) => {
  const orgId = req.orgId;
  const { body, isInternal = false, parentComment } = req.body;

  if (!body) throw new AppError('Comment body required', 400, 'VALIDATION_ERROR');

  const issue = await Issue.findOne({ _id: req.params.id, organization: orgId, deletedAt: null });
  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');

  // Customer portal users cannot post internal comments
  if (isInternal && req.orgRole === 'customer') throw new AppError('Customers cannot post internal comments', 403, 'FORBIDDEN');

  // Parse mentions @username
  const mentionRegex = /@\[([^\]]+)\]\(([^)]+)\)/g;
  const mentions = [];
  let match;
  while ((match = mentionRegex.exec(body)) !== null) {
    mentions.push(match[2]); // userId
  }

  const comment = await IssueComment.create({
    organization: orgId,
    issue: issue._id,
    author: req.userId,
    body,
    isInternal,
    parentComment,
    mentions,
  });

  await IssueHistory.create({
    organization: orgId,
    issue: issue._id,
    actor: req.userId,
    action: 'commented',
    metadata: { commentId: comment._id, isInternal },
  });

  // Notify watchers (not internal to external users)
  if (!isInternal) {
    const watcherIds = issue.watchers.filter((w) => w.toString() !== req.userId.toString());
    if (watcherIds.length) {
      await Notification.insertMany(watcherIds.map((w) => ({
        organization: orgId,
        recipient: w,
        actor: req.userId,
        type: 'issue_commented',
        title: `New comment on ${issue.identifier}`,
        body: body.substring(0, 100),
        link: `/issues/${issue._id}`,
      })));
    }
  }

  // Notify mentions
  for (const mentionedUserId of mentions) {
    if (mentionedUserId !== req.userId) {
      await Notification.create({
        organization: orgId,
        recipient: mentionedUserId,
        actor: req.userId,
        type: 'issue_mentioned',
        title: `You were mentioned in ${issue.identifier}`,
        body: body.substring(0, 100),
        link: `/issues/${issue._id}`,
      });
      emitToOrg(orgId, 'notification:new', { recipientId: mentionedUserId });
    }
  }

  emitToIssue(issue._id.toString(), 'comment:added', { comment: comment.toJSON() });

  const populated = await IssueComment.findById(comment._id).populate('author', 'firstName lastName email avatar');
  return successResponse(res, { comment: populated }, 201);
};

// GET /api/v1/issues/:id/comments
exports.getComments = async (req, res) => {
  const orgId = req.orgId;
  const issue = await Issue.findOne({ _id: req.params.id, organization: orgId, deletedAt: null });
  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');

  const query = { issue: issue._id, deletedAt: null };
  // Customers cannot see internal comments
  if (req.orgRole === 'customer') query.isInternal = false;

  const comments = await IssueComment.find(query)
    .populate('author', 'firstName lastName email avatar')
    .populate('mentions', 'firstName lastName email')
    .sort({ createdAt: 1 });

  return successResponse(res, { comments });
};

// GET /api/v1/issues/:id/history
exports.getHistory = async (req, res) => {
  const orgId = req.orgId;
  const history = await IssueHistory.find({ organization: orgId, issue: req.params.id })
    .populate('actor', 'firstName lastName email avatar')
    .sort({ createdAt: -1 });

  return successResponse(res, { history });
};

// POST /api/v1/issues/:id/watchers
exports.addWatcher = async (req, res) => {
  const orgId = req.orgId;
  await Issue.findOneAndUpdate(
    { _id: req.params.id, organization: orgId },
    { $addToSet: { watchers: req.userId } }
  );
  return successResponse(res, { message: 'Watching issue' });
};

// DELETE /api/v1/issues/:id/watchers
exports.removeWatcher = async (req, res) => {
  const orgId = req.orgId;
  await Issue.findOneAndUpdate(
    { _id: req.params.id, organization: orgId },
    { $pull: { watchers: req.userId } }
  );
  return successResponse(res, { message: 'Unwatched issue' });
};

// POST /api/v1/issues/:id/links
exports.linkIssue = async (req, res) => {
  const orgId = req.orgId;
  const { targetIssue, linkType } = req.body;

  if (req.params.id === targetIssue) throw new AppError('Cannot link issue to itself', 400, 'INVALID_LINK');

  const [source, target] = await Promise.all([
    Issue.findOne({ _id: req.params.id, organization: orgId }),
    Issue.findOne({ _id: targetIssue, organization: orgId }),
  ]);

  if (!source || !target) throw new AppError('One or both issues not found', 404, 'NOT_FOUND');

  const link = await IssueLink.create({
    organization: orgId,
    sourceIssue: source._id,
    targetIssue: target._id,
    linkType,
    createdBy: req.userId,
  });

  await IssueHistory.create({
    organization: orgId,
    issue: source._id,
    actor: req.userId,
    action: 'linked',
    metadata: { targetIdentifier: target.identifier, linkType },
  });

  return successResponse(res, { link }, 201);
};

// POST /api/v1/issues/:id/attachments
exports.addAttachment = async (req, res) => {
  const orgId = req.orgId;
  const issue = await Issue.findOne({ _id: req.params.id, organization: orgId, deletedAt: null });
  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');

  if (!req.file) throw new AppError('No file uploaded', 400, 'NO_FILE');

  const attachment = await Attachment.create({
    organization: orgId,
    issue: issue._id,
    uploader: req.userId,
    originalName: req.file.originalname,
    storedName: req.file.filename,
    mimeType: req.file.mimetype,
    size: req.file.size,
    path: req.file.path,
    url: `/api/v1/attachments/${req.file.filename}`,
  });

  await IssueHistory.create({
    organization: orgId,
    issue: issue._id,
    actor: req.userId,
    action: 'attachment_added',
    metadata: { filename: req.file.originalname, attachmentId: attachment._id },
  });

  return successResponse(res, { attachment }, 201);
};

// GET /api/v1/issues/:id/attachments
exports.getAttachments = async (req, res) => {
  const orgId = req.orgId;
  const attachments = await Attachment.find({ organization: orgId, issue: req.params.id, deletedAt: null })
    .populate('uploader', 'firstName lastName email')
    .sort({ createdAt: -1 });
  return successResponse(res, { attachments });
};

// DELETE /api/v1/issues/:id
exports.deleteIssue = async (req, res) => {
  const orgId = req.orgId;
  if (!['org_owner', 'org_admin', 'project_manager'].includes(req.orgRole)) {
    throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');
  }

  const issue = await Issue.findOne({ _id: req.params.id, organization: orgId, deletedAt: null });
  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');

  issue.deletedAt = new Date();
  issue.deletedBy = req.userId;
  await issue.save();

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: orgId,
    actor: req.userId,
    type: 'issue.deleted',
    aggregateType: 'Issue',
    aggregateId: issue._id.toString(),
    action: 'delete',
    metadata: { identifier: issue.identifier },
  });

  return successResponse(res, { message: 'Issue deleted' });
};

