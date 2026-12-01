const request = require('supertest');
jest.setTimeout(30000);
const mongoose = require('mongoose');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const app = require('../app');
const { TestingJob, TestingCheck } = require('../models/TestingLab');
const { TestPlan, } = (() => {
  try {
    return { TestPlan: require('../models/TestPlan') };
  } catch {
    return {};
  }
})();

let tokenOrgA;
let userA;
let orgA;
let projectA;

let tokenOrgB;
let orgB;

/**
 * Build a minimal valid uncompressed ZIP buffer using Node's built-in zlib.crc32.
 */
function buildZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from(content, 'utf8');
    const crc = zlib.crc32(dataBuf) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const localRecord = Buffer.concat([localHeader, nameBuf, dataBuf]);
    localParts.push(localRecord);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(Buffer.concat([centralHeader, nameBuf]));
    offset += localRecord.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

const createdZipPaths = [];
let worker;

beforeAll(async () => {
  // The API only queues jobs; run the lab worker loop in-process for these tests
  worker = require('../workers/labWorker').startWorker({ pollMs: 200 });
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/maac_bugtracker');
  }

  const ts = Date.now();
  const resA = await request(app).post('/api/v1/auth/register').send({
    firstName: 'Lab',
    lastName: 'TesterA',
    email: `lab_a_${ts}@tenant-a.com`,
    password: 'Password@123',
    organizationName: `Lab Org A ${ts}`,
  });
  tokenOrgA = resA.body.data.accessToken;
  userA = resA.body.data.user;
  orgA = resA.body.data.organization;

  const projResA = await request(app)
    .post('/api/v1/projects')
    .set('Authorization', `Bearer ${tokenOrgA}`)
    .set('X-Organization-ID', orgA._id)
    .send({ name: 'Lab Project', key: `LAB${String(ts).slice(-4)}` });
  projectA = projResA.body.data.project;

  const resB = await request(app).post('/api/v1/auth/register').send({
    firstName: 'Lab',
    lastName: 'TesterB',
    email: `lab_b_${ts}@tenant-b.com`,
    password: 'Password@123',
    organizationName: `Lab Org B ${ts}`,
  });
  tokenOrgB = resB.body.data.accessToken;
  orgB = resB.body.data.organization;
}, 30000);

afterAll(async () => {
  if (worker) await worker.stop();
  for (const p of createdZipPaths) {
    try {
      if (p && fs.existsSync(p)) fs.unlinkSync(p);
    } catch {}
  }
  await mongoose.connection.close();
});

