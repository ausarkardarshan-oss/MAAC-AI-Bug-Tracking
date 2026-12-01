const express = require('express');
const router = express.Router();
const automationController = require('../controllers/automationController');
const { authenticate, requireOrgAccess } = require('../middleware/auth');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

router.get('/', automationController.getRules);
router.post('/', automationController.createRule);
router.get('/:id', automationController.getRule);
router.put('/:id', automationController.updateRule);
router.delete('/:id', automationController.deleteRule);

module.exports = router;

