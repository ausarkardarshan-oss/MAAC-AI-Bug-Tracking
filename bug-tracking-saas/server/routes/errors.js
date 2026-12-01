const express = require('express');
const router = express.Router();
const errorController = require('../controllers/errorController');
const { authenticate, requireOrgAccess } = require('../middleware/auth');
require('express-async-errors');

// Ingestion endpoint (can be called by authenticated users or SDK)
router.post('/ingest', (req, res, next) => {
  if (req.headers.authorization) {
    return authenticate(req, res, () => {
      requireOrgAccess()(req, res, () => errorController.ingestError(req, res, next));
    });
  }
  // Allow unauthenticated ingestion if projectId is supplied
  errorController.ingestError(req, res, next);
});

// Authenticated management routes
router.get('/', authenticate, requireOrgAccess(), errorController.getErrors);
router.post('/:id/create-issue', authenticate, requireOrgAccess(), errorController.convertErrorToIssue);

module.exports = router;

