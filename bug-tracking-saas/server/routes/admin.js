const express = require('express');
const router = express.Router();
const { authenticate, requireSuperAdmin, requireOrgAccess } = require('../middleware/auth');
const adminController = require('../controllers/adminController');
require('express-async-errors');

// Audit events can be viewed by super admins or org owners/admins
router.get('/audit-events', authenticate, (req, res, next) => {
  if (req.user?.role === 'super_admin') return next();
  requireOrgAccess('org_owner', 'org_admin')(req, res, next);
}, adminController.getAuditEvents);

// Platform super admin only
router.get('/tenants', authenticate, requireSuperAdmin, adminController.getTenants);
router.patch('/tenants/:id/suspend', authenticate, requireSuperAdmin, adminController.suspendTenant);
router.patch('/tenants/:id/reinstate', authenticate, requireSuperAdmin, adminController.reinstateTenant);
router.get('/metrics', authenticate, requireSuperAdmin, adminController.getPlatformMetrics);

module.exports = router;

