const express = require('express');
const router = express.Router();
const portalController = require('../controllers/portalController');
const rateLimit = require('express-rate-limit');
require('express-async-errors');

// Rate limiter for public portal submissions to prevent spam
const portalSubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30, // 30 submissions per 15 minutes per IP
  message: { error: { code: 'RATE_LIMITED', message: 'Too many submissions. Please wait before submitting again.' } },
});

router.get('/:orgSlug/info', portalController.getPortalInfo);
router.post('/:orgSlug/submit', portalSubmitLimiter, portalController.submitTicket);
router.get('/:orgSlug/ticket/:ticketId', portalController.getTicketStatus);

module.exports = router;

