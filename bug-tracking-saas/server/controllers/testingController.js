const { v4: uuidv4 } = require('uuid');
const { TestCase, TestSuite, TestRun, TestResult } = require('../models/Testing');
const TestPlan = require('../models/TestPlan');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse, paginationMeta } = require('../utils/response');

// TEST SUITES
exports.createTestSuite = async (req, res) => {
  const { project, name, description, parent, order } = req.body;
  if (!project || !name) throw new AppError('Project and name required', 400, 'VALIDATION_ERROR');

  const suite = await TestSuite.create({
    organization: req.orgId,
    project,
    name,
    description,
    parent,
    order: order || 0,
    createdBy: req.userId,
  });

  return successResponse(res, { suite }, 201);
};

exports.getTestSuites = async (req, res) => {
  const { project } = req.query;
  const query = { organization: req.orgId, deletedAt: null };
  if (project) query.project = project;

  const suites = await TestSuite.find(query).sort({ order: 1, name: 1 }).lean();
  return successResponse(res, { suites });
};

// TEST CASES
exports.createTestCase = async (req, res) => {
  const { project, suite, title, description, preconditions, priority, type, automationStatus, steps, tags } = req.body;
  if (!project || !title) throw new AppError('Project and title required', 400, 'VALIDATION_ERROR');

  const testCase = await TestCase.create({
    organization: req.orgId,
    project,
    suite,
    title,
    description,
    preconditions,
    priority: priority || 'medium',
    type: type || 'functional',
    automationStatus: automationStatus || 'manual',
    status: 'active',
    currentVersion: 1,
    steps: steps || [],
    tags: tags || [],
    owner: req.userId,
    createdBy: req.userId,
  });

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: req.orgId,
    actor: req.userId,
    type: 'test_case.created',
    aggregateType: 'TestCase',
    aggregateId: testCase._id.toString(),
    action: 'create',
    metadata: { title },
  });

  return successResponse(res, { testCase }, 201);
};

exports.getTestCases = async (req, res) => {
  const { project, suite, priority, type, automationStatus, search, page = 1, limit = 20 } = req.query;
  const query = { organization: req.orgId, deletedAt: null };
  if (project) query.project = project;
  if (suite) query.suite = suite;
  if (priority) query.priority = priority;
  if (type) query.type = type;
  if (automationStatus) query.automationStatus = automationStatus;
  if (search) query.title = { $regex: search, $options: 'i' };

  const [testCases, total] = await Promise.all([
    TestCase.find(query)
      .populate('suite', 'name')
      .populate('owner', 'firstName lastName avatar')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    TestCase.countDocuments(query),
  ]);

  return successResponse(res, { testCases }, 200, paginationMeta(total, page, limit));
};

exports.getTestCase = async (req, res) => {
  const testCase = await TestCase.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null })
    .populate('suite', 'name')
    .populate('owner', 'firstName lastName avatar email')
    .populate('createdBy', 'firstName lastName');

  if (!testCase) throw new AppError('Test case not found', 404, 'NOT_FOUND');
  return successResponse(res, { testCase });
};

exports.updateTestCase = async (req, res) => {
  const testCase = await TestCase.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null });
  if (!testCase) throw new AppError('Test case not found', 404, 'NOT_FOUND');

  const allowedFields = ['title', 'description', 'preconditions', 'priority', 'type', 'automationStatus', 'status', 'steps', 'tags', 'owner', 'suite'];
  const stepsChanged = req.body.steps && JSON.stringify(req.body.steps) !== JSON.stringify(testCase.steps);

  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) testCase[field] = req.body[field];
  });

  if (stepsChanged) {
    testCase.currentVersion += 1; // Immutable version snapshot contract
  }

  await testCase.save();
  return successResponse(res, { testCase });
};

// TEST PLANS
exports.createTestPlan = async (req, res) => {
  const { project, name, description, release, sprint, assignedTesters, startDate, endDate, environment, build } = req.body;
  if (!project || !name) throw new AppError('Project and name required', 400, 'VALIDATION_ERROR');

  const testPlan = await TestPlan.create({
    organization: req.orgId,
    project,
    name,
    description,
    release,
    sprint,
    assignedTesters: assignedTesters || [],
    startDate,
    endDate,
    environment,
    build,
    status: 'draft',
    createdBy: req.userId,
  });

  return successResponse(res, { testPlan }, 201);
};

