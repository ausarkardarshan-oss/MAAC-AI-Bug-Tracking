const express = require('express');
const router = express.Router();
const issueController = require('../controllers/issueController');
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const upload = require('../middleware/upload');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

router.post('/', issueController.createIssue);
router.get('/', issueController.getIssues);
router.get('/:id', issueController.getIssue);
router.put('/:id', issueController.updateIssue);
router.delete('/:id', issueController.deleteIssue);

router.post('/:id/transitions', issueController.transitionIssue);

router.post('/:id/comments', issueController.addComment);
router.get('/:id/comments', issueController.getComments);

router.post('/:id/attachments', upload.single('file'), issueController.addAttachment);
router.get('/:id/attachments', issueController.getAttachments);

router.get('/:id/history', issueController.getHistory);

router.post('/:id/watchers', issueController.addWatcher);
router.delete('/:id/watchers', issueController.removeWatcher);

router.post('/:id/links', issueController.linkIssue);

module.exports = router;

