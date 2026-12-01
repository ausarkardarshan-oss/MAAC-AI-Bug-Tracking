const mongoose = require('mongoose');

const releaseSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    version: { type: String, required: true, trim: true, maxlength: 50 },
    description: { type: String, maxlength: 5000 },
    status: {
      type: String,
      enum: ['draft', 'planning', 'ready_for_qa', 'qa_in_progress', 'ready_for_release', 'approval_pending', 'approved', 'deployed', 'rolled_back'],
      default: 'draft',
    },
    plannedDate: { type: Date },
    releasedAt: { type: Date },
    releasedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    changelog: { type: String, maxlength: 50000 },
    includedIssues: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Issue' }],
    testPlan: { type: mongoose.Schema.Types.ObjectId, ref: 'TestPlan' },
    gates: [
      {
        name: { type: String, required: true },
        type: { type: String, enum: ['qa_coverage', 'no_critical_bugs', 'approval', 'custom'], required: true },
        isMandatory: { type: Boolean, default: true },
        status: { type: String, enum: ['pending', 'passed', 'failed', 'waived'], default: 'pending' },
        evaluatedAt: { type: Date },
        evaluatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        notes: { type: String },
      },
    ],
    approvals: [
      {
        approver: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
        comment: { type: String },
        decidedAt: { type: Date },
      },
    ],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

releaseSchema.index({ organization: 1, project: 1, status: 1 });

module.exports = mongoose.model('Release', releaseSchema);