describe('Automated Testing Lab API Integration Tests', () => {
  it('SSRF Guard: blocks localhost, loopback IP, cloud metadata IP, and non-HTTP protocols', async () => {
    const blockedUrls = [
      'http://localhost:5000/health',
      'http://127.0.0.1:8080',
      'http://169.254.169.254/latest/meta-data/',
      'ftp://example.com/file',
    ];

    for (const targetUrl of blockedUrls) {
      const res = await request(app)
        .post('/api/v1/lab/jobs/url')
        .set('Authorization', `Bearer ${tokenOrgA}`)
        .set('X-Organization-ID', orgA._id)
        .send({
          project: projectA._id,
          websiteName: 'Blocked Target',
          targetUrl,
          testingTypes: ['health_check'],
        });
      expect(res.status).toBe(400);
    }
  });

  it('GET /api/v1/lab/stats returns lab metrics and runtime flags', async () => {
    const res = await request(app)
      .get('/api/v1/lab/stats')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id);

    expect(res.status).toBe(200);
    expect(res.body.data.summary).toBeDefined();
    expect(typeof res.body.data.summary.playwrightAvailable).toBe('boolean');
    expect(typeof res.body.data.summary.sandboxAvailable).toBe('boolean');
  });

  let zipJobId;

  it('POST /api/v1/lab/jobs/zip rejects non-ZIP files', async () => {
    const res = await request(app)
      .post('/api/v1/lab/jobs/zip')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id)
      .field('project', projectA._id)
      .attach('zipFile', Buffer.from('not a zip'), 'bad.txt');

    expect(res.status).toBe(400);
  });

  it('POST /api/v1/lab/jobs/zip analyses a ZIP archive, detects static findings, and isolates tenants', async () => {
    const zipBuf = buildZipBuffer({
      'app/package.json': JSON.stringify({ name: 'sample-app', scripts: { start: 'node index.js' } }),
      'app/index.js': 'const x = eval("1+1"); console.log(x);',
    });

    const uploadRes = await request(app)
      .post('/api/v1/lab/jobs/zip')
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id)
      .field('project', projectA._id)
      .field('projectDisplayName', 'Sample Jest Zip')
      .attach('zipFile', zipBuf, 'sample.zip');

    expect(uploadRes.status).toBe(202);
    zipJobId = uploadRes.body.data.job._id;
    if (uploadRes.body.data.job.zipFilePath) {
      createdZipPaths.push(uploadRes.body.data.job.zipFilePath);
    }

    // Poll briefly until background ZIP analysis completes
    let detailRes;
    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 250));
      detailRes = await request(app)
        .get(`/api/v1/lab/jobs/${zipJobId}`)
        .set('Authorization', `Bearer ${tokenOrgA}`)
        .set('X-Organization-ID', orgA._id);
      if (!['queued', 'preparing', 'running', 'analyzing'].includes(detailRes.body.data.job.status)) {
        break;
      }
    }

    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.job.status).toBe('completed');
    expect(detailRes.body.data.checks.some((c) => c.name === 'Use of eval()' && c.status === 'failed')).toBe(true);

    // Tenant Isolation: Org B cannot read Org A's lab job
    const crossTenantRes = await request(app)
      .get(`/api/v1/lab/jobs/${zipJobId}`)
      .set('Authorization', `Bearer ${tokenOrgB}`)
      .set('X-Organization-ID', orgB._id);
    expect(crossTenantRes.status).toBe(404);
  }, 40000);

  it('Potential bugs -> Create Bug Report with developer assignment & Issue labJob reference', async () => {
    const bugsRes = await request(app)
      .get(`/api/v1/lab/jobs/${zipJobId}/potential-bugs`)
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id);

    expect(bugsRes.status).toBe(200);
    expect(bugsRes.body.data.potentialBugs.length).toBeGreaterThan(0);

    const evalBug = bugsRes.body.data.potentialBugs.find((b) => b.title.includes('eval'));
    expect(evalBug).toBeDefined();

    const createRes = await request(app)
      .post(`/api/v1/lab/jobs/${zipJobId}/bugs`)
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id)
      .send({ selectedCheckIds: [evalBug.checkId], assignee: userA._id });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.count).toBe(1);
    const createdIssueId = createRes.body.data.issues[0]._id;

    // Issue endpoint includes originating labJob for QA retesting
    const issueRes = await request(app)
      .get(`/api/v1/issues/${createdIssueId}`)
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id);

    expect(issueRes.status).toBe(200);
    expect(issueRes.body.data.issue.assignee._id).toBe(userA._id);
    expect(issueRes.body.data.issue.labJob).toBeDefined();
    expect(issueRes.body.data.issue.labJob._id).toBe(zipJobId);
  });

  it('POST /api/v1/lab/jobs/:jobId/rerun starts a fresh retest job from a ZIP job', async () => {
    const rerunRes = await request(app)
      .post(`/api/v1/lab/jobs/${zipJobId}/rerun`)
      .set('Authorization', `Bearer ${tokenOrgA}`)
      .set('X-Organization-ID', orgA._id);

    expect(rerunRes.status).toBe(202);
    expect(rerunRes.body.data.job._id).not.toBe(zipJobId);

    // Wait briefly for async execution to finish cleanly before afterAll closes mongoose
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const check = await TestingJob.findById(rerunRes.body.data.job._id).lean();
      if (check && !['queued', 'preparing', 'running', 'analyzing'].includes(check.status)) break;
    }
  }, 20000);
});

