const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const testingController = require('../controllers/testingController');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

// Suites
router.post('/suites', testingController.createTestSuite);
router.get('/suites', testingController.getTestSuites);

// Cases
router.post('/cases', testingController.createTestCase);
router.get('/cases', testingController.getTestCases);
router.get('/cases/:id', testingController.getTestCase);
router.put('/cases/:id', testingController.updateTestCase);

// Plans
router.post('/plans', testingController.createTestPlan);
router.get('/plans', testingController.getTestPlans);
router.get('/plans/:id', testingController.getTestPlan);

// Runs & Results
router.post('/runs', testingController.createTestRun);
router.get('/runs', testingController.getTestRuns);
router.get('/runs/:id', testingController.getTestRun);
router.post('/runs/:id/results', testingController.recordTestResult);
router.post('/ci-ingest', testingController.ingestCiResults);

module.exports = router;

