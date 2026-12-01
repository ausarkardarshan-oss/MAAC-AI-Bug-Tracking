const crypto = require('crypto');
const ProductionError = require('../models/ProductionError');
const Issue = require('../models/Issue');
const Project = require('../models/Project');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse, paginationMeta } = require('../utils/response');
const { v4: uuidv4 } = require('uuid');

// Compute deterministic fingerprint for grouping
function computeFingerprint(exceptionClass, message, stackTrace) {
  const topStack = (stackTrace || '').split('\n').slice(0, 3).join('\n');
  const clean = `${exceptionClass || 'Error'}:${message || ''}:${topStack}`;
  return crypto.createHash('sha256').update(clean).digest('hex').substring(0, 32);
}

// POST /api/v1/errors/ingest
exports.ingestError = async (req, res) => {
  const {
    projectId, title, exceptionClass = 'Error', message,
    stackTrace, environment = 'production', releaseVersion,
    serverName, url, userAgent, tags,
  } = req.body;

  if (!message) throw new AppError('Error message is required', 400, 'VALIDATION_ERROR');

  // If authenticated via middleware, use req.orgId. If called via SDK key or project, resolve project
  let project = null;
  if (projectId) {
    project = await Project.findById(projectId);
  } else if (req.orgId) {
    project = await Project.findOne({ organization: req.orgId, status: 'active' });
  }

  if (!project) throw new AppError('Valid project required for error ingestion', 400, 'INVALID_PROJECT');

  const fingerprint = computeFingerprint(exceptionClass, message, stackTrace);
  const errorTitle = title || `${exceptionClass}: ${message.substring(0, 100)}`;

  let errorGroup = await ProductionError.findOne({
    organization: project.organization,
    project: project._id,
    fingerprint,
  });

  if (errorGroup) {
    errorGroup.occurrencesCount += 1;
    errorGroup.lastSeenAt = new Date();
    if (releaseVersion) errorGroup.releaseVersion = releaseVersion;
    if (stackTrace) errorGroup.stackTrace = stackTrace;
    await errorGroup.save();
  } else {
    errorGroup = await ProductionError.create({
      organization: project.organization,
      project: project._id,
      fingerprint,
      title: errorTitle,
      exceptionClass,
      message,
      stackTrace,
      environment,
      releaseVersion,
      serverName,
      url,
      userAgent,
      tags: tags || [],
      occurrencesCount: 1,
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
    });
  }

  return successResponse(res, { errorGroup }, 201);
};

// GET /api/v1/errors
exports.getErrors = async (req, res) => {
  const { project, status, search, page = 1, limit = 20 } = req.query;
  const query = { organization: req.orgId };

  if (project) query.project = project;
  if (status) query.status = status;
  if (search) {
    query.$or = [
      { title: { $regex: search, $options: 'i' } },
      { message: { $regex: search, $options: 'i' } },
      { exceptionClass: { $regex: search, $options: 'i' } },
    ];
  }

  const [errors, total] = await Promise.all([
    ProductionError.find(query)
      .populate('project', 'name key')
      .populate('linkedIssue', 'identifier title status')
      .sort({ lastSeenAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    ProductionError.countDocuments(query),
  ]);

  return successResponse(res, { errors }, 200, paginationMeta(total, page, limit));
};

// POST /api/v1/errors/:id/create-issue
exports.convertErrorToIssue = async (req, res) => {
  const errorGroup = await ProductionError.findOne({ _id: req.params.id, organization: req.orgId });
  if (!errorGroup) throw new AppError('Error record not found', 404, 'NOT_FOUND');

  if (errorGroup.linkedIssue) {
    const existing = await Issue.findById(errorGroup.linkedIssue).select('identifier title');
    return successResponse(res, { issue: existing, message: 'Issue already exists for this error' });
  }

  // Generate atomic issue number
  const project = await Project.findByIdAndUpdate(
    errorGroup.project,
    { $inc: { issueCounter: 1 } },
    { new: true, select: 'issueCounter key' }
  );

  const identifier = `${project.key}-${String(project.issueCounter).padStart(3, '0')}`;

  const issue = await Issue.create({
    organization: req.orgId,
    project: errorGroup.project,
    number: project.issueCounter,
    identifier,
    type: 'bug',
    title: `[Prod Error] ${errorGroup.title}`,
    description: `Automated defect generated from production error monitor.\n\nOccurrences: ${errorGroup.occurrencesCount}\nFirst Seen: ${errorGroup.firstSeenAt}\nLast Seen: ${errorGroup.lastSeenAt}\nEnvironment: ${errorGroup.environment}\n\nStack Trace:\n\`\`\`\n${errorGroup.stackTrace || 'No stack trace captured'}\n\`\`\``,
    severity: errorGroup.occurrencesCount > 50 ? 'critical' : 'high',
    priority: 'high',
    status: 'new',
    reporter: req.userId,
    reproducibility: 'always',
  });

  errorGroup.linkedIssue = issue._id;
  errorGroup.status = 'investigating';
  await errorGroup.save();

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: req.orgId,
    actor: req.userId,
    type: 'error.converted_to_issue',
    aggregateType: 'ProductionError',
    aggregateId: errorGroup._id.toString(),
    action: 'convert_to_issue',
    metadata: { identifier, issueId: issue._id.toString() },
  });

  return successResponse(res, { issue }, 201);
};

