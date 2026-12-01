const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const releaseController = require('../controllers/releaseController');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

router.get('/', releaseController.getReleases);
router.post('/', releaseController.createRelease);
router.get('/:id', releaseController.getRelease);
router.post('/:id/evaluate', releaseController.evaluateGates);
router.post('/:id/approve', releaseController.approveRelease);
router.post('/:id/deploy', releaseController.deployRelease);

module.exports = router;

