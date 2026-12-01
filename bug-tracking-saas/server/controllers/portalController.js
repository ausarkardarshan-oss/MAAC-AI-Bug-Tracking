const Organization = require('../models/Organization');
const Project = require('../models/Project');
const Issue = require('../models/Issue');
const IssueHistory = require('../models/IssueHistory');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse } = require('../utils/response');
const { sendEmail } = require('../services/emailService');
const { v4: uuidv4 } = require('uuid');
const { emitToOrg } = require('../sockets/socketService');
const { evaluateRules } = require('../services/automationService');

// Helper to get next issue number
const getNextIssueNumber = async (projectId) => {
  const project = await Project.findByIdAndUpdate(
    projectId,
    { $inc: { issueCounter: 1 } },
    { new: true, select: 'issueCounter key' }
  );
  return { number: project.issueCounter, key: project.key };
};

// GET /api/v1/portal/:orgSlug/info
exports.getPortalInfo = async (req, res) => {
  const { orgSlug } = req.params;
  const org = await Organization.findOne({ slug: orgSlug.toLowerCase(), isActive: true })
    .select('name slug logo description');

  if (!org) throw new AppError('Organization portal not found', 404, 'NOT_FOUND');

  const projects = await Project.find({ organization: org._id, status: 'active' })
    .select('name key description')
    .lean();

  return successResponse(res, { organization: org, projects });
};

// POST /api/v1/portal/:orgSlug/submit
exports.submitTicket = async (req, res) => {
  const { orgSlug } = req.params;
  const {
    customerName, customerEmail, title, description,
    stepsToReproduce, expectedResult, actualResult,
    severity = 'medium', environment, projectKey,
  } = req.body;

  if (!customerEmail || !title) {
    throw new AppError('Customer email and title are required', 400, 'VALIDATION_ERROR');
  }

  const org = await Organization.findOne({ slug: orgSlug.toLowerCase(), isActive: true });
  if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');

  // Select project (specified or first active project)
  let project = null;
  if (projectKey) {
    project = await Project.findOne({ organization: org._id, key: projectKey.toUpperCase(), status: 'active' });
  }
  if (!project) {
    project = await Project.findOne({ organization: org._id, status: 'active' });
  }
  if (!project) throw new AppError('No active project available for intake', 400, 'NO_ACTIVE_PROJECT');

  const { number, key } = await getNextIssueNumber(project._id);
  const identifier = `${key}-${String(number).padStart(3, '0')}`;
  const customerTicketId = uuidv4();

  const issue = await Issue.create({
    organization: org._id,
    project: project._id,
    number,
    identifier,
    type: 'bug',
    title,
    description: `[Customer Report from ${customerName || 'Anonymous'} (${customerEmail})]\n\n${description || ''}`,
    stepsToReproduce,
    expectedResult,
    actualResult,
    environment,
    severity: ['critical', 'high', 'medium', 'low'].includes(severity) ? severity : 'medium',
    priority: severity === 'critical' ? 'urgent' : 'medium',
    status: 'intake',
    reporter: org.owner, // System ownership fallback to org owner
    isCustomerVisible: true,
    customerTicketId,
  });

  // History log
  await IssueHistory.create({
    organization: org._id,
    issue: issue._id,
    actor: org.owner,
    action: 'customer_intake_created',
    metadata: { customerEmail, customerTicketId },
  });

  // Audit event
  await AuditEvent.create({
    eventId: uuidv4(),
    organization: org._id,
    type: 'portal.ticket_submitted',
    aggregateType: 'Issue',
    aggregateId: issue._id.toString(),
    action: 'portal_submit',
    metadata: { identifier, customerEmail },
  });

  // Socket notification to tenant
  emitToOrg(org._id.toString(), 'issue:created', { issue: issue.toJSON(), source: 'portal' });

  // Evaluate any automation rules triggered on issue.created
  await evaluateRules('issue.created', {
    orgId: org._id,
    projectId: project._id,
    entity: issue,
    actorId: org.owner,
  });

  // Send auto-acknowledgment email asynchronously
  sendEmail({
    to: customerEmail,
    subject: `[${identifier}] Support Ticket Received: ${title}`,
    text: `Hi ${customerName || 'there'},\n\nThank you for reaching out. We have received your bug report.\n\nTicket Reference: ${identifier}\nTracking ID: ${customerTicketId}\nStatus: Intake\n\nYou can check the status of your issue at any time:\n${process.env.FRONTEND_URL || 'http://localhost:5173'}/portal/${org.slug}/status?ticketId=${customerTicketId}\n\nOur engineering team is reviewing it.\n\nBest regards,\n${org.name} Support Team`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; color: #1e293b;">
        <h2 style="color: #6366f1;">We've received your report</h2>
        <p>Hi ${customerName || 'there'},</p>
        <p>Thank you for submitting a defect report. Our team has received it and will triage it shortly.</p>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 16px 0;">
          <p style="margin: 4px 0;"><strong>Issue Key:</strong> ${identifier}</p>
          <p style="margin: 4px 0;"><strong>Tracking Token:</strong> <code>${customerTicketId}</code></p>
          <p style="margin: 4px 0;"><strong>Status:</strong> Intake</p>
        </div>
        <p>You can track the progress of your issue online:</p>
        <a href="${process.env.FRONTEND_URL || 'http://localhost:5173'}/portal/${org.slug}/status?ticketId=${customerTicketId}"
           style="background: #6366f1; color: white; padding: 10px 20px; text-decoration: none; border-radius: 6px; display: inline-block;">
          Track Ticket Status
        </a>
      </div>
    `,
  }).catch(() => {});

  return successResponse(res, {
    identifier,
    customerTicketId,
    status: issue.status,
    message: 'Your bug report has been successfully submitted.',
  }, 201);
};

// GET /api/v1/portal/:orgSlug/ticket/:ticketId
exports.getTicketStatus = async (req, res) => {
  const { orgSlug, ticketId } = req.params;

  const org = await Organization.findOne({ slug: orgSlug.toLowerCase(), isActive: true });
  if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');

  // Look up by customerTicketId or identifier
  const issue = await Issue.findOne({
    organization: org._id,
    isCustomerVisible: true,
    deletedAt: null,
    $or: [
      { customerTicketId: ticketId },
      { identifier: ticketId.toUpperCase() },
    ],
  }).select('identifier title status severity createdAt updatedAt resolvedAt resolutionReason');

  if (!issue) {
    throw new AppError('Ticket not found or tracking token is invalid', 404, 'TICKET_NOT_FOUND');
  }

  return successResponse(res, { ticket: issue });
};
