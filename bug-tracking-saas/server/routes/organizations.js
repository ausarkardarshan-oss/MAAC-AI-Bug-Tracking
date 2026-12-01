const express = require('express');
const router = express.Router();
const orgController = require('../controllers/organizationController');
const { authenticate } = require('../middleware/auth');
require('express-async-errors');

router.use(authenticate);

router.post('/', orgController.createOrganization);
router.get('/', orgController.getOrganizations);
router.get('/:id', orgController.getOrganization);
router.put('/:id', orgController.updateOrganization);

router.get('/:id/members', orgController.getMembers);
router.patch('/:id/members/:userId', orgController.updateMemberRole);
router.delete('/:id/members/:userId', orgController.removeMember);

router.post('/:id/invitations', orgController.inviteMember);
router.get('/:id/invitations', orgController.getInvitations);
router.delete('/:id/invitations/:inviteId', orgController.cancelInvitation);

module.exports = router;

