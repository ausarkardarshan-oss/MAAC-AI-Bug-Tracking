require('dotenv').config();
const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');

const User = require('../models/User');
const Organization = require('../models/Organization');
const Membership = require('../models/Membership');
const Workspace = require('../models/Workspace');
const Project = require('../models/Project');
const Issue = require('../models/Issue');
const IssueComment = require('../models/IssueComment');
const IssueHistory = require('../models/IssueHistory');
const Sprint = require('../models/Sprint');
const TestPlan = require('../models/TestPlan');
const { TestCase, TestSuite, TestRun, TestResult } = require('../models/Testing');
const Release = require('../models/Release');
const Notification = require('../models/Notification');
const AuditEvent = require('../models/AuditEvent');
const Article = require('../models/Article');
const logger = require('./logger');

const seedData = async () => {
  try {
    if (process.env.NODE_ENV === 'production') {
      logger.error('CRITICAL: Seeding is blocked in production environment!');
      process.exit(1);
    }

    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/maac_bugtracker');
    logger.info('Connected to MongoDB for database seeding...');

    // Clear collections
    await Promise.all([
      User.deleteMany({}),
      Organization.deleteMany({}),
      Membership.deleteMany({}),
      Workspace.deleteMany({}),
      Project.deleteMany({}),
      Issue.deleteMany({}),
      IssueComment.deleteMany({}),
      IssueHistory.deleteMany({}),
      Sprint.deleteMany({}),
      TestCase.deleteMany({}),
      TestSuite.deleteMany({}),
      TestRun.deleteMany({}),
      TestResult.deleteMany({}),
      Release.deleteMany({}),
      Notification.deleteMany({}),
      AuditEvent.deleteMany({}),
      Article.deleteMany({}),
    ]);
    logger.info('Cleared existing collections.');

    // 1. Create Demo Users
    const password = 'Password@123';

    const superAdmin = await User.create({
      firstName: 'Platform',
      lastName: 'SuperAdmin',
      email: (process.env.SUPER_ADMIN_EMAIL || 'admin@maacai.com').trim().toLowerCase(),
      password: process.env.SUPER_ADMIN_PASSWORD || 'SuperAdmin@123',
      role: 'super_admin',
      isEmailVerified: true,
    });

    const orgOwner = await User.create({
      firstName: 'Elena',
      lastName: 'Vance',
      email: 'owner@maacai.com',
      password,
      role: 'user',
      isEmailVerified: true,
    });

    const projectManager = await User.create({
      firstName: 'Marcus',
      lastName: 'Chen',
      email: 'pm@maacai.com',
      password,
      role: 'user',
      isEmailVerified: true,
    });

    const developer = await User.create({
      firstName: 'Alex',
      lastName: 'Rivera',
      email: 'developer@maacai.com',
      password: 'Demo@123',
      role: 'user',
      isEmailVerified: true,
    });

    const qaTester = await User.create({
      firstName: 'Sophia',
      lastName: 'Patel',
      email: 'qa@maacai.com',
      password,
      role: 'user',
      isEmailVerified: true,
    });

    logger.info('Created 5 system & organization users.');

    // 2. Create Organization
    const organization = await Organization.create({
      name: 'Acme Software Labs',
      slug: 'acme-labs',
      description: 'Enterprise B2B Cloud and Mobility Platforms',
      website: 'https://acme-labs.example.com',
      owner: orgOwner._id,
      plan: 'business',
      seatLimit: 50,
      projectLimit: 20,
    });

    // 3. Organization Memberships
    await Membership.create([
      { organization: organization._id, user: orgOwner._id, role: 'org_owner' },
      { organization: organization._id, user: projectManager._id, role: 'project_manager' },
      { organization: organization._id, user: developer._id, role: 'developer' },
      { organization: organization._id, user: qaTester._id, role: 'qa_lead' },
    ]);

    // 4. Workspace
    const workspace = await Workspace.create({
      organization: organization._id,
      name: 'Engineering & QA',
      slug: 'engineering-qa',
      description: 'Core product delivery workspace',
      createdBy: orgOwner._id,
      isDefault: true,
    });

    // 5. Projects
    const projectCloud = await Project.create({
      organization: organization._id,
      workspace: workspace._id,
      name: 'Cloud Infrastructure Engine',
      key: 'CLOUD',
      description: 'Kubernetes orchestration, distributed ingress, and telemetry pipeline',
      visibility: 'internal',
      owner: projectManager._id,
      createdBy: projectManager._id,
      issueCounter: 5,
    });

    const projectWeb = await Project.create({
      organization: organization._id,
      workspace: workspace._id,
      name: 'Web Application & Portal',
      key: 'WEB',
      description: 'Customer facing Next.js dashboard and responsive portal',
      visibility: 'internal',
      owner: projectManager._id,
      createdBy: projectManager._id,
      issueCounter: 4,
    });

    logger.info('Created organization, workspace, and projects.');

    // 6. Sprints
    const sprint1 = await Sprint.create({
      organization: organization._id,
      project: projectCloud._id,
      name: 'Sprint 24 - Ingress & Gateway Stabilization',
      goal: 'Eliminate memory leak in Envoy ingress proxy and pass all regression checks',
      status: 'active',
      startDate: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      endDate: new Date(Date.now() + 9 * 24 * 60 * 60 * 1000),
      startedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      startedBy: projectManager._id,
      createdBy: projectManager._id,
    });

    // 7. Seed Defects / Issues
    const issue1 = await Issue.create({
      organization: organization._id,
      project: projectCloud._id,
      number: 1,
      identifier: 'CLOUD-001',
      type: 'bug',
      title: 'Memory leak in Envoy ingress proxy under sustained gRPC traffic',
      description: 'Resident memory footprint grows linearly by ~50MB/hour under continuous 500 RPS load until OOMKilled.',
      stepsToReproduce: '1. Spin up test environment with 3 replicas\n2. Run k6 load test sending 500 rps gRPC payload\n3. Observe container metrics in Grafana after 3 hours',
      expectedResult: 'Memory remains steady below 256MB threshold with normal GC cycles',
      actualResult: 'Memory monotonically increases to 1024MB pod limit, triggering SIGKILL',
      severity: 'critical',
      priority: 'urgent',
      status: 'in_progress',
      assignee: developer._id,
      reporter: qaTester._id,
      sprint: sprint1._id,
      reproducibility: 'always',
      estimate: 8,
    });

    const issue2 = await Issue.create({
      organization: organization._id,
      project: projectCloud._id,
      number: 2,
      identifier: 'CLOUD-002',
      type: 'bug',
      title: 'TLS handshake timeout during mutual TLS certificate renewal',
      description: 'Incoming gateway requests hang for 30 seconds when intermediate cert rotates.',
      stepsToReproduce: '1. Trigger automated cert-manager renewal\n2. Issue HTTPS request within 10-second renewal window',
      expectedResult: 'Zero-downtime hot-reload of TLS certs',
      actualResult: '499 and 504 timeouts returned to client connections',
      severity: 'high',
      priority: 'high',
      status: 'assigned',
      assignee: developer._id,
      reporter: projectManager._id,
      sprint: sprint1._id,
      reproducibility: 'sometimes',
      estimate: 5,
    });

    const issue3 = await Issue.create({
      organization: organization._id,
      project: projectCloud._id,
      number: 3,
      identifier: 'CLOUD-003',
      type: 'bug',
      title: 'Missing tenant isolation filter in telemetry metrics aggregator query',
      description: 'Aggregated metric stream occasionally includes foreign tenant counts when organization filter parameter is omitted.',
      severity: 'critical',
      priority: 'urgent',
      status: 'ready_for_qa',
      assignee: developer._id,
      reporter: orgOwner._id,
      isConfidential: true,
      reproducibility: 'always',
      estimate: 3,
    });

    const issue4 = await Issue.create({
      organization: organization._id,
      project: projectWeb._id,
      number: 1,
      identifier: 'WEB-001',
      type: 'bug',
      title: 'Session token refresh race condition on concurrent tab focus',
      description: 'Opening multiple tabs simultaneously triggers duplicate refresh token requests, causing one tab to log out unexpectedly.',
      severity: 'high',
      priority: 'high',
      status: 'resolved',
      resolvedAt: new Date(),
      resolutionReason: 'Implemented mutex queue in Axios response interceptor for token refresh',
      assignee: developer._id,
      reporter: qaTester._id,
      estimate: 3,
    });

    // 8. Comments & History
    await IssueComment.create({
      organization: organization._id,
      issue: issue1._id,
      author: developer._id,
      body: 'Investigated with pprof heap profiles. Identified buffer retention in stream multiplexer. Writing patch now.',
      isInternal: false,
    });

    await IssueComment.create({
      organization: organization._id,
      issue: issue1._id,
      author: projectManager._id,
      body: 'Release gate requires zero critical open issues before deploying v2.4.0. Please prioritize verification.',
      isInternal: true, // Internal only
    });

    await IssueHistory.create({
      organization: organization._id,
      issue: issue1._id,
      actor: qaTester._id,
      action: 'created',
      changes: [],
    });

    // 9. QA Test Plans & Test Cases
    const testSuite = await TestSuite.create({
      organization: organization._id,
      project: projectCloud._id,
      name: 'Ingress & Security Verification Suite',
      description: 'Automated and manual sanity tests for cluster gateways',
      createdBy: qaTester._id,
    });

    const testCase1 = await TestCase.create({
      organization: organization._id,
      project: projectCloud._id,
      suite: testSuite._id,
      title: 'Verify TLS 1.3 Handshake under 100ms Latency',
      priority: 'high',
      type: 'security',
      automationStatus: 'automated',
      status: 'active',
      steps: [
        { order: 1, action: 'Execute test curl with --tlsv1.3', expectedResult: 'HTTP 200 with TLS_AES_256_GCM_SHA384' },
        { order: 2, action: 'Inspect SSL session cache hit rate', expectedResult: 'Hit rate > 95%' },
      ],
      owner: qaTester._id,
      createdBy: qaTester._id,
    });

    const testCase2 = await TestCase.create({
      organization: organization._id,
      project: projectCloud._id,
      suite: testSuite._id,
      title: 'Verify Multi-Tenant Isolation on Direct API ID Enumeration',
      priority: 'critical',
      type: 'security',
      automationStatus: 'automated',
      status: 'active',
      steps: [
        { order: 1, action: 'Authenticate as Tenant A user', expectedResult: 'JWT access token acquired' },
        { order: 2, action: 'Request GET /api/v1/issues/:tenantB_issueId', expectedResult: 'HTTP 403 or 404 Forbidden' },
      ],
      owner: qaTester._id,
      createdBy: qaTester._id,
    });

    const testPlan = await TestPlan.create({
      organization: organization._id,
      project: projectCloud._id,
      name: 'v2.4 Production Readiness Test Plan',
      status: 'active',
      assignedTesters: [qaTester._id],
      environment: 'Staging-Cluster-East',
      build: 'sha-98bf2a1',
      createdBy: qaTester._id,
    });

    const testRun = await TestRun.create({
      organization: organization._id,
      project: projectCloud._id,
      testPlan: testPlan._id,
      name: 'Regression Run #104 - Release Candidate 1',
      status: 'completed',
      assignedTester: qaTester._id,
      environment: 'Staging',
      build: 'rc-1.4.0',
      totalCases: 2,
      passedCases: 2,
      failedCases: 0,
      completedAt: new Date(),
      createdBy: qaTester._id,
    });

    await TestResult.create([
      {
        organization: organization._id,
        testRun: testRun._id,
        testCase: testCase1._id,
        testCaseVersion: 1,
        status: 'passed',
        executedBy: qaTester._id,
        executedAt: new Date(),
        notes: 'Handshake verified at 34ms average.',
      },
      {
        organization: organization._id,
        testRun: testRun._id,
        testCase: testCase2._id,
        testCaseVersion: 1,
        status: 'passed',
        executedBy: qaTester._id,
        executedAt: new Date(),
        notes: 'All 50 cross-tenant probing attempts rejected with 403 Forbidden.',
      },
    ]);

    // 10. Releases & Gates
    await Release.create({
      organization: organization._id,
      project: projectCloud._id,
      name: 'v2.4.0 Gateway Performance & Security Release',
      version: '2.4.0',
      description: 'Stabilization release addressing TLS renewal delays and Envoy proxy memory footprint',
      status: 'ready_for_release',
      plannedDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      includedIssues: [issue1._id, issue2._id, issue3._id],
      testPlan: testPlan._id,
      gates: [
        { name: 'QA Verification Passed', type: 'qa_coverage', isMandatory: true, status: 'passed' },
        { name: 'No Open Critical Defects', type: 'no_critical_bugs', isMandatory: true, status: 'pending', notes: 'Pending verification of CLOUD-001 fix' },
        { name: 'Release Lead Sign-off', type: 'approval', isMandatory: true, status: 'pending' },
      ],
      createdBy: projectManager._id,
    });

    // 11. Knowledge Article
    await Article.create({
      organization: organization._id,
      title: 'Runbook: Diagnosing Envoy Ingress Memory Leaks',
      slug: 'runbook-diagnosing-envoy-ingress-memory-leaks',
      category: 'Runbooks',
      content: '## Overview\nWhen memory spikes exceed 80% on ingress nodes:\n\n1. Port-forward the Envoy admin port: `kubectl port-forward <pod> 15000:15000`\n2. Download heap profile: `curl localhost:15000/heap_dump`\n3. Analyze with pprof tool.\n\nEnsure client disconnect timers are respected.',
      author: developer._id,
    });

    // 12. Notifications
    await Notification.create([
      {
        organization: organization._id,
        recipient: developer._id,
        actor: qaTester._id,
        type: 'issue_assigned',
        title: 'You were assigned CLOUD-001',
        body: 'Memory leak in Envoy ingress proxy under sustained gRPC traffic',
        link: `/issues/${issue1._id}`,
      },
      {
        organization: organization._id,
        recipient: developer._id,
        actor: projectManager._id,
        type: 'issue_commented',
        title: 'New comment on CLOUD-001',
        body: 'Release gate requires zero critical open issues before deploying v2.4.0.',
        link: `/issues/${issue1._id}`,
      },
    ]);

    // 13. Audit Events
    await AuditEvent.create([
      {
        eventId: uuidv4(),
        organization: organization._id,
        actor: orgOwner._id,
        actorEmail: orgOwner.email,
        type: 'organization.created',
        aggregateType: 'Organization',
        aggregateId: organization._id.toString(),
        action: 'create',
      },
      {
        eventId: uuidv4(),
        organization: organization._id,
        actor: qaTester._id,
        actorEmail: qaTester.email,
        type: 'issue.created',
        aggregateType: 'Issue',
        aggregateId: issue1._id.toString(),
        action: 'create',
        metadata: { identifier: 'CLOUD-001', severity: 'critical' },
      },
    ]);

    logger.info(`
╔═══════════════════════════════════════════════════════════════════╗
║   SEEDING COMPLETE — MAAC AI BUG TRACKING QA SAAS                 ║
╠═══════════════════════════════════════════════════════════════════╣
║   Demo Accounts:                                                  ║
║   • Super Admin:     admin@maacai.com       / SuperAdmin@123      ║
║   • Org Owner:       owner@maacai.com       / Password@123        ║
║   • Project Manager: pm@maacai.com          / Password@123        ║
║   • Developer:       developer@maacai.com   / Demo@123            ║
║   • QA Lead:         qa@maacai.com          / Password@123        ║
║                                                                   ║
║   Organization:      Acme Software Labs (acme-labs)               ║
║   Projects:          CLOUD (5 issues), WEB (4 issues)             ║
║   Sprints:           Sprint 24 (Active)                           ║
║   QA Test Plan:      v2.4 Production Readiness (2 passed runs)    ║
║   Release:           v2.4.0 (Gated promotion flow ready)          ║
╚═══════════════════════════════════════════════════════════════════╝
    `);

    process.exit(0);
  } catch (error) {
    logger.error(`Seeding error: ${error.message}`, { stack: error.stack });
    process.exit(1);
  }
};

seedData();
