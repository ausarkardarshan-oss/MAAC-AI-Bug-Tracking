const mongoose = require('mongoose');

const projectSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace' },
    key: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      maxlength: 10,
      match: [/^[A-Z0-9]+$/, 'Project key must be uppercase letters and numbers only'],
    },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, maxlength: 2000 },
    icon: { type: String },
    color: { type: String, default: '#6366f1' },
    visibility: { type: String, enum: ['private', 'internal', 'public'], default: 'private' },
    status: { type: String, enum: ['active', 'archived', 'deleted'], default: 'active' },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    defaultWorkflow: { type: mongoose.Schema.Types.ObjectId, ref: 'Workflow' },
    issueCounter: { type: Number, default: 0 },
    settings: {
      allowCustomWorkflow: { type: Boolean, default: true },
      enableSprints: { type: Boolean, default: true },
      enableEpics: { type: Boolean, default: true },
      enableTimeTracking: { type: Boolean, default: false },
      defaultIssueType: { type: String, default: 'bug' },
      defaultSeverity: { type: String, default: 'medium' },
      defaultPriority: { type: String, default: 'medium' },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    archivedAt: { type: Date },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

projectSchema.index({ organization: 1, key: 1 }, { unique: true });
projectSchema.index({ organization: 1, status: 1 });
projectSchema.index({ workspace: 1 });

module.exports = mongoose.model('Project', projectSchema);

