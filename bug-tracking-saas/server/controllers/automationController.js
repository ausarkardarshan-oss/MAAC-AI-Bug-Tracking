const AutomationRule = require('../models/AutomationRule');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse, paginationMeta } = require('../utils/response');
const { v4: uuidv4 } = require('uuid');

// GET /api/v1/automations
exports.getRules = async (req, res) => {
  const { project, page = 1, limit = 20 } = req.query;
  const query = { organization: req.orgId };
  if (project) query.project = project;

  const [rules, total] = await Promise.all([
    AutomationRule.find(query)
      .populate('project', 'name key')
      .populate('createdBy', 'firstName lastName')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    AutomationRule.countDocuments(query),
  ]);

  return successResponse(res, { rules }, 200, paginationMeta(total, page, limit));
};

// POST /api/v1/automations
exports.createRule = async (req, res) => {
  const { name, description, project, trigger, conditions, actions, isActive } = req.body;
  if (!name || !trigger) throw new AppError('Name and trigger are required', 400, 'VALIDATION_ERROR');

  const rule = await AutomationRule.create({
    organization: req.orgId,
    project: project || null,
    name,
    description,
    trigger,
    conditions: conditions || [],
    actions: actions || [],
    isActive: isActive !== undefined ? isActive : true,
    createdBy: req.userId,
  });

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: req.orgId,
    actor: req.userId,
    type: 'automation.rule_created',
    aggregateType: 'AutomationRule',
    aggregateId: rule._id.toString(),
    action: 'create',
    metadata: { name, trigger },
  });

  return successResponse(res, { rule }, 201);
};

// GET /api/v1/automations/:id
exports.getRule = async (req, res) => {
  const rule = await AutomationRule.findOne({ _id: req.params.id, organization: req.orgId })
    .populate('project', 'name key')
    .populate('createdBy', 'firstName lastName email');

  if (!rule) throw new AppError('Automation rule not found', 404, 'NOT_FOUND');
  return successResponse(res, { rule });
};

// PUT /api/v1/automations/:id
exports.updateRule = async (req, res) => {
  const rule = await AutomationRule.findOne({ _id: req.params.id, organization: req.orgId });
  if (!rule) throw new AppError('Automation rule not found', 404, 'NOT_FOUND');

  const allowedFields = ['name', 'description', 'isActive', 'conditions', 'actions', 'trigger', 'project'];
  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) rule[field] = req.body[field];
  });

  await rule.save();
  return successResponse(res, { rule });
};

// DELETE /api/v1/automations/:id
exports.deleteRule = async (req, res) => {
  const rule = await AutomationRule.findOneAndDelete({ _id: req.params.id, organization: req.orgId });
  if (!rule) throw new AppError('Automation rule not found', 404, 'NOT_FOUND');

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: req.orgId,
    actor: req.userId,
    type: 'automation.rule_deleted',
    aggregateType: 'AutomationRule',
    aggregateId: rule._id.toString(),
    action: 'delete',
    metadata: { name: rule.name },
  });

  return successResponse(res, { message: 'Rule deleted successfully' });
};

