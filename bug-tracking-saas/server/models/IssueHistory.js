const mongoose = require('mongoose');

const issueHistorySchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    issue: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue', required: true, index: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    action: {
      type: String,
      required: true,
      enum: [
        'created', 'updated', 'status_changed', 'assigned', 'unassigned',
        'severity_changed', 'priority_changed', 'commented', 'attachment_added',
        'attachment_removed', 'linked', 'unlinked', 'duplicate_marked',
        'duplicate_unlinked', 'watcher_added', 'watcher_removed',
        'sprint_changed', 'epic_changed', 'label_added', 'label_removed',
        'reopened', 'resolved', 'closed', 'deleted', 'restored',
        'customer_intake_created', 'git_push_linked', 'pull_request_linked',
      ],
    },
    changes: [
      {
        field: String,
        oldValue: mongoose.Schema.Types.Mixed,
        newValue: mongoose.Schema.Types.Mixed,
      },
    ],
    metadata: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

issueHistorySchema.index({ issue: 1, createdAt: -1 });
issueHistorySchema.index({ organization: 1, actor: 1 });

module.exports = mongoose.model('IssueHistory', issueHistorySchema);

