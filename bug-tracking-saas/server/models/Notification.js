const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    type: {
      type: String,
      required: true,
      enum: [
        'issue_assigned', 'issue_unassigned', 'issue_status_changed', 'issue_commented',
        'issue_mentioned', 'issue_resolved', 'issue_reopened', 'issue_created',
        'invitation_received', 'invitation_accepted', 'member_joined',
        'sprint_started', 'sprint_completed', 'test_run_completed',
        'release_approved', 'release_rejected', 'automation_failed',
        'ai_suggestion_ready', 'system_alert',
      ],
    },
    title: { type: String, required: true, maxlength: 500 },
    body: { type: String, maxlength: 2000 },
    isRead: { type: Boolean, default: false },
    readAt: { type: Date },
    link: { type: String }, // Frontend route
    metadata: { type: mongoose.Schema.Types.Mixed },
    emailSentAt: { type: Date },
    emailError: { type: String },
  },
  { timestamps: true }
);

notificationSchema.index({ recipient: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ organization: 1, recipient: 1 });

module.exports = mongoose.model('Notification', notificationSchema);

