const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const aiController = require('../controllers/aiController');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

router.post('/issues/:id/suggest', aiController.suggestIssueProperties);
router.post('/issues/:id/investigate', aiController.investigateIssue);
router.post('/duplicates', aiController.findDuplicates);

module.exports = router;