exports.getTestPlans = async (req, res) => {
  const { project, status, page = 1, limit = 20 } = req.query;
  const query = { organization: req.orgId, deletedAt: null };
  if (project) query.project = project;
  if (status) query.status = status;

  const [testPlans, total] = await Promise.all([
    TestPlan.find(query)
      .populate('release', 'name version')
      .populate('createdBy', 'firstName lastName')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    TestPlan.countDocuments(query),
  ]);

  return successResponse(res, { testPlans }, 200, paginationMeta(total, page, limit));
};

exports.getTestPlan = async (req, res) => {
  const testPlan = await TestPlan.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null })
    .populate('release', 'name version')
    .populate('sprint', 'name')
    .populate('assignedTesters', 'firstName lastName avatar email')
    .populate('createdBy', 'firstName lastName');

  if (!testPlan) throw new AppError('Test plan not found', 404, 'NOT_FOUND');

  // Also fetch runs for this plan
  const runs = await TestRun.find({ testPlan: testPlan._id, deletedAt: null }).sort({ createdAt: -1 }).lean();

  return successResponse(res, { testPlan, runs });
};

// TEST RUNS & EXECUTION
exports.createTestRun = async (req, res) => {
  const { project, testPlan, name, assignedTester, environment, build, browser, device, testCaseIds } = req.body;
  if (!project || !name) throw new AppError('Project and name required', 400, 'VALIDATION_ERROR');

  const run = await TestRun.create({
    organization: req.orgId,
    project,
    testPlan,
    name,
    assignedTester: assignedTester || req.userId,
    environment,
    build,
    browser,
    device,
    totalCases: testCaseIds?.length || 0,
    status: 'pending',
    createdBy: req.userId,
  });

  if (testCaseIds && testCaseIds.length > 0) {
    const cases = await TestCase.find({ _id: { $in: testCaseIds }, organization: req.orgId });
    const results = cases.map((tc) => ({
      organization: req.orgId,
      testRun: run._id,
      testCase: tc._id,
      testCaseVersion: tc.currentVersion,
      status: 'pending',
      stepResults: tc.steps.map((s) => ({ stepOrder: s.order, status: 'pending' })),
    }));
    await TestResult.insertMany(results);
  }

  return successResponse(res, { run }, 201);
};

exports.getTestRuns = async (req, res) => {
  const { project, testPlan, status, page = 1, limit = 20 } = req.query;
  const query = { organization: req.orgId, deletedAt: null };
  if (project) query.project = project;
  if (testPlan) query.testPlan = testPlan;
  if (status) query.status = status;

  const [runs, total] = await Promise.all([
    TestRun.find(query)
      .populate('assignedTester', 'firstName lastName avatar')
      .populate('testPlan', 'name')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    TestRun.countDocuments(query),
  ]);

  return successResponse(res, { runs }, 200, paginationMeta(total, page, limit));
};

exports.getTestRun = async (req, res) => {
  const run = await TestRun.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null })
    .populate('assignedTester', 'firstName lastName avatar email')
    .populate('testPlan', 'name');

  if (!run) throw new AppError('Test run not found', 404, 'NOT_FOUND');

  const results = await TestResult.find({ testRun: run._id, organization: req.orgId })
    .populate('testCase')
    .populate('executedBy', 'firstName lastName avatar')
    .populate('linkedBugs', 'identifier title status severity')
    .lean();

  return successResponse(res, { run, results });
};

