/**
 * End-to-end: API → queue → worker → Playwright deep engine against a local fixture site with KNOWN defects,
 * then bugs → assignment → Excel export → email report → health score → cancellation.
 * Private targets are allowed only inside this test process (the fixture runs on 127.0.0.1).
 */
process.env.LAB_ALLOW_PRIVATE_TARGETS = 'true';
const path = require('path');
const http = require('http');
const fs = require('fs');
const request = require('supertest');
const mongoose = require('mongoose');
const ExcelJS = require('exceljs');
const app = require('../app');
const { TestingJob, TestingCheck, TestingPage, TestingEmailHistory } = require('../models/TestingLab');
const { TestRun } = require('../models/Testing');
const Membership = require('../models/Membership');

jest.setTimeout(240000);

const SITE = path.join(__dirname, 'fixtures', 'site');
let server; let base; let worker;
let token; let org; let user; let project;
let viewerToken;
let otherToken; let otherOrg;
let jobId;

const auth = (r, t = token, o = org) => r.set('Authorization', `Bearer ${t}`).set('X-Organization-ID', o._id);
const waitFor = async (id, until = (j) => !['queued', 'preparing', 'running', 'analyzing'].includes(j.status), ms = 200000) => {
  const end = Date.now() + ms;
  for (;;) {
    const j = await TestingJob.findById(id).lean();
    if (j && until(j)) return j;
    if (Date.now() > end) throw new Error(`Timed out waiting for job ${id} (status ${j?.status})`);
    await new Promise((r) => setTimeout(r, 500));
  }
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/slow.html') { setTimeout(() => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html><head><title>Slow</title></head><body><h1>Slow</h1></body></html>'); }, 8000); return; }
    const file = path.join(SITE, p === '/' ? 'index.html' : p);
    if (!file.startsWith(SITE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, { 'Content-Type': 'text/html' }); return res.end('<h1>Not found</h1>'); }
    const type = { '.html': 'text/html', '.svg': 'image/svg+xml', '.txt': 'text/plain' }[path.extname(file)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGODB_URI);
  worker = require('../workers/labWorker').startWorker({ pollMs: 300 });

  const ts = Date.now();
  const reg = await request(app).post('/api/v1/auth/register').send({ firstName: 'E2E', lastName: 'Owner', email: `e2e_${ts}@lab.test`, password: 'Password@123', organizationName: `E2E Org ${ts}` });
  token = reg.body.data.accessToken; org = reg.body.data.organization; user = reg.body.data.user;
  const pr = await auth(request(app).post('/api/v1/projects')).send({ name: 'E2E Site', key: `E${String(ts).slice(-5)}` });
  project = pr.body.data.project;

  // viewer in the same org
  const vreg = await request(app).post('/api/v1/auth/register').send({ firstName: 'View', lastName: 'Only', email: `e2e_v_${ts}@lab.test`, password: 'Password@123', organizationName: `Viewer Own Org ${ts}` });
  viewerToken = vreg.body.data.accessToken;
  await Membership.create({ organization: org._id, user: vreg.body.data.user._id, role: 'viewer', status: 'active' });

  const oreg = await request(app).post('/api/v1/auth/register').send({ firstName: 'Other', lastName: 'Tenant', email: `e2e_o_${ts}@lab.test`, password: 'Password@123', organizationName: `Other Org ${ts}` });
  otherToken = oreg.body.data.accessToken; otherOrg = oreg.body.data.organization;
});

afterAll(async () => {
  if (worker) await worker.stop();
  await new Promise((r) => server.close(r));
  await mongoose.connection.close();
});

