const mongoose = require('mongoose');

const testCaseSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    suite: { type: mongoose.Schema.Types.ObjectId, ref: 'TestSuite', index: true },
    title: { type: String, required: true, trim: true, maxlength: 500 },
    description: { type: String, maxlength: 5000 },
    preconditions: { type: String, maxlength: 2000 },
    priority: { type: String, enum: ['critical', 'high', 'medium', 'low'], default: 'medium' },
    type: { type: String, enum: ['functional', 'regression', 'smoke', 'integration', 'performance', 'security', 'uat', 'automated'], default: 'functional' },
    automationStatus: { type: String, enum: ['manual', 'automated', 'to_be_automated'], default: 'manual' },
    status: { type: String, enum: ['draft', 'active', 'deprecated'], default: 'draft' },
    currentVersion: { type: Number, default: 1 },
    steps: [
      {
        order: { type: Number, required: true },
        action: { type: String, required: true, maxlength: 2000 },
        expectedResult: { type: String, maxlength: 2000 },
      },
    ],
    linkedIssues: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Issue' }],
    tags: [{ type: String }],
    // Automated Testing Lab provenance (optional — manual cases leave these empty)
    generatedBy: { type: String, enum: ['manual', 'ai', 'rule'], default: 'manual' },
    reviewStatus: { type: String, enum: ['not_required', 'pending_review', 'approved', 'rejected'], default: 'not_required' },
    labJob: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingJob', index: true },
    sourcePage: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingPage' },
    sourceUrl: { type: String, maxlength: 2000 },
    sourceModule: { type: String, maxlength: 200 },
    expectedBehaviorKnown: { type: Boolean, default: true },
    // Constrained, validated step DSL executed by services/lab/scenarioRunner (never evaluated as code)
    automationSteps: { type: mongoose.Schema.Types.Mixed },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

const testSuiteSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 300 },
    description: { type: String, maxlength: 2000 },
    parent: { type: mongoose.Schema.Types.ObjectId, ref: 'TestSuite' },
    order: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

const testRunSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    testPlan: { type: mongoose.Schema.Types.ObjectId, ref: 'TestPlan', index: true },
    name: { type: String, required: true, trim: true, maxlength: 300 },
    status: { type: String, enum: ['pending', 'in_progress', 'completed', 'locked'], default: 'pending' },
    assignedTester: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    environment: { type: String, maxlength: 200 },
    build: { type: String, maxlength: 200 },
    browser: { type: String, maxlength: 100 },
    device: { type: String, maxlength: 100 },
    startedAt: { type: Date },
    completedAt: { type: Date },
    totalCases: { type: Number, default: 0 },
    passedCases: { type: Number, default: 0 },
    failedCases: { type: Number, default: 0 },
    blockedCases: { type: Number, default: 0 },
    skippedCases: { type: Number, default: 0 },
    notes: { type: String, maxlength: 5000 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

const testResultSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    testRun: { type: mongoose.Schema.Types.ObjectId, ref: 'TestRun', required: true, index: true },
    testCase: { type: mongoose.Schema.Types.ObjectId, ref: 'TestCase', required: true },
    testCaseVersion: { type: Number, required: true },
    status: { type: String, enum: ['pending', 'passed', 'failed', 'blocked', 'skipped', 'not_tested'], default: 'pending' },
    executedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    executedAt: { type: Date },
    duration: { type: Number }, // in seconds
    notes: { type: String, maxlength: 5000 },
    stepResults: [
      {
        stepOrder: Number,
        status: { type: String, enum: ['passed', 'failed', 'blocked', 'skipped'] },
        actualResult: String,
        notes: String,
      },
    ],
    evidence: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Attachment' }],
    linkedBugs: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Issue' }],
    idempotencyKey: { type: String, unique: true, sparse: true },
  },
  { timestamps: true }
);

testResultSchema.index({ organization: 1, testRun: 1, testCase: 1 });

const TestCase = mongoose.model('TestCase', testCaseSchema);
const TestSuite = mongoose.model('TestSuite', testSuiteSchema);
const TestRun = mongoose.model('TestRun', testRunSchema);
const TestResult = mongoose.model('TestResult', testResultSchema);

module.exports = { TestCase, TestSuite, TestRun, TestResult };

