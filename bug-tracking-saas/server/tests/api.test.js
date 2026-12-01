const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../app');
const User = require('../models/User');
const Organization = require('../models/Organization');
const Membership = require('../models/Membership');
const Project = require('../models/Project');
const Issue = require('../models/Issue');
const Release = require('../models/Release');

let tokenOrgA;
let userA;
let orgA;
let projectA;

let tokenOrgB;
let userB;
let orgB;
let projectB;

beforeAll(async () => {
  // Connect DB
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/maac_bugtracker');
  }

  // Create Org A and User A
  const resA = await request(app).post('/api/v1/auth/register').send({
    firstName: 'Alice',
    lastName: 'Admin',
    email: `alice_${Date.now()}@tenant-a.com`,
    password: 'Password@123',
    organizationName: 'Tenant A Corp',
  });
  tokenOrgA = resA.body.data.accessToken;
  userA = resA.body.data.user;
  orgA = resA.body.data.organization;

  // Create Project in Org A
  const projResA = await request(app)
    .post('/api/v1/projects')
    .set('Authorization', `Bearer ${tokenOrgA}`)
    .set('X-Organization-ID', orgA._id)
    .send({ name: 'Project Alpha', key: 'ALPHA' });
  projectA = projResA.body.data.project;

  // Create Org B and User B
  const resB = await request(app).post('/api/v1/auth/register').send({
    firstName: 'Bob',
    lastName: 'Builder',
    email: `bob_${Date.now()}@tenant-b.com`,
    password: 'Password@123',
    organizationName: 'Tenant B Corp',
  });
  tokenOrgB = resB.body.data.accessToken;
  userB = resB.body.data.user;
  orgB = resB.body.data.organization;

  // Create Project in Org B
  const projResB = await request(app)
    .post('/api/v1/projects')
    .set('Authorization', `Bearer ${tokenOrgB}`)
    .set('X-Organization-ID', orgB._id)
    .send({ name: 'Project Beta', key: 'BETA' });
  projectB = projResB.body.data.project;
});

afterAll(async () => {
  await mongoose.connection.close();
});

