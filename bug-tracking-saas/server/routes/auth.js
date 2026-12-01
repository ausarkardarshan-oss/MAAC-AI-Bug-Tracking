const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { authenticate } = require('../middleware/auth');
require('express-async-errors');

router.post('/register', authController.register);
router.post('/login', authController.login);
router.post('/refresh', authController.refreshToken);
router.post('/forgot-password', authController.forgotPassword);
router.post('/reset-password', authController.resetPassword);

// Protected routes
router.use(authenticate);
router.post('/logout', authController.logout);
router.get('/me', authController.getMe);
router.patch('/me', authController.updateMe);
router.post('/change-password', authController.changePassword);
router.get('/me/sessions', authController.getMySessions);
router.post('/me/sessions/:id/revoke', authController.revokeSession);

// Accept invitation
const orgController = require('../controllers/organizationController');
router.post('/accept-invite/:token', orgController.acceptInvitation);

module.exports = router;