// Record Test Result (Idempotent per idempotencyKey)
exports.recordTestResult = async (req, res) => {
  const { id: runId } = req.params;
  const { testResultId, status, stepResults, notes, duration, linkedBugs, idempotencyKey } = req.body;

  if (!testResultId || !status) throw new AppError('Test result ID and status required', 400, 'VALIDATION_ERROR');

  const run = await TestRun.findOne({ _id: runId, organization: req.orgId });
  if (!run) throw new AppError('Test run not found', 404, 'NOT_FOUND');
  if (run.status === 'locked') throw new AppError('Test run is locked and cannot be modified', 409, 'RUN_LOCKED');

  const result = await TestResult.findOne({ _id: testResultId, testRun: run._id, organization: req.orgId });
  if (!result) throw new AppError('Test result record not found', 404, 'NOT_FOUND');

  result.status = status;
  result.executedBy = req.userId;
  result.executedAt = new Date();
  if (stepResults) result.stepResults = stepResults;
  if (notes) result.notes = notes;
  if (duration) result.duration = duration;
  if (linkedBugs) result.linkedBugs = linkedBugs;
  if (idempotencyKey) result.idempotencyKey = idempotencyKey;

  await result.save();

  // Recalculate run counts
  const counts = await TestResult.aggregate([
    { $match: { testRun: run._id } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);

  let passed = 0, failed = 0, blocked = 0, skipped = 0;
  counts.forEach((c) => {
    if (c._id === 'passed') passed = c.count;
    if (c._id === 'failed') failed = c.count;
    if (c._id === 'blocked') blocked = c.count;
    if (c._id === 'skipped') skipped = c.count;
  });

  run.passedCases = passed;
  run.failedCases = failed;
  run.blockedCases = blocked;
  run.skippedCases = skipped;
  if (run.status === 'pending') run.status = 'in_progress';
  if (passed + failed + blocked + skipped === run.totalCases && run.totalCases > 0) {
    run.status = 'completed';
    run.completedAt = new Date();
  }
  await run.save();

  return successResponse(res, { result, runSummary: { passed, failed, blocked, skipped, status: run.status } });
};

// POST /api/v1/testing/ci-ingest (M09: Automated testing orchestration)
exports.ingestCiResults = async (req, res) => {
  const {
    project: projectId, testPlan: testPlanId, suiteName = 'CI Automation Suite',
    runName, build, environment = 'ci', results = [],
  } = req.body;

  if (!projectId || !Array.isArray(results) || results.length === 0) {
    throw new AppError('Project and non-empty results array required', 400, 'VALIDATION_ERROR');
  }

  // Find or create test suite for automated tests
  let suite = await TestSuite.findOne({ organization: req.orgId, project: projectId, name: suiteName });
  if (!suite) {
    suite = await TestSuite.create({
      organization: req.orgId,
      project: projectId,
      name: suiteName,
      description: 'Ingested automatically from CI test runners',
      createdBy: req.userId,
    });
  }

  // Create or resolve TestCases for each reported title
  const testCaseRecords = [];
  for (const item of results) {
    if (!item.title) continue;
    let tc = await TestCase.findOne({ organization: req.orgId, project: projectId, title: item.title });
    if (!tc) {
      tc = await TestCase.create({
        organization: req.orgId,
        project: projectId,
        suite: suite._id,
        title: item.title,
        automationStatus: 'automated',
        type: 'automated',
        owner: req.userId,
        createdBy: req.userId,
      });
    }
    testCaseRecords.push({ tc, resultItem: item });
  }

  // Create TestRun
  const run = await TestRun.create({
    organization: req.orgId,
    project: projectId,
    testPlan: testPlanId || null,
    name: runName || `CI Run #${build || Date.now().toString().slice(-6)}`,
    environment,
    build: build || 'latest',
    totalCases: testCaseRecords.length,
    status: 'completed',
    completedAt: new Date(),
    assignedTester: req.userId,
    createdBy: req.userId,
  });

  let passed = 0, failed = 0, skipped = 0;
  const testResultDocs = testCaseRecords.map(({ tc, resultItem }) => {
    const rawStatus = (resultItem.status || 'passed').toLowerCase();
    const status = ['passed', 'failed', 'skipped', 'blocked'].includes(rawStatus) ? rawStatus : 'passed';
    if (status === 'passed') passed++;
    else if (status === 'failed') failed++;
    else if (status === 'skipped') skipped++;

    return {
      organization: req.orgId,
      testRun: run._id,
      testCase: tc._id,
      testCaseVersion: tc.currentVersion || 1,
      status,
      duration: resultItem.duration || 0,
      notes: resultItem.notes || resultItem.errorMessage || null,
      executedBy: req.userId,
      executedAt: new Date(),
    };
  });

  if (testResultDocs.length > 0) {
    await TestResult.insertMany(testResultDocs);
  }

  run.passedCases = passed;
  run.failedCases = failed;
  run.skippedCases = skipped;
  await run.save();

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: req.orgId,
    actor: req.userId,
    type: 'test_run.ci_ingested',
    aggregateType: 'TestRun',
    aggregateId: run._id.toString(),
    action: 'ci_ingest',
    metadata: { total: testCaseRecords.length, passed, failed, build },
  });

  return successResponse(res, {
    run: {
      _id: run._id,
      name: run.name,
      build: run.build,
      totalCases: run.totalCases,
      passedCases: passed,
      failedCases: failed,
      skippedCases: skipped,
      status: run.status,
    },
  }, 201);
};


