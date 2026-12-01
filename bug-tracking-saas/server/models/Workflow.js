const mongoose = require('mongoose');

const workflowSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', index: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, maxlength: 1000 },
    isDefault: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    currentVersion: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkflowVersion' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

workflowSchema.index({ organization: 1, project: 1 });

const workflowVersionSchema = new mongoose.Schema(
  {
    workflow: { type: mongoose.Schema.Types.ObjectId, ref: 'Workflow', required: true, index: true },
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    version: { type: Number, required: true },
    statuses: [
      {
        name: { type: String, required: true },
        label: { type: String, required: true },
        color: { type: String, default: '#6366f1' },
        category: { type: String, enum: ['todo', 'in_progress', 'done', 'cancelled'] },
        isInitial: { type: Boolean, default: false },
        isFinal: { type: Boolean, default: false },
        order: { type: Number, default: 0 },
      },
    ],
    transitions: [
      {
        from: { type: String, required: true },
        to: { type: String, required: true },
        label: { type: String },
        allowedRoles: [{ type: String }],
        requiresComment: { type: Boolean, default: false },
        requiresResolutionReason: { type: Boolean, default: false },
        conditions: [{ type: mongoose.Schema.Types.Mixed }],
      },
    ],
    isPublished: { type: Boolean, default: false },
    publishedAt: { type: Date },
    publishedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

workflowVersionSchema.index({ workflow: 1, version: 1 }, { unique: true });

const Workflow = mongoose.model('Workflow', workflowSchema);
const WorkflowVersion = mongoose.model('WorkflowVersion', workflowVersionSchema);

module.exports = { Workflow, WorkflowVersion };

