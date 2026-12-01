const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const billingController = require('../controllers/billingController');
require('express-async-errors');

// Stripe → us. Signature is checked against the exact raw bytes (kept by app.js's JSON parser for this path).
router.post('/webhook', express.raw({ type: 'application/json' }), (req, res, next) => {
  if (Buffer.isBuffer(req.body)) req.rawBody = req.body.toString('utf8');
  next();
}, billingController.stripeWebhook);

router.get('/plans', billingController.getPlans);
router.get('/subscription', authenticate, requireOrgAccess(), billingController.getSubscription);

const owner = [authenticate, requireOrgAccess('org_owner')];
router.post('/checkout', ...owner, billingController.createCheckout);
router.post('/checkout/confirm', ...owner, billingController.confirmCheckout);
router.post('/portal', ...owner, billingController.createPortal);
router.post('/upgrade', ...owner, billingController.changePlan);

module.exports = router;
