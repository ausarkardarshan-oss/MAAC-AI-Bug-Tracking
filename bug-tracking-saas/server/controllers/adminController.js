const mongoose = require('mongoose');
const Organization = require('../models/Organization');
const User = require('../models/User');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse, paginationMeta } = require('../utils/response');

// GET /api/v1/admin/tenants
exports.getTenants = async (req, res) => {
  const { page = 1, limit = 20, search } = req.query;
  const query = {};
  if (search) query.name = { $regex: search, $options: 'i' };

  const [tenants, total] = await Promise.all([
    Organization.find(query)
      .populate('owner', 'firstName lastName email')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    Organization.countDocuments(query),
  ]);

  return successResponse(res, { tenants }, 200, paginationMeta(total, page, limit));
};

// PATCH /api/v1/admin/tenants/:id/suspend
exports.suspendTenant = async (req, res) => {
  const { reason } = req.body;
  const org = await Organization.findById(req.params.id);
  if (!org) throw new AppError('Tenant not found', 404, 'NOT_FOUND');

  org.isActive = false;
  org.suspendedAt = new Date();
  org.suspendedReason = reason || 'Suspended by Super Admin';
  await org.save();

  return successResponse(res, { org, message: 'Tenant suspended' });
};

// PATCH /api/v1/admin/tenants/:id/reinstate
exports.reinstateTenant = async (req, res) => {
  const org = await Organization.findById(req.params.id);
  if (!org) throw new AppError('Tenant not found', 404, 'NOT_FOUND');

  org.isActive = true;
  org.suspendedAt = undefined;
  org.suspendedReason = undefined;
  await org.save();

  return successResponse(res, { org, message: 'Tenant reinstated' });
};

// GET /api/v1/admin/audit-events
exports.getAuditEvents = async (req, res) => {
  const { page = 1, limit = 50, organization, type, action } = req.query;
  const query = {};

  // If user is not super_admin, constrain to their organization
  if (req.user.role !== 'super_admin') {
    query.organization = req.orgId;
  } else if (organization) {
    query.organization = organization;
  }

  if (type) query.type = type;
  if (action) query.action = action;

  const [events, total] = await Promise.all([
    AuditEvent.find(query)
      .populate('actor', 'firstName lastName email avatar')
      .populate('organization', 'name slug')
      .sort({ occurredAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    AuditEvent.countDocuments(query),
  ]);

  return successResponse(res, { events }, 200, paginationMeta(total, page, limit));
};

// GET /api/v1/admin/metrics
exports.getPlatformMetrics = async (req, res) => {
  const [totalUsers, totalOrgs, activeOrgs, totalAuditEvents] = await Promise.all([
    User.countDocuments(),
    Organization.countDocuments(),
    Organization.countDocuments({ isActive: true }),
    AuditEvent.countDocuments(),
  ]);

  return successResponse(res, {
    metrics: {
      totalUsers,
      totalOrgs,
      activeOrgs,
      totalAuditEvents,
      serverUptimeHours: (process.uptime() / 3600).toFixed(2),
      memoryUsageMB: (process.memoryUsage().rss / (1024 * 1024)).toFixed(1),
    },
  });
};

