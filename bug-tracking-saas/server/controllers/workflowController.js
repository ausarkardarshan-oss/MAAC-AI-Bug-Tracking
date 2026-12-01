const { v4: uuidv4 } = require('uuid');
const { Workflow, WorkflowVersion } = require('../models/Workflow');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse } = require('../utils/response');

// GET /api/v1/workflows
exports.getWorkflows = async (req, res) => {
  const { project } = req.query;
  const query = { organization: req.orgId, deletedAt: null };
  if (project) query.project = project;

  const workflows = await Workflow.find(query)
    .populate('currentVersion')
    .sort({ createdAt: -1 })
    .lean();

  return successResponse(res, { workflows });
};

// POST /api/v1/workflows
exports.createWorkflow = async (req, res) => {
  const { project, name, description, isDefault, statuses, transitions } = req.body;
  if (!name) throw new AppError('Workflow name required', 400, 'VALIDATION_ERROR');

  const workflow = await Workflow.create({
    organization: req.orgId,
    project,
    name,
    description,
    isDefault: isDefault || false,
    createdBy: req.userId,
  });

  const defaultStatuses = statuses || [
    { name: 'new', label: 'New', category: 'todo', isInitial: true, order: 0 },
    { name: 'triaged', label: 'Triaged', category: 'todo', order: 1 },
    { name: 'in_progress', label: 'In Progress', category: 'in_progress', order: 2 },
    { name: 'ready_for_qa', label: 'Ready for QA', category: 'in_progress', order: 3 },
    { name: 'resolved', label: 'Resolved', category: 'done', isFinal: true, order: 4 },
    { name: 'closed', label: 'Closed', category: 'done', isFinal: true, order: 5 },
  ];

  const defaultTransitions = transitions || [
    { from: 'new', to: 'triaged' },
    { from: 'triaged', to: 'in_progress' },
    { from: 'in_progress', to: 'ready_for_qa' },
    { from: 'ready_for_qa', to: 'resolved' },
    { from: 'resolved', to: 'closed' },
    { from: 'closed', to: 'new' },
  ];

  const version = await WorkflowVersion.create({
    workflow: workflow._id,
    organization: req.orgId,
    version: 1,
    statuses: defaultStatuses,
    transitions: defaultTransitions,
    isPublished: true,
    publishedAt: new Date(),
    publishedBy: req.userId,
    createdBy: req.userId,
  });

  workflow.currentVersion = version._id;
  await workflow.save();

  return successResponse(res, { workflow, version }, 201);
};

// GET /api/v1/workflows/:id
exports.getWorkflow = async (req, res) => {
  const workflow = await Workflow.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null })
    .populate('currentVersion');

  if (!workflow) throw new AppError('Workflow not found', 404, 'NOT_FOUND');
  const versions = await WorkflowVersion.find({ workflow: workflow._id }).sort({ version: -1 }).lean();

  return successResponse(res, { workflow, versions });
};

// POST /api/v1/workflows/:id/publish
exports.publishWorkflowVersion = async (req, res) => {
  const { statuses, transitions } = req.body;
  const workflow = await Workflow.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null });
  if (!workflow) throw new AppError('Workflow not found', 404, 'NOT_FOUND');

  const latest = await WorkflowVersion.findOne({ workflow: workflow._id }).sort({ version: -1 });
  const nextVersionNum = (latest?.version || 0) + 1;

  const version = await WorkflowVersion.create({
    workflow: workflow._id,
    organization: req.orgId,
    version: nextVersionNum,
    statuses: statuses || latest.statuses,
    transitions: transitions || latest.transitions,
    isPublished: true,
    publishedAt: new Date(),
    publishedBy: req.userId,
    createdBy: req.userId,
  });

  workflow.currentVersion = version._id;
  await workflow.save();

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: req.orgId,
    actor: req.userId,
    type: 'workflow.published',
    aggregateType: 'Workflow',
    aggregateId: workflow._id.toString(),
    action: 'publish_version',
    metadata: { version: nextVersionNum },
  });

  return successResponse(res, { version });
};

