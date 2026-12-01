const mongoose = require('mongoose');

const issueSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    number: { type: Number, required: true },
    identifier: { type: String, required: true }, // e.g. BUG-001
    type: {
      type: String,
      enum: ['bug', 'task', 'feature', 'improvement', 'security', 'technical_debt'],
      default: 'bug',
    },
    title: { type: String, required: true, trim: true, maxlength: 500 },
    description: { type: String, maxlength: 50000 },
    stepsToReproduce: { type: String, maxlength: 10000 },
    expectedResult: { type: String, maxlength: 5000 },
    actualResult: { type: String, maxlength: 5000 },
    environment: {
      os: { type: String },
      browser: { type: String },
      version: { type: String },
      device: { type: String },
      additionalInfo: { type: String },
    },
    severity: {
      type: String,
      enum: ['critical', 'high', 'medium', 'low', 'informational'],
      default: 'medium',
    },
    priority: {
      type: String,
      enum: ['urgent', 'high', 'medium', 'low', 'none'],
      default: 'medium',
    },
    status: {
      type: String,
      enum: ['intake', 'new', 'triaged', 'assigned', 'in_progress', 'in_review', 'ready_for_qa', 'verified', 'resolved', 'closed', 'reopened', 'investigation'],
      default: 'new',
    },
    workflow: { type: mongoose.Schema.Types.ObjectId, ref: 'Workflow' },
    workflowVersion: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkflowVersion' },
    assignee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    triageBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    epic: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue' },
    sprint: { type: mongoose.Schema.Types.ObjectId, ref: 'Sprint' },
    parent: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue' },
    labels: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Label' }],
    affectedVersions: [{ type: String }],
    fixedInVersion: { type: String },
    reproducibility: {
      type: String,
      enum: ['always', 'sometimes', 'rarely', 'unable_to_reproduce', 'not_applicable'],
      default: 'always',
    },
    isConfidential: { type: Boolean, default: false },
    isCustomerVisible: { type: Boolean, default: false },
    customerTicketId: { type: String },
    estimate: { type: Number }, // in story points
    timeSpent: { type: Number, default: 0 }, // in minutes
    dueDate: { type: Date },
    resolvedAt: { type: Date },
    closedAt: { type: Date },
    resolutionReason: { type: String, maxlength: 1000 },
    duplicateOf: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue' },
    isDuplicate: { type: Boolean, default: false },
    watchers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    version: { type: Number, default: 1 }, // optimistic concurrency
    aiSuggestions: [{ type: mongoose.Schema.Types.ObjectId, ref: 'AISuggestion' }],
    // SLA tracking
    slaBreachedAt: { type: Date },
    slaBreachSeverity: { type: String },
    deletedAt: { type: Date },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

issueSchema.index({ organization: 1, project: 1, number: 1 }, { unique: true });
issueSchema.index({ organization: 1, status: 1 });
issueSchema.index({ organization: 1, assignee: 1 });
issueSchema.index({ organization: 1, reporter: 1 });
issueSchema.index({ project: 1, severity: 1 });
issueSchema.index({ project: 1, priority: 1 });
issueSchema.index({ project: 1, status: 1 });
issueSchema.index({ sprint: 1 });
issueSchema.index({ epic: 1 });
issueSchema.index({ createdAt: -1 });
issueSchema.index(
  { title: 'text', description: 'text', identifier: 'text' },
  { weights: { title: 10, identifier: 5, description: 1 } }
);

module.exports = mongoose.model('Issue', issueSchema);

