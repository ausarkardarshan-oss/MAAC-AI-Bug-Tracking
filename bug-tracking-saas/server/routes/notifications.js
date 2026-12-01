const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const Notification = require('../models/Notification');
const { successResponse, paginationMeta } = require('../utils/response');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

// GET /api/v1/notifications
router.get('/', async (req, res) => {
  const { page = 1, limit = 20, unreadOnly } = req.query;
  const query = { recipient: req.userId, organization: req.orgId };
  if (unreadOnly === 'true') query.isRead = false;

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(query)
      .populate('actor', 'firstName lastName avatar')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit)),
    Notification.countDocuments(query),
    Notification.countDocuments({ ...query, isRead: false }),
  ]);

  return successResponse(res, { notifications, unreadCount }, 200, paginationMeta(total, page, limit));
});

// PATCH /api/v1/notifications/:id/read
router.patch('/:id/read', async (req, res) => {
  await Notification.findOneAndUpdate(
    { _id: req.params.id, recipient: req.userId, organization: req.orgId },
    { isRead: true, readAt: new Date() }
  );
  return successResponse(res, { message: 'Marked as read' });
});

// POST & PATCH /api/v1/notifications/mark-all-read
const markAllReadHandler = async (req, res) => {
  await Notification.updateMany(
    { recipient: req.userId, organization: req.orgId, isRead: false },
    { isRead: true, readAt: new Date() }
  );
  return successResponse(res, { message: 'All notifications marked as read' });
};
router.post('/mark-all-read', markAllReadHandler);
router.patch('/mark-all-read', markAllReadHandler);

module.exports = router;

