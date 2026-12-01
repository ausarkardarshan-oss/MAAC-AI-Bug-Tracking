const { v4: uuidv4 } = require('uuid');
const Release = require('../models/Release');
const Issue = require('../models/Issue');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse, paginationMeta } = require('../utils/response');

// GET /api/v1/releases
exports.getReleases = async (req, res) => {
  const { project, status, page = 1, limit = 20 } = req.query;
  const query = { organization: req.orgId, deletedAt: null };
  if (project) query.project = project;
  if (status) query.status = status;

  const [releases, total] = await Promise.all([
    Release.find(query)
      .populate('createdBy', 'firstName lastName avatar')
      .populate('project', 'name key')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    Release.countDocuments(query),
  ]);

  return successResponse(res, { releases }, 200, paginationMeta(total, page, limit));
};

// POST /api/v1/releases
exports.createRelease = async (req, res) => {
  const { project, name, version, description, plannedDate, includedIssues, testPlan, gates } = req.body;
  if (!project || !name || !version) throw new AppError('Project, name, and version are required', 400, 'VALIDATION_ERROR');

  const defaultGates = gates || [
    { name: 'QA Verification Passed', type: 'qa_coverage', isMandatory: true, status: 'pending' },
    { name: 'No Open Critical Defects', type: 'no_critical_bugs', isMandatory: true, status: 'pending' },
    { name: 'Release Lead Sign-off', type: 'approval', isMandatory: true, status: 'pending' },
  ];

  const release = await Release.create({
    organization: req.orgId,
    project,
    name,
    version,
    description,
    plannedDate,
    includedIssues: includedIssues || [],
    testPlan,
    gates: defaultGates,
    status: 'draft',
    createdBy: req.userId,
  });

  return successResponse(res, { release }, 201);
};

// GET /api/v1/releases/:id
exports.getRelease = async (req, res) => {
  const release = await Release.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null })
    .populate('createdBy', 'firstName lastName avatar email')
    .populate('project', 'name key')
    .populate('includedIssues', 'identifier title status severity priority')
    .populate('testPlan', 'name status');

  if (!release) throw new AppError('Release not found', 404, 'NOT_FOUND');
  return successResponse(res, { release });
};

// POST /api/v1/releases/:id/evaluate
exports.evaluateGates = async (req, res) => {
  const release = await Release.findOne({ _id: req.params.id, organization: req.orgId });
  if (!release) throw new AppError('Release not found', 404, 'NOT_FOUND');

  // Check critical defects among included issues or project-wide
  const criticalDefects = await Issue.find({
    project: release.project,
    severity: 'critical',
    status: { $nin: ['resolved', 'closed', 'verified'] },
    deletedAt: null,
  }).select('identifier title');

  // Update gates
  for (const gate of release.gates) {
    if (gate.type === 'no_critical_bugs') {
      gate.status = criticalDefects.length === 0 ? 'passed' : 'failed';
      gate.notes = criticalDefects.length === 0 ? 'Zero critical open defects' : `${criticalDefects.length} critical defect(s) open: ${criticalDefects.map((d) => d.identifier).join(', ')}`;
      gate.evaluatedAt = new Date();
      gate.evaluatedBy = req.userId;
    }
  }

  const allMandatoryPassed = release.gates.every((g) => !g.isMandatory || g.status === 'passed' || g.status === 'waived');
  if (allMandatoryPassed && release.status === 'draft') {
    release.status = 'ready_for_release';
  } else if (!allMandatoryPassed && release.status === 'ready_for_release') {
    release.status = 'qa_in_progress';
  }

  await release.save();

  return successResponse(res, { release, blockers: criticalDefects, canPromote: allMandatoryPassed });
};

// POST /api/v1/releases/:id/approve
exports.approveRelease = async (req, res) => {
  const { comment } = req.body;
  const release = await Release.findOne({ _id: req.params.id, organization: req.orgId });
  if (!release) throw new AppError('Release not found', 404, 'NOT_FOUND');

  // Mandatory gate invariant from FRD Section 4 M14-AC-01
  const failedMandatory = release.gates.filter((g) => g.isMandatory && g.status === 'failed');
  if (failedMandatory.length > 0) {
    throw new AppError(
      `Cannot approve release: ${failedMandatory.length} mandatory gate(s) failed`,
      422,
      'MANDATORY_GATES_FAILED',
      failedMandatory.map((g) => ({ field: g.name, reason: g.notes || 'Gate check failed' }))
    );
  }

  release.status = 'approved';
  release.approvals.push({
    approver: req.userId,
    status: 'approved',
    comment,
    decidedAt: new Date(),
  });

  await release.save();

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: req.orgId,
    actor: req.userId,
    type: 'release.approved',
    aggregateType: 'Release',
    aggregateId: release._id.toString(),
    action: 'approve',
  });

  return successResponse(res, { release });
};

// POST /api/v1/releases/:id/deploy
exports.deployRelease = async (req, res) => {
  const release = await Release.findOne({ _id: req.params.id, organization: req.orgId });
  if (!release) throw new AppError('Release not found', 404, 'NOT_FOUND');

  if (release.status !== 'approved') {
    throw new AppError('Release must be approved before deployment', 422, 'RELEASE_NOT_APPROVED');
  }

  release.status = 'deployed';
  release.releasedAt = new Date();
  release.releasedBy = req.userId;
  await release.save();

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: req.orgId,
    actor: req.userId,
    type: 'release.deployed',
    aggregateType: 'Release',
    aggregateId: release._id.toString(),
    action: 'deploy',
    metadata: { version: release.version },
  });

  return successResponse(res, { release });
};

