const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const { requireLab, jobStartLimiter, aiLimiter, emailLimiter } = require('../middleware/labPermissions');
const ctrl = require('../controllers/testingLabController');
const insights = require('../controllers/labInsightsController');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

const view = requireLab('lab:view');
const run = requireLab('lab:run');

// Capabilities & overview
router.get('/capabilities', view, ctrl.getCapabilities);
router.post('/tools/check', view, ctrl.checkTools);
router.get('/stats', view, ctrl.getStats);

// Job management
router.post('/jobs/url', run, jobStartLimiter, ctrl.startUrlTest);
router.post('/jobs/zip', run, jobStartLimiter, ...ctrl.uploadZipTest);
router.get('/jobs', view, ctrl.listJobs);
router.get('/jobs/:jobId', view, ctrl.getJob);
router.get('/jobs/:jobId/checks', view, ctrl.getChecks);
router.get('/jobs/:jobId/coverage', view, ctrl.getCoverage);
router.get('/jobs/:jobId/pages/:pageId', view, ctrl.getPage);
router.get('/jobs/:jobId/test-cases', view, ctrl.getJobTestCases);
router.get('/jobs/:jobId/logs', run, ctrl.getLogs);
router.post('/jobs/:jobId/rerun', run, jobStartLimiter, ctrl.rerunJob);
router.post('/jobs/:jobId/cancel', run, ctrl.cancelJob);
router.delete('/jobs/:jobId', run, ctrl.cancelJob);

// Test cases (AI-generated / edited)
router.patch('/test-cases/:id', run, ctrl.updateTestCase);
router.post('/test-cases/execute', run, jobStartLimiter, ctrl.executeTestCases);

// Bug detection & creation
router.get('/jobs/:jobId/potential-bugs', view, ctrl.getPotentialBugs);
router.post('/jobs/:jobId/bugs', requireLab('lab:bugs'), ctrl.createBugReports);

// Developer assignment
router.get('/assignees', view, insights.getAssignees);
router.get('/bugs/:issueId/recommendations', view, insights.recommend);
router.post('/bugs/:issueId/assign', requireLab('lab:assign'), insights.assign);
router.post('/bugs/assign', requireLab('lab:assign'), insights.bulkAssign);

// Reports
router.get('/reports/bugs.xlsx', view, insights.exportBugs);
router.post('/reports/bugs.xlsx', view, insights.exportBugs);
router.post('/jobs/:jobId/email-report', requireLab('lab:report'), emailLimiter, insights.emailReport);
router.get('/email-history', requireLab('lab:report'), insights.emailHistory);
router.get('/jobs/:jobId/allure', view, ctrl.getAllureReport);
router.post('/jobs/:jobId/allure', view, ctrl.generateAllureReport);

// Health score
router.get('/health', view, insights.health);

// AI Innovation Hub
router.get('/innovation', view, insights.listIdeas);
router.post('/innovation/generate', requireLab('lab:ai'), aiLimiter, insights.generateIdeas);
router.patch('/innovation/:id', requireLab('lab:ai'), insights.reviewIdea);
router.post('/innovation/:id/convert', requireLab('lab:ai'), insights.convertIdea);

// Evidence artifacts (private, org-scoped)
router.get('/artifacts/:id', view, ctrl.getArtifact);
router.post('/artifacts/:id/approve-baseline', requireLab('lab:review'), ctrl.approveBaseline);
router.post('/collections', run, ...ctrl.uploadCollection);
router.post('/environments', run, ...ctrl.uploadEnvironment);

module.exports = router;
