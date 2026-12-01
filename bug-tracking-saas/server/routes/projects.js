const express = require('express');
const router = express.Router();
const projectController = require('../controllers/projectController');
const { authenticate, requireOrgAccess } = require('../middleware/auth');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

router.post('/', projectController.createProject);
router.get('/', projectController.getProjects);
router.get('/:id', projectController.getProject);
router.put('/:id', projectController.updateProject);
router.delete('/:id', projectController.deleteProject);
router.post('/:id/archive', projectController.archiveProject);
router.post('/:id/unarchive', projectController.unarchiveProject);

module.exports = router;

