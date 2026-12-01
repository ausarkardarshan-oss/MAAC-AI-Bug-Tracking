const mongoose = require('mongoose');

const testPlanSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 300 },
    description: { type: String, maxlength: 5000 },
    status: { type: String, enum: ['draft', 'active', 'completed', 'archived'], default: 'draft' },
    release: { type: mongoose.Schema.Types.ObjectId, ref: 'Release' },
    sprint: { type: mongoose.Schema.Types.ObjectId, ref: 'Sprint' },
    testSuites: [{ type: mongoose.Schema.Types.ObjectId, ref: 'TestSuite' }],
    assignedTesters: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    startDate: { type: Date },
    endDate: { type: Date },
    environment: { type: String, maxlength: 200 },
    build: { type: String, maxlength: 200 },
    totalCases: { type: Number, default: 0 },
    passedCases: { type: Number, default: 0 },
    failedCases: { type: Number, default: 0 },
    blockedCases: { type: Number, default: 0 },
    skippedCases: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

testPlanSchema.index({ organization: 1, project: 1, status: 1 });

module.exports = mongoose.model('TestPlan', testPlanSchema);

