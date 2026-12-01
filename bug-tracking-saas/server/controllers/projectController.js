const { v4: uuidv4 } = require('uuid');
const mongoose = require('mongoose');
const Project = require('../models/Project');
const Membership = require('../models/Membership');
const Issue = require('../models/Issue');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse, paginationMeta } = require('../utils/response');

// POST /api/v1/projects
exports.createProject = async (req, res) => {
  const { name, key, description, workspace, visibility, settings } = req.body;
  const orgId = req.orgId;

  if (!name || !key) throw new AppError('Name and key are required', 400, 'VALIDATION_ERROR');

  const cleanKey = key.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleanKey || cleanKey.length > 10) throw new AppError('Project key must be 1-10 uppercase letters/numbers', 400, 'VALIDATION_ERROR');

  const existing = await Project.findOne({ organization: orgId, key: cleanKey });
  if (existing) throw new AppError('Project key already in use', 409, 'DUPLICATE_KEY', [{ field: 'key', reason: 'already_exists' }]);

  // --- Plan project limit enforcement ---
  const Organization = require('../models/Organization');
  const org = await Organization.findById(orgId).select('projectLimit plan');
  if (org) {
    const projectsUsed = await Project.countDocuments({ organization: orgId, status: { $ne: 'deleted' } });
    const projectLimit = org.projectLimit || 3; // Default free plan limit
    if (projectsUsed >= projectLimit) {
      throw new AppError(
        `Project limit reached (${projectsUsed}/${projectLimit}). Upgrade your plan to create more projects.`,
        402,
        'PROJECT_LIMIT_REACHED',
        [{ field: 'projects', reason: `Plan allows ${projectLimit} projects, currently using ${projectsUsed}` }]
      );
    }
  }

  const project = await Project.create({
    organization: orgId,
    workspace,
    name,
    key: cleanKey,
    description,
    visibility: visibility || 'private',
    settings,
    owner: req.userId,
    createdBy: req.userId,
  });

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: orgId,
    actor: req.userId,
    type: 'project.created',
    aggregateType: 'Project',
    aggregateId: project._id.toString(),
    action: 'create',
    metadata: { key: cleanKey, name },
  });

  return successResponse(res, { project }, 201);
};

// GET /api/v1/projects
exports.getProjects = async (req, res) => {
  const { page = 1, limit = 20, search, status, workspace } = req.query;
  const orgId = req.orgId;

  const query = { organization: orgId, status: status || 'active' };
  if (workspace) query.workspace = workspace;
  if (search) query.$or = [
    { name: { $regex: search, $options: 'i' } },
    { key: { $regex: search, $options: 'i' } },
  ];

  const [projects, total] = await Promise.all([
    Project.find(query)
      .populate('owner', 'firstName lastName email avatar')
      .populate('workspace', 'name slug')
      .sort({ updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    Project.countDocuments(query),
  ]);

  // Enrich with issue counts
  const projectIds = projects.map((p) => p._id);
  const issueCounts = await Issue.aggregate([
    { $match: { project: { $in: projectIds }, deletedAt: null } },
    { $group: { _id: '$project', total: { $sum: 1 }, open: { $sum: { $cond: [{ $in: ['$status', ['new', 'triaged', 'assigned', 'in_progress', 'in_review', 'ready_for_qa']] }, 1, 0] } } } },
  ]);

  const countMap = {};
  issueCounts.forEach((c) => { countMap[c._id.toString()] = c; });

  const enriched = projects.map((p) => ({
    ...p,
    issueCount: countMap[p._id.toString()]?.total || 0,
    openIssueCount: countMap[p._id.toString()]?.open || 0,
  }));

  return successResponse(res, { projects: enriched }, 200, paginationMeta(total, page, limit));
};

// GET /api/v1/projects/:id
exports.getProject = async (req, res) => {
  const orgId = req.orgId;
  const project = await Project.findOne({ _id: req.params.id, organization: orgId, status: { $ne: 'deleted' } })
    .populate('owner', 'firstName lastName email avatar')
    .populate('workspace', 'name slug')
    .populate('defaultWorkflow', 'name');

  if (!project) throw new AppError('Project not found', 404, 'NOT_FOUND');

  return successResponse(res, { project });
};

// PUT /api/v1/projects/:id
exports.updateProject = async (req, res) => {
  const orgId = req.orgId;
  const project = await Project.findOne({ _id: req.params.id, organization: orgId, status: { $ne: 'deleted' } });
  if (!project) throw new AppError('Project not found', 404, 'NOT_FOUND');

  if (!['org_owner', 'org_admin', 'project_manager'].includes(req.orgRole)) {
    throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');
  }

  const allowedFields = ['name', 'description', 'icon', 'color', 'visibility', 'settings', 'workspace'];
  allowedFields.forEach((f) => { if (req.body[f] !== undefined) project[f] = req.body[f]; });

  await project.save();

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: orgId,
    actor: req.userId,
    type: 'project.updated',
    aggregateType: 'Project',
    aggregateId: project._id.toString(),
    action: 'update',
  });

  return successResponse(res, { project });
};

// DELETE /api/v1/projects/:id (soft delete)
exports.deleteProject = async (req, res) => {
  const orgId = req.orgId;
  if (!['org_owner', 'org_admin'].includes(req.orgRole)) throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');

  const project = await Project.findOne({ _id: req.params.id, organization: orgId });
  if (!project) throw new AppError('Project not found', 404, 'NOT_FOUND');

  project.status = 'deleted';
  project.deletedAt = new Date();
  await project.save();

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: orgId,
    actor: req.userId,
    type: 'project.deleted',
    aggregateType: 'Project',
    aggregateId: project._id.toString(),
    action: 'delete',
  });

  return successResponse(res, { message: 'Project deleted' });
};

// POST /api/v1/projects/:id/archive
exports.archiveProject = async (req, res) => {
  const orgId = req.orgId;
  const project = await Project.findOne({ _id: req.params.id, organization: orgId, status: 'active' });
  if (!project) throw new AppError('Project not found', 404, 'NOT_FOUND');
  if (!['org_owner', 'org_admin', 'project_manager'].includes(req.orgRole)) throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');

  project.status = 'archived';
  project.archivedAt = new Date();
  project.archivedBy = req.userId;
  await project.save();

  return successResponse(res, { project });
};

// POST /api/v1/projects/:id/unarchive
exports.unarchiveProject = async (req, res) => {
  const orgId = req.orgId;
  const project = await Project.findOne({ _id: req.params.id, organization: orgId, status: 'archived' });
  if (!project) throw new AppError('Project not found or not archived', 404, 'NOT_FOUND');

  project.status = 'active';
  project.archivedAt = undefined;
  project.archivedBy = undefined;
  await project.save();

  return successResponse(res, { project });
};

