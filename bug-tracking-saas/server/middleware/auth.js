const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Session = require('../models/Session');
const Membership = require('../models/Membership');
const { AppError } = require('../utils/response');
const crypto = require('crypto');
const logger = require('../utils/logger');

// Authenticate JWT access token
const authenticate = async (req, res, next) => {
  try {
    let token;

    if (req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    } else if (req.cookies?.accessToken) {
      token = req.cookies.accessToken;
    }

    if (!token) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);

    const user = await User.findById(decoded.userId).select('+isActive');
    if (!user || !user.isActive) {
      throw new AppError('User not found or deactivated', 401, 'UNAUTHORIZED');
    }

    req.user = user;
    req.userId = user._id.toString();
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return next(new AppError('Invalid or expired token', 401, 'TOKEN_INVALID'));
    }
    next(error);
  }
};

// Require platform super admin
const requireSuperAdmin = (req, res, next) => {
  if (req.user?.role !== 'super_admin') {
    return next(new AppError('Super Admin access required', 403, 'FORBIDDEN'));
  }
  next();
};

// Load organization membership and validate tenant access
const requireOrgAccess = (...allowedRoles) => async (req, res, next) => {
  try {
    const orgId = req.params.orgId || req.query.orgId || req.body.organization || req.headers['x-organization-id'];

    if (!orgId) {
      return next(new AppError('Organization context required', 400, 'ORG_REQUIRED'));
    }

    const membership = await Membership.findOne({
      organization: orgId,
      user: req.userId,
      status: 'active',
    });

    if (!membership && req.user.role !== 'super_admin') {
      return next(new AppError('Access denied to this organization', 403, 'FORBIDDEN'));
    }

    if (allowedRoles.length > 0 && req.user.role !== 'super_admin') {
      if (!membership || !allowedRoles.includes(membership.role)) {
        return next(new AppError('Insufficient permissions', 403, 'FORBIDDEN'));
      }
    }

    req.orgId = orgId;
    req.membership = membership;
    req.orgRole = membership?.role || (req.user.role === 'super_admin' ? 'super_admin' : null);
    next();
  } catch (error) {
    next(error);
  }
};

// Project-level permission check
const requireProjectAccess = (...allowedRoles) => async (req, res, next) => {
  try {
    const Project = require('../models/Project');
    const projectId = req.params.projectId || req.params.id || req.body.project;

    if (!projectId) return next();

    const project = await Project.findOne({
      _id: projectId,
      organization: req.orgId,
      status: { $ne: 'deleted' },
    });

    if (!project) {
      return next(new AppError('Project not found', 404, 'NOT_FOUND'));
    }

    // Super admin and org admin/owner bypass project-level checks
    if (['super_admin', 'org_owner', 'org_admin'].includes(req.orgRole)) {
      req.project = project;
      return next();
    }

    if (allowedRoles.length > 0 && !allowedRoles.includes(req.orgRole)) {
      return next(new AppError('Insufficient project permissions', 403, 'FORBIDDEN'));
    }

    req.project = project;
    next();
  } catch (error) {
    next(error);
  }
};

// Permission helper
const hasPermission = (role, action) => {
  const permissions = {
    super_admin: ['*'],
    org_owner: ['org:*', 'project:*', 'issue:*', 'billing:*'],
    org_admin: ['org:manage', 'project:*', 'issue:*'],
    project_manager: ['project:manage', 'issue:*', 'sprint:*', 'workflow:manage'],
    developer: ['issue:create', 'issue:update', 'issue:comment', 'sprint:view'],
    qa_lead: ['issue:*', 'test:*', 'release:qa'],
    release_manager: ['release:*', 'issue:view'],
    viewer: ['*:view'],
    service_account: ['api:*'],
  };

  const userPerms = permissions[role] || [];
  return userPerms.includes('*') ||
    userPerms.includes(action) ||
    userPerms.includes(`${action.split(':')[0]}:*`);
};

module.exports = {
  authenticate,
  requireSuperAdmin,
  requireOrgAccess,
  requireProjectAccess,
  hasPermission,
};