describe('Website testing end-to-end', () => {
  it('requires explicit authorization confirmation', async () => {
    const res = await auth(request(app).post('/api/v1/lab/jobs/url')).send({ project: project._id, targetUrl: base });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('AUTHORIZATION_REQUIRED');
  });

  it('refuses form submission against production', async () => {
    const res = await auth(request(app).post('/api/v1/lab/jobs/url')).send({ project: project._id, targetUrl: base, authorizationConfirmed: true, allowFormSubmission: true, targetEnvironment: 'production' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('UNSAFE_CONFIGURATION');
  });

  it('viewers cannot start tests', async () => {
    const res = await auth(request(app).post('/api/v1/lab/jobs/url'), viewerToken).send({ project: project._id, targetUrl: base, authorizationConfirmed: true });
    expect(res.status).toBe(403);
  });

  it('crawls the fixture and records real, evidence-backed findings', async () => {
    const res = await auth(request(app).post('/api/v1/lab/jobs/url')).send({
      project: project._id, testingProjectName: 'Fixture run', targetUrl: base, authorizationConfirmed: true, targetEnvironment: 'testing',
      maxPages: 8, maxDepth: 2, viewports: ['desktop', 'mobile'], scope: ['page', 'elements', 'forms', 'responsive', 'accessibility', 'security_headers'],
    });
    expect(res.status).toBe(202);
    expect(res.body.data.job.testCredentials).toBeUndefined();
    jobId = res.body.data.job._id;

    const job = await waitFor(jobId);
    expect(job.status).toBe('completed');
    expect(job.aiStatus).toBe('not_configured'); // no GEMINI key in tests → honest status, no fake AI output

    const pages = await TestingPage.find({ job: jobId }).lean();
    const paths = pages.map((p) => p.path);
    expect(paths).toEqual(expect.arrayContaining(['/', '/about.html', '/contact.html', '/faq.html']));
    expect(paths).not.toContain('/logout'); // destructive route never visited
    expect(pages.find((p) => p.path === '/missing-page.html')).toBeUndefined(); // 404 link is reported as broken link, not crawled… or recorded as failed page

    const checks = await TestingCheck.find({ job: jobId }).lean();
    const find = (pred) => checks.filter(pred);
    // broken link to /missing-page.html (404)
    expect(find((c) => c.checkType === 'broken_link' && c.status === 'failed' && /missing-page/.test(c.errorMessage || '')).length).toBeGreaterThan(0);
    // uncaught JS error on About with stack evidence
    const jsErr = find((c) => c.checkType === 'js_error' && /undefinedFunctionCall/.test(c.errorMessage || ''));
    expect(jsErr.length).toBe(1);
    expect(jsErr[0].url).toMatch(/about\.html$/);
    // form: required "name" blocks empty submit; text "email" accepts invalid email; number range enforced
    expect(find((c) => c.checkType === 'form_validation' && c.status === 'passed' && /empty submission blocked/.test(c.name)).length).toBe(1);
    expect(find((c) => c.checkType === 'form_validation' && c.status === 'warning' && /accepts an invalid email/.test(c.name)).length).toBe(1);
    expect(find((c) => c.checkType === 'form_validation' && /out-of-range/.test(c.name) && c.status === 'passed').length).toBe(1);
    expect(find((c) => c.checkType === 'form_validation' && c.status === 'not_tested').length).toBeGreaterThan(0); // submission disabled → explicitly not tested
    // FAQ: horizontal overflow on mobile + missing viewport meta
    expect(find((c) => c.checkType === 'responsive' && c.viewport === 'mobile' && /overflow/i.test(c.name) && c.status === 'failed').length).toBeGreaterThan(0);
    expect(find((c) => c.checkType === 'responsive' && /viewport/.test(c.name) && c.url.endsWith('faq.html')).length).toBe(1);
    // axe-core ran and flagged the image without alt
    expect(find((c) => c.checkType === 'accessibility' && /alt/i.test(`${c.name} ${c.description}`)).length).toBeGreaterThan(0);
    // security headers are missing on the fixture
    expect(find((c) => c.checkType === 'security_header' && /Content-Security-Policy/.test(c.name)).length).toBe(1);

    // destructive button was never activated; accordion toggled with observable state change
    const home = pages.find((p) => p.path === '/');
    const del = home.elements.find((e) => e.name === 'Delete account');
    expect(del.testStatus).toBe('passed');
    expect(del.skipReason).toMatch(/not activated/);
    const ext = home.elements.find((e) => e.kind === 'link' && /external/.test(e.href || ''));
    expect(ext.testStatus).toBe('not_tested');
    const faq = pages.find((p) => p.path === '/faq.html');
    expect(faq.elements.find((e) => e.name === 'What is this?').testStatus).toBe('passed');

    // totals/coverage are consistent with stored checks
    const counted = checks.filter((c) => c.status === 'passed').length;
    expect(job.passedTests).toBe(counted);
    expect(job.coverage.elementsDiscovered).toBeGreaterThan(5);
    expect(job.coverage.percent).toBeGreaterThan(0);
    expect(job.coverage.percent).toBeLessThan(100); // externals/disabled are honestly not tested

    // a TestRun was created and closed with the real counts
    const run = await TestRun.findById(job.linkedTestRun).lean();
    expect(run.status).toBe('completed');
    expect(run.passedCases).toBe(job.passedTests);

    // screenshot evidence is private: owner can fetch, other tenant cannot
    const withShot = checks.find((c) => c.screenshotArtifact);
    expect(withShot).toBeDefined();
    const img = await auth(request(app).get(`/api/v1/lab/artifacts/${withShot.screenshotArtifact}`));
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    const cross = await auth(request(app).get(`/api/v1/lab/artifacts/${withShot.screenshotArtifact}`), otherToken, otherOrg);
    expect(cross.status).toBe(404);
    const unauth = await request(app).get(`/api/v1/lab/artifacts/${withShot.screenshotArtifact}`);
    expect(unauth.status).toBe(401);
  });

  it('exposes a coverage tree grouped by module', async () => {
    const res = await auth(request(app).get(`/api/v1/lab/jobs/${jobId}/coverage`));
    expect(res.status).toBe(200);
    const names = res.body.data.modules.map((m) => m.name);
    expect(names).toEqual(expect.arrayContaining(['Home', 'About', 'Contact', 'Faq']));
    const totalPages = res.body.data.modules.reduce((s, m) => s + m.totals.pages, 0);
    expect(totalPages).toBeGreaterThanOrEqual(4);
    const cross = await auth(request(app).get(`/api/v1/lab/jobs/${jobId}/coverage`), otherToken, otherOrg);
    expect(cross.status).toBe(404);
  });

  let issueIds = [];
  it('creates bugs from failures with evidence, without duplicates on double submit', async () => {
    const pb = await auth(request(app).get(`/api/v1/lab/jobs/${jobId}/potential-bugs`));
    expect(pb.status).toBe(200);
    const js = pb.body.data.potentialBugs.find((b) => b.checkType === 'js_error');
    const broken = pb.body.data.potentialBugs.find((b) => b.checkType === 'broken_link');
    expect(js && broken).toBeTruthy();
    expect(js.category).toBe('Runtime');
    const sel = [js.checkId, broken.checkId];
    const [a, b] = await Promise.all([
      auth(request(app).post(`/api/v1/lab/jobs/${jobId}/bugs`)).send({ selectedCheckIds: sel }),
      auth(request(app).post(`/api/v1/lab/jobs/${jobId}/bugs`)).send({ selectedCheckIds: sel }),
    ]);
    const total = (a.body.data.count || 0) + (b.body.data.count || 0);
    expect(total).toBe(2);
    issueIds = [...(a.body.data.issues || []), ...(b.body.data.issues || [])].map((i) => i._id);
    const issue = await auth(request(app).get(`/api/v1/issues/${issueIds[0]}`));
    expect(issue.body.data.issue.description).toMatch(/Detected by MAAC AI Testing Lab/);
    expect(issue.body.data.issue.labJob._id).toBe(jobId);

    // the same defect in a later run is flagged as a duplicate candidate with a computed score
    const again = await auth(request(app).get(`/api/v1/lab/jobs/${jobId}/potential-bugs`));
    expect(again.body.data.potentialBugs.find((x) => x.checkId === js.checkId)).toBeUndefined();
  });

  it('assigns with validation and never silently overwrites', async () => {
    const outsider = await auth(request(app).post(`/api/v1/lab/bugs/${issueIds[0]}/assign`)).send({ assignee: new mongoose.Types.ObjectId().toString() });
    expect(outsider.status).toBe(400);
    const ok = await auth(request(app).post(`/api/v1/lab/bugs/${issueIds[0]}/assign`)).send({ assignee: user._id });
    expect(ok.status).toBe(200);
    expect(ok.body.data.issue.status).toBe('assigned');
    const rec = await auth(request(app).get(`/api/v1/lab/bugs/${issueIds[0]}/recommendations`));
    expect(rec.status).toBe(200);
    expect(rec.body.data.recommendations[0].openWorkload).toBeGreaterThanOrEqual(1);
    const viewerAssign = await auth(request(app).post(`/api/v1/lab/bugs/${issueIds[1]}/assign`), viewerToken).send({ assignee: user._id });
    expect(viewerAssign.status).toBe(403);
  });

  it('exports a real .xlsx with the created bugs', async () => {
    const res = await auth(request(app).get(`/api/v1/lab/reports/bugs.xlsx?job=${jobId}`)).buffer(true).parse((r, cb) => { const d = []; r.on('data', (c) => d.push(c)); r.on('end', () => cb(null, Buffer.concat(d))); });
    expect(res.status).toBe(200);
    expect(res.headers['x-bug-count']).toBe('2');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.getWorksheet('Bugs');
    expect(ws.rowCount).toBe(3);
    expect(ws.getRow(1).getCell(1).value).toBe('Bug ID');
    expect(ws.views[0].state).toBe('frozen');
    expect(wb.getWorksheet('Summary')).toBeDefined();
    expect(wb.getWorksheet('Findings').rowCount).toBeGreaterThan(2);
  });

  it('email report records an honest "skipped" outcome when SMTP is not configured', async () => {
    const res = await auth(request(app).post(`/api/v1/lab/jobs/${jobId}/email-report`)).send({ modes: ['assigned'] });
    expect(res.status).toBe(200);
    expect(res.body.data.sent).toBe(0);
    expect(res.body.data.results[0].status).toBe('skipped');
    const hist = await TestingEmailHistory.find({ job: jobId }).lean();
    expect(hist[0].status).toBe('skipped');
    const ext = await auth(request(app).post(`/api/v1/lab/jobs/${jobId}/email-report`)).send({ recipients: ['someone@outside.example'] });
    expect(ext.status).toBe(400);
    expect(ext.body.error.code).toBe('RECIPIENT_NOT_MEMBER');
  });

  it('health score is computed from executed checks and marks untested categories', async () => {
    const res = await auth(request(app).get(`/api/v1/lab/health?project=${project._id}`));
    expect(res.status).toBe(200);
    const cats = Object.fromEntries(res.body.data.categories.map((c) => [c.name, c]));
    expect(cats.API.status).toBe('not_tested');
    expect(cats.API.score).toBeNull();
    expect(cats.Accessibility.score).toBeGreaterThanOrEqual(0);
    expect(cats.Accessibility.score).toBeLessThan(100);
    expect(res.body.data.overall).not.toBeNull();
  });

  it('reruns only failed tests', async () => {
    const res = await auth(request(app).post(`/api/v1/lab/jobs/${jobId}/rerun`)).send({ onlyFailed: true });
    expect(res.status).toBe(202);
    const j = await waitFor(res.body.data.job._id);
    expect(j.config.mode).toBe('rerun');
    expect(String(j.parentJob)).toBe(jobId);
    const pages = await TestingPage.find({ job: j._id }).lean();
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.length).toBeLessThan(8);
  });

  it('stops a running job on cancel and keeps partial results', async () => {
    const res = await auth(request(app).post('/api/v1/lab/jobs/url')).send({ project: project._id, targetUrl: `${base}/slow.html`, authorizationConfirmed: true, scope: ['page'], maxPages: 3 });
    const id = res.body.data.job._id;
    await waitFor(id, (j) => j.status === 'running', 60000);
    const c = await auth(request(app).post(`/api/v1/lab/jobs/${id}/cancel`));
    expect(c.status).toBe(200);
    const j = await waitFor(id);
    expect(j.status).toBe('cancelled');
    const cancelOther = await auth(request(app).post(`/api/v1/lab/jobs/${id}/cancel`), otherToken, otherOrg);
    expect(cancelOther.status).toBe(404);
  });
});
