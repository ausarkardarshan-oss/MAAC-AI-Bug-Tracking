const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const Sprint = require('../models/Sprint');
const Issue = require('../models/Issue');
const { AppError, successResponse, paginationMeta } = require('../utils/response');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

// POST /api/v1/sprints
router.post('/', async (req, res) => {
  const { project, name, goal, startDate, endDate } = req.body;
  if (!project || !name) throw new AppError('Project and name required', 400, 'VALIDATION_ERROR');

  const sprint = await Sprint.create({
    organization: req.orgId,
    project,
    name,
    goal,
    startDate,
    endDate,
    createdBy: req.userId,
  });

  return successResponse(res, { sprint }, 201);
});

// GET /api/v1/sprints
router.get('/', async (req, res) => {
  const { project, status, page = 1, limit = 20 } = req.query;
  const query = { organization: req.orgId, deletedAt: null };
  if (project) query.project = project;
  if (status) query.status = status;

  const [sprints, total] = await Promise.all([
    Sprint.find(query)
      .populate('createdBy', 'firstName lastName email')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit)),
    Sprint.countDocuments(query),
  ]);

  // Enrich with issue counts
  const sprintIds = sprints.map((s) => s._id);
  const issueCounts = await Issue.aggregate([
    { $match: { sprint: { $in: sprintIds }, deletedAt: null } },
    { $group: { _id: '$sprint', total: { $sum: 1 }, completed: { $sum: { $cond: [{ $in: ['$status', ['resolved', 'closed', 'verified']] }, 1, 0] } } } },
  ]);
  const countMap = {};
  issueCounts.forEach((c) => { countMap[c._id.toString()] = c; });

  const enriched = sprints.map((s) => ({
    ...s.toJSON(),
    issueCount: countMap[s._id.toString()]?.total || 0,
    completedCount: countMap[s._id.toString()]?.completed || 0,
  }));

  return successResponse(res, { sprints: enriched }, 200, paginationMeta(total, page, limit));
});

// GET /api/v1/sprints/:id
router.get('/:id', async (req, res) => {
  const sprint = await Sprint.findOne({ _id: req.params.id, organization: req.orgId })
    .populate('createdBy', 'firstName lastName email');
  if (!sprint) throw new AppError('Sprint not found', 404, 'NOT_FOUND');

  const issues = await Issue.find({ sprint: sprint._id, deletedAt: null })
    .populate('assignee', 'firstName lastName avatar')
    .populate('labels', 'name color')
    .lean();

  return successResponse(res, { sprint, issues });
});

// PUT /api/v1/sprints/:id
router.put('/:id', async (req, res) => {
  const sprint = await Sprint.findOne({ _id: req.params.id, organization: req.orgId });
  if (!sprint) throw new AppError('Sprint not found', 404, 'NOT_FOUND');
  if (!['org_owner', 'org_admin', 'project_manager'].includes(req.orgRole)) throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');

  const allowedFields = ['name', 'goal', 'startDate', 'endDate', 'retrospectiveNotes'];
  allowedFields.forEach((f) => { if (req.body[f] !== undefined) sprint[f] = req.body[f]; });
  await sprint.save();

  return successResponse(res, { sprint });
});

// POST /api/v1/sprints/:id/start
router.post('/:id/start', async (req, res) => {
  const sprint = await Sprint.findOne({ _id: req.params.id, organization: req.orgId });
  if (!sprint) throw new AppError('Sprint not found', 404, 'NOT_FOUND');
  if (sprint.status !== 'planning') throw new AppError('Sprint must be in planning to start', 422, 'INVALID_STATE');

  // Check for other active sprints in same project (if policy disallows)
  const activeSprint = await Sprint.findOne({ project: sprint.project, status: 'active', _id: { $ne: sprint._id } });
  if (activeSprint) throw new AppError('Another sprint is already active in this project', 409, 'SPRINT_CONFLICT');

  sprint.status = 'active';
  sprint.startedAt = new Date();
  sprint.startedBy = req.userId;
  if (!sprint.startDate) sprint.startDate = new Date();
  await sprint.save();

  return successResponse(res, { sprint });
});

// POST /api/v1/sprints/:id/close
router.post('/:id/close', async (req, res) => {
  const sprint = await Sprint.findOne({ _id: req.params.id, organization: req.orgId });
  if (!sprint) throw new AppError('Sprint not found', 404, 'NOT_FOUND');
  if (sprint.status !== 'active') throw new AppError('Sprint must be active to close', 422, 'INVALID_STATE');

  const { retrospectiveNotes, moveUnfinishedTo } = req.body;

  // Snapshot sprint state
  const issues = await Issue.find({ sprint: sprint._id, deletedAt: null });
  const completedPoints = issues.filter((i) => ['resolved', 'closed', 'verified'].includes(i.status))
    .reduce((sum, i) => sum + (i.estimate || 0), 0);

  sprint.status = 'completed';
  sprint.completedAt = new Date();
  sprint.completedBy = req.userId;
  sprint.completedPoints = completedPoints;
  sprint.velocity = completedPoints;
  if (retrospectiveNotes) sprint.retrospectiveNotes = retrospectiveNotes;
  await sprint.save();

  // Move unfinished issues
  if (moveUnfinishedTo) {
    const unfinished = issues.filter((i) => !['resolved', 'closed', 'verified'].includes(i.status));
    for (const issue of unfinished) {
      issue.sprint = moveUnfinishedTo === 'backlog' ? undefined : moveUnfinishedTo;
      await issue.save();
    }
  }

  return successResponse(res, { sprint });
});

// POST /api/v1/sprints/:id/issues
router.post('/:id/issues', async (req, res) => {
  const { issueIds } = req.body;
  if (!issueIds?.length) throw new AppError('Issue IDs required', 400, 'VALIDATION_ERROR');

  const sprint = await Sprint.findOne({ _id: req.params.id, organization: req.orgId });
  if (!sprint) throw new AppError('Sprint not found', 404, 'NOT_FOUND');

  await Issue.updateMany(
    { _id: { $in: issueIds }, organization: req.orgId },
    { sprint: sprint._id }
  );

  return successResponse(res, { message: `${issueIds.length} issues added to sprint` });
});

// DELETE /api/v1/sprints/:id/issues/:issueId
router.delete('/:id/issues/:issueId', async (req, res) => {
  await Issue.findOneAndUpdate(
    { _id: req.params.issueId, sprint: req.params.id, organization: req.orgId },
    { $unset: { sprint: '' } }
  );
  return successResponse(res, { message: 'Issue removed from sprint' });
});

module.exports = router;

