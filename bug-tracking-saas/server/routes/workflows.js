const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const workflowController = require('../controllers/workflowController');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

router.get('/', workflowController.getWorkflows);
router.post('/', workflowController.createWorkflow);
router.get('/:id', workflowController.getWorkflow);
router.post('/:id/publish', workflowController.publishWorkflowVersion);

module.exports = router;

