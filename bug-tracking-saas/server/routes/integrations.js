const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const integrationController = require('../controllers/integrationController');
require('express-async-errors');

// GitHub webhook: needs the exact raw bytes for HMAC verification. app.js's JSON parser keeps them in
// req.rawBody for /webhooks/*; express.raw() below covers the case where nothing parsed the body yet.
router.post(
  '/webhooks/github',
  express.raw({ type: 'application/json' }),
  (req, res, next) => {
    if (Buffer.isBuffer(req.body)) {
      req.rawBody = req.body.toString('utf8');
      try { req.body = JSON.parse(req.rawBody); } catch { req.body = {}; }
    }
    next();
  },
  integrationController.handleGitHubWebhook
);

// OAuth callback: a browser redirect from GitHub (no bearer token); trust comes from the signed state
router.get('/github/callback', integrationController.githubCallback);

router.get('/', authenticate, requireOrgAccess(), integrationController.getIntegrations);

// Connecting / configuring integrations: organization owners and admins only
const admin = [authenticate, requireOrgAccess('org_owner', 'org_admin')];
router.get('/github/connect', ...admin, integrationController.githubConnect);
router.get('/github/repos', ...admin, integrationController.githubRepos);
router.post('/github/repos', ...admin, integrationController.githubLinkRepo);
router.delete('/github/repos/:owner/:repo', ...admin, integrationController.githubUnlinkRepo);
router.delete('/github', ...admin, integrationController.githubDisconnect);

router.put('/slack', ...admin, integrationController.slackSave);
router.post('/slack/test', ...admin, integrationController.slackTest);
router.delete('/slack', ...admin, integrationController.slackDisconnect);

module.exports = router;