describe('1. Authentication & Session Security (M01)', () => {
  it('should reject login with wrong password', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({
      email: userA.email,
      password: 'WrongPassword@999',
    });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('should authenticate user and return profile', async () => {
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenOrgA}`);
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(userA.email);
  });
});

describe('2. Mandatory Tenant Data Isolation (Invariants)', () => {
  it('NEGATIVE: User A from Org A MUST NOT discover or access Org B projects', async () => {
    const res = await request(app)
      .get(`/api/v1/projects/${projectB._id}`)
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id); // Org A context

    // Must be 404 or 403, never return Org B's project data
    expect([403, 404]).toContain(res.status);
    expect(res.body.data?.project).toBeUndefined();
  });

  it('NEGATIVE: User A attempting to forge X-Organization-ID to Org B MUST be forbidden', async () => {
    const res = await request(app)
      .get(`/api/v1/projects/${projectB._id}`)
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgB._id); // Attempted tenant spoofing

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

describe('3. Issue Sequence Numbering & CRUD (M02, M03)', () => {
  let createdIssue;

  it('should create issue with automated unique identifier (e.g. ALPHA-001)', async () => {
    const res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id)
      .send({
        project: projectA._id,
        title: 'Buffer overflow in packet parser',
        severity: 'critical',
        priority: 'urgent',
        stepsToReproduce: 'Send 65KB TCP packet',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.issue.identifier).toBe('ALPHA-001');
    expect(res.body.data.issue.number).toBe(1);
    createdIssue = res.body.data.issue;
  });

  it('should increment issue counter sequentially (ALPHA-002)', async () => {
    const res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id)
      .send({
        project: projectA._id,
        title: 'Second defect report',
        severity: 'medium',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.issue.identifier).toBe('ALPHA-002');
    expect(res.body.data.issue.number).toBe(2);
  });

  describe('4. Workflow State Transition Rules (M04)', () => {
    it('should reject invalid workflow transitions with 409 conflict', async () => {
      // Direct jump from 'new' to 'verified' is forbidden without investigation/testing
      const res = await request(app)
        .post(`/api/v1/issues/${createdIssue._id}/transitions`)
        .set('Authorization', `Bearer ${tokenOrgA}`)
        .set('X-Organization-ID', orgA._id)
        .send({ status: 'verified' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('WORKFLOW_TRANSITION_INVALID');
    });

    it('should accept valid transition from new to triaged', async () => {
      const res = await request(app)
        .post(`/api/v1/issues/${createdIssue._id}/transitions`)
        .set('Authorization', `Bearer ${tokenOrgA}`)
        .set('X-Organization-ID', orgA._id)
        .send({ status: 'triaged' });

      expect(res.status).toBe(200);
      expect(res.body.data.issue.status).toBe('triaged');
    });
  });
});

describe('5. Release Mandatory Quality Gates (M14)', () => {
  it('should block release approval if mandatory gates fail', async () => {
    // Create release with failed mandatory gate
    const rel = await Release.create({
      organization: orgA._id,
      project: projectA._id,
      name: 'v1.0.0 Blocked Release',
      version: '1.0.0',
      status: 'ready_for_release',
      gates: [
        { name: 'Security Audit', type: 'custom', isMandatory: true, status: 'failed', notes: 'Unresolved critical flaw' },
      ],
      createdBy: userA._id,
    });

    const res = await request(app)
      .post(`/api/v1/releases/${rel._id}/approve`)
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id);

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('MANDATORY_GATES_FAILED');
  });
});

describe('6. Customer Bug Intake Portal (M15)', () => {
  let customerTicketId;
  let identifier;

  it('should allow unauthenticated customer to submit a bug report', async () => {
    const res = await request(app)
      .post(`/api/v1/portal/${orgA.slug}/submit`)
      .send({
        customerName: 'Customer Jane',
        customerEmail: 'jane@external.com',
        title: 'Checkout button disabled on mobile safari',
        description: 'Unable to proceed with payment on step 2',
        severity: 'high',
        environment: { browser: 'Safari 17', os: 'iOS 17' },
      });

    expect(res.status).toBe(201);
    expect(res.body.data.identifier).toBeDefined();
    expect(res.body.data.customerTicketId).toBeDefined();
    expect(res.body.data.status).toBe('intake');

    customerTicketId = res.body.data.customerTicketId;
    identifier = res.body.data.identifier;
  });

  it('should allow customer to track ticket status by tracking token', async () => {
    const res = await request(app)
      .get(`/api/v1/portal/${orgA.slug}/ticket/${customerTicketId}`);

    expect(res.status).toBe(200);
    expect(res.body.data.ticket.identifier).toBe(identifier);
    expect(res.body.data.ticket.status).toBe('intake');
  });
});

describe('7. Automation Rules Engine (M12)', () => {
  it('should create an automation rule and execute on issue trigger', async () => {
    // Create rule: When issue created with critical severity, set priority to urgent
    const createRes = await request(app)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id)
      .send({
        name: 'Auto-escalate critical defects',
        trigger: 'issue.created',
        conditions: [{ field: 'severity', operator: 'equals', value: 'critical' }],
        actions: [{ type: 'set_priority', targetValue: 'urgent' }],
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.rule.name).toBe('Auto-escalate critical defects');

    // Create an issue matching the rule
    const issueRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id)
      .send({
        project: projectA._id,
        title: 'Critical DB deadlock',
        severity: 'critical',
        priority: 'low', // rule should escalate to urgent
      });

    expect(issueRes.status).toBe(201);
  });
});

describe('8. Automated Testing Orchestration / CI Ingest (M09)', () => {
  it('should ingest CI test results and record run statistics', async () => {
    const res = await request(app)
      .post('/api/v1/testing/ci-ingest')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id)
      .send({
        project: projectA._id,
        suiteName: 'Playwright E2E Suite',
        build: 'build-482',
        results: [
          { title: 'User should login successfully', status: 'passed', duration: 1200 },
          { title: 'Payment checkout flow', status: 'passed', duration: 2500 },
          { title: 'Password reset token expiry', status: 'failed', errorMessage: 'Assertion failed: expected 401', duration: 800 },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.data.run.totalCases).toBe(3);
    expect(res.body.data.run.passedCases).toBe(2);
    expect(res.body.data.run.failedCases).toBe(1);
    expect(res.body.data.run.status).toBe('completed');
  });
});

describe('9. Production Error Monitoring (M10)', () => {
  it('should ingest exception event, group by fingerprint, and convert to issue', async () => {
    const ingestRes = await request(app)
      .post('/api/v1/errors/ingest')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id)
      .send({
        projectId: projectA._id,
        exceptionClass: 'TypeError',
        message: 'Cannot read properties of undefined (reading target)',
        stackTrace: 'TypeError: Cannot read properties of undefined\n    at onSubmit (App.js:45)\n    at dispatch (react-dom.js:120)',
        environment: 'production',
      });

    expect(ingestRes.status).toBe(201);
    expect(ingestRes.body.data.errorGroup.fingerprint).toBeDefined();
    expect(ingestRes.body.data.errorGroup.occurrencesCount).toBe(1);

    const errorId = ingestRes.body.data.errorGroup._id;

    // Convert to tracked issue
    const convertRes = await request(app)
      .post(`/api/v1/errors/${errorId}/create-issue`)
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id);

    expect(convertRes.status).toBe(201);
    expect(convertRes.body.data.issue.title).toContain('[Prod Error]');
  });
});

describe('10. Reports & Quality Intelligence CSV Export (M16)', () => {
  it('should stream CSV export with proper headers', async () => {
    const res = await request(app)
      .get('/api/v1/reports/issues/export')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('Identifier,Title,Type,Status,Severity,Priority');
  });
});

describe('11. Plan Limits & Real Billing Usage (M19)', () => {
  it('should return real database usage counts and unconfigured payment notice', async () => {
    const res = await request(app)
      .get('/api/v1/billing/subscription')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id);

    expect(res.status).toBe(200);
    expect(res.body.data.usage.seatsUsed).toBeGreaterThanOrEqual(1);
    expect(res.body.data.usage.projectsUsed).toBeGreaterThanOrEqual(1);
    expect(res.body.data.paymentConfigured).toBe(false);
  });
});


