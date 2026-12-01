const mongoose = require('mongoose');

const automationRuleSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', index: true }, // Optional project scope
    name: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, maxlength: 1000 },
    isActive: { type: Boolean, default: true },
    trigger: {
      type: String,
      enum: ['issue.created', 'issue.status_changed', 'issue.severity_changed', 'test_run.failed'],
      required: true,
    },
    // Condition list (all must match if operator is AND)
    conditions: [
      {
        field: { type: String, required: true }, // e.g. 'severity', 'type', 'status'
        operator: { type: String, enum: ['equals', 'not_equals', 'contains', 'in'], default: 'equals' },
        value: { type: mongoose.Schema.Types.Mixed, required: true },
      },
    ],
    // Actions to execute when conditions pass
    actions: [
      {
        type: { type: String, enum: ['assign_to', 'set_priority', 'add_label', 'set_status', 'notify_user'], required: true },
        targetValue: { type: mongoose.Schema.Types.Mixed, required: true }, // userId, priority string, labelId, etc.
      },
    ],
    executionCount: { type: Number, default: 0 },
    lastExecutedAt: { type: Date },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

automationRuleSchema.index({ organization: 1, isActive: 1, trigger: 1 });

module.exports = mongoose.model('AutomationRule', automationRuleSchema);

