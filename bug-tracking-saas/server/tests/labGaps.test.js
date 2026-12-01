/**
 * Testing Lab gap features:
 *   1. Server-app ZIP testing (Docker sandbox, internal-only network, Playwright)
 *   2. Per-stage selection for ZIP runs
 *   3. Desktop / tablet / mobile visual regression
 *   4. Allure HTML report on the run page
 *
 * Unit tests always run. Integration tests use the real engines and are skipped (with a printed reason)
 * when Docker / Java are not available on the machine running the suite.
 */
process.env.LAB_ALLOW_PRIVATE_TARGETS = 'true'; // fixture site runs on 127.0.0.1 (test process only)
const path = require('path');
const http = require('http');
const fs = require('fs');
const { execFileSync } = require('child_process');
const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../app');
const { TestingJob, TestingCheck, TestingArtifact } = require('../models/TestingLab');
const { buildZipBuffer } = require('./helpers/zip');
const { resolveStages } = require('../services/lab/sandboxService');
const { detectServerApp, parseListenPorts } = require('../services/lab/serverAppTester');
const { toAllureResult, injectShim, allureStatus } = require('../services/lab/allureReportService');
const { _parseZipStages: parseZipStages } = require('../controllers/testingLabController');
const { DOCKER_BIN } = require('../services/dockerSandboxService');

jest.setTimeout(900000);

const SITE = path.join(__dirname, 'fixtures', 'site');
const dockerOk = (() => { try { execFileSync(DOCKER_BIN, ['info'], { stdio: 'ignore', timeout: 20000 }); return true; } catch { return false; } })();

// ─── Unit tests ───────────────────────────────────────────────────────────────
describe('ZIP stage selection (unit)', () => {
  it('parses JSON and comma lists, treats "all" as empty, rejects unknown stages', () => {
    expect(parseZipStages('["build","test"]')).toEqual(['build', 'test']);
    expect(parseZipStages('install, lint')).toEqual(['install', 'lint']);
    expect(parseZipStages('')).toEqual([]);
    expect(parseZipStages(JSON.stringify(['install', 'audit', 'lint', 'typecheck', 'build', 'test', 'semgrep', 'browser', 'server']))).toEqual([]);
    expect(() => parseZipStages('["build","rm -rf /"]')).toThrow(/Unknown ZIP testing stage/);
  });

  it('adds the stages a selected stage depends on', () => {
    const a = resolveStages(['test']);
    expect([...a.selected].sort()).toEqual(['install', 'test']);
    expect(a.autoAdded).toEqual(['install']);
    const b = resolveStages(['browser']);
    expect([...b.selected].sort()).toEqual(['browser', 'build', 'install']);
    expect(resolveStages(['audit']).autoAdded).toEqual([]);
    expect(resolveStages([]).all).toBe(true);
    expect(resolveStages(undefined).selected.size).toBe(9);
  });
});

describe('Server-app detection (unit)', () => {
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'maac-detect-'));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('detects Express apps, plain node:http servers, and ignores frontend dev servers', () => {
    fs.writeFileSync(path.join(tmp, 'server.js'), "const http = require('http');\nhttp.createServer((q, s) => s.end('ok')).listen(3000);");
    expect(detectServerApp({ scripts: { start: 'node server.js' }, dependencies: { express: '^4' } }, tmp)).toMatchObject({ isServer: true, serverDep: 'express', command: 'npm start --silent' });
    expect(detectServerApp({ scripts: { start: 'node server.js' } }, tmp)).toMatchObject({ isServer: true, serverDep: 'node:http' });
    const fe = fs.mkdtempSync(path.join(tmp, 'fe-'));
    fs.writeFileSync(path.join(fe, 'index.js'), "import React from 'react';");
    expect(detectServerApp({ scripts: { start: 'react-scripts start', build: 'react-scripts build' }, dependencies: { react: '^18' } }, fe).isServer).toBe(false);
    expect(detectServerApp({ scripts: { dev: 'vite', build: 'vite build' }, devDependencies: { vite: '^5' } }, fe).isServer).toBe(false);
  });

  it('reads LISTEN sockets from /proc/net/tcp', () => {
    const sample = [
      '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
      '   0: 00000000:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 1',
      '   1: 0100007F:1F90 0100007F:D2F0 01 00000000:00000000 00:00000000 00000000  1000        0 2',
      '   2: 0B00007F:836D 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 3', // Docker DNS 127.0.0.11
      '   3: 0100007F:1F91 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 4', // loopback-only
      '   4: 00000000000000000000000000000000:1F40 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 5', // [::]:8000
    ].join('\n');
    expect(parseListenPorts(sample).sort()).toEqual([3000, 8000]);
  });
});

describe('Allure mapping (unit)', () => {
  it('maps statuses, severities, steps and evidence', () => {
    const r = toAllureResult({
      name: 'Broken link', checkType: 'broken_link', status: 'failed', severity: 'high', category: 'Functional', url: 'http://x/a',
      viewport: 'mobile', steps: ['Open page', 'Click link'], expectedResult: '200', actualResult: '404', errorMessage: 'HTTP 404', createdAt: new Date(), durationMs: 120,
    }, { targetUrl: 'http://x', project: 'p' }, { name: 'Screenshot', source: 'a.png', type: 'image/png' });
    expect(r.status).toBe('failed');
    expect(r.labels).toEqual(expect.arrayContaining([{ name: 'severity', value: 'critical' }, { name: 'suite', value: 'Functional' }, { name: 'tag', value: 'mobile' }]));
    expect(r.steps.map((s) => s.status)).toEqual(['passed', 'failed']);
    expect(r.statusDetails.message).toBe('HTTP 404');
    expect(r.attachments).toHaveLength(1);
    expect(r.stop - r.start).toBe(120);
    expect(toAllureResult({ name: 'w', checkType: 'lint', status: 'warning' }, {}).status).toBe('broken');
    expect(toAllureResult({ name: 'n', checkType: 'lint', status: 'not_tested' }, {}).status).toBe('skipped');
    expect(toAllureResult({ name: 'b', checkType: 'lint', status: 'blocked' }, {}).status).toBe('unknown');
  });
  it('escapes HTML from tested sites in descriptions and injects the storage shim', () => {
    const r = toAllureResult({ name: 'x', checkType: 'custom', status: 'passed', actualResult: '<img src=x onerror=alert(1)>' }, {});
    expect(r.description).not.toContain('<img');
    expect(injectShim('<html><head><title>a</title></head></html>')).toMatch(/^<html><head><script>/);
  });
});

// ─── Integration ──────────────────────────────────────────────────────────────
let server; let base; let worker; let token; let org; let project;
const auth = (r) => r.set('Authorization', `Bearer ${token}`).set('X-Organization-ID', org._id);
const waitFor = async (id, ms = 800000) => {
  const end = Date.now() + ms;
  for (;;) {
    const j = await TestingJob.findById(id).lean();
    if (j && !['queued', 'preparing', 'running', 'analyzing'].includes(j.status)) return j;
    if (Date.now() > end) throw new Error(`Timed out waiting for job ${id} (status ${j?.status})`);
    await new Promise((r) => setTimeout(r, 1000));
  }
};
const checksOf = (jobId) => TestingCheck.find({ job: jobId }).lean();
const startUrlJob = async (extra = {}) => {
  const res = await auth(request(app).post('/api/v1/lab/jobs/url')).send({
    project: project._id, targetUrl: base, authorizationConfirmed: true, targetEnvironment: 'testing',
    maxPages: 2, maxDepth: 1, viewports: ['desktop', 'tablet', 'mobile'], scope: ['page', 'responsive'], aiPageLimit: 0,
    maxElementTestsPerPage: 0, visualRegression: true, ...extra,
  });
  expect(res.status).toBe(202);
  return res.body.data.job._id;
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(SITE, p === '/' ? 'index.html' : p);
    if (!file.startsWith(SITE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, { 'Content-Type': 'text/html' }); return res.end('<h1>Not found</h1>'); }
    res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.svg': 'image/svg+xml', '.txt': 'text/plain' }[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGODB_URI);
  worker = require('../workers/labWorker').startWorker({ pollMs: 500 });
  const ts = Date.now();
  const reg = await request(app).post('/api/v1/auth/register').send({ firstName: 'Gap', lastName: 'Owner', email: `gaps_${ts}@lab.test`, password: 'Password@123', organizationName: `Gaps Org ${ts}` });
  token = reg.body.data.accessToken; org = reg.body.data.organization;
  const pr = await auth(request(app).post('/api/v1/projects')).send({ name: 'Gaps', key: `G${String(ts).slice(-5)}` });
  project = pr.body.data.project;
});

afterAll(async () => {
  if (worker) await worker.stop();
  await new Promise((r) => server.close(r));
  await mongoose.connection.close();
});

describe('Visual regression on desktop, tablet and mobile', () => {
  let firstJob;
  it('records a "no baseline" result per viewport and stores a screenshot per viewport', async () => {
    firstJob = await startUrlJob();
    const j = await waitFor(firstJob);
    expect(['completed', 'timeout']).toContain(j.status);
    const vr = (await checksOf(firstJob)).filter((c) => c.checkType === 'visual_regression');
    for (const vp of ['desktop', 'tablet', 'mobile']) {
      expect(vr.some((c) => c.viewport === vp && c.status === 'not_tested')).toBe(true);
    }
    const shots = await TestingArtifact.find({ job: firstJob, artifactType: 'screenshot', viewport: { $exists: true } }).lean();
    expect(new Set(shots.map((s) => s.viewport))).toEqual(new Set(['desktop', 'tablet', 'mobile']));
  });

  it('approves one baseline per viewport and compares each viewport on the next run', async () => {
    const cov = await auth(request(app).get(`/api/v1/lab/jobs/${firstJob}/coverage`));
    expect(cov.status).toBe(200);
    const pageId = JSON.stringify(cov.body.data).match(/"_id":"([a-f0-9]{24})","url":"http:\/\/127\.0\.0\.1:\d+\/"/)?.[1]
      || (await require('../models/TestingLab').TestingPage.findOne({ job: firstJob, url: base }).lean())._id;
    const pg = await auth(request(app).get(`/api/v1/lab/jobs/${firstJob}/pages/${pageId}`));
    expect(pg.status).toBe(200);
    const { viewportShots } = pg.body.data;
    expect(Object.keys(viewportShots).sort()).toEqual(['desktop', 'mobile', 'tablet']);
    for (const vp of ['desktop', 'tablet', 'mobile']) {
      const ap = await auth(request(app).post(`/api/v1/lab/artifacts/${viewportShots[vp]}/approve-baseline`));
      expect(ap.status).toBe(200);
      expect(ap.body.data.baseline.viewport).toBe(vp);
    }
    const again = await auth(request(app).get(`/api/v1/lab/jobs/${firstJob}/pages/${pageId}`));
    expect(again.body.data.baselines.map((b) => b.viewport).sort()).toEqual(['desktop', 'mobile', 'tablet']);

    const second = await startUrlJob();
    await waitFor(second);
    const vr = (await checksOf(second)).filter((c) => c.checkType === 'visual_regression' && c.url === base);
    for (const vp of ['desktop', 'tablet', 'mobile']) {
      const c = vr.find((x) => x.viewport === vp);
      expect(c).toBeDefined();
      expect(c.status).toBe('passed'); // unchanged static fixture → matches its baseline
      expect(c.name).toMatch(new RegExp(`Matches ${vp} visual baseline`));
    }
  });

  it('builds an Allure report for the run, serves it org-scoped, and it renders in a sandboxed iframe', async () => {
    const st = await allureStatus();
    if (!st.available) { console.warn('SKIP Allure render: Java/Allure CLI not available'); return; }
    const gen = await auth(request(app).post(`/api/v1/lab/jobs/${firstJob}/allure`));
    expect([200, 201]).toContain(gen.status);
    expect(gen.body.data.available).toBe(true);
    const meta = await auth(request(app).get(`/api/v1/lab/jobs/${firstJob}/allure?meta=1`));
    expect(meta.body.data).toMatchObject({ available: true, stale: false });

    const html = await auth(request(app).get(`/api/v1/lab/jobs/${firstJob}/allure`)).buffer(true).parse((res, cb) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => cb(null, d)); });
    expect(html.status).toBe(200);
    expect(html.headers['content-type']).toMatch(/text\/html/);
    expect(html.body).toContain('localStorage'); // shim present
    expect(html.body.length).toBeGreaterThan(50000);

    // another tenant cannot read it
    const ts = Date.now();
    const other = await request(app).post('/api/v1/auth/register').send({ firstName: 'O', lastName: 'T', email: `gaps_o_${ts}@lab.test`, password: 'Password@123', organizationName: `Other ${ts}` });
    const x = await request(app).get(`/api/v1/lab/jobs/${firstJob}/allure`).set('Authorization', `Bearer ${other.body.data.accessToken}`).set('X-Organization-ID', other.body.data.organization._id);
    expect(x.status).toBe(404);

    // Render exactly like the run page does: blob URL inside <iframe sandbox="allow-scripts">
    const { chromium } = require('playwright');
    const host = http.createServer((req, res) => {
      if (req.url === '/report') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(html.body); }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<html><body><script>fetch('/report').then(r=>r.text()).then(t=>{const f=document.createElement('iframe');f.sandbox='allow-scripts';f.style.width='1200px';f.style.height='900px';f.src=URL.createObjectURL(new Blob([t],{type:'text/html'}));document.body.appendChild(f)})</script></body></html>`);
    });
    await new Promise((r) => host.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`http://127.0.0.1:${host.address().port}/`);
      const frame = page.frameLocator('iframe');
      await frame.locator('text=/test cases/i').first().waitFor({ timeout: 60000 });
      const text = await frame.locator('body').innerText();
      expect(text).toMatch(/test cases/i);
      expect(text).toMatch(/Testing Lab/i);
    } finally {
      await browser.close();
      host.close();
    }
  });
});

const describeDocker = dockerOk ? describe : describe.skip;
if (!dockerOk) console.warn('SKIP server-app ZIP tests: Docker not available');

describeDocker('ZIP: server application testing + stage selection (Docker)', () => {
  const upload = async (files, stages, name) => {
    const req = auth(request(app).post('/api/v1/lab/jobs/zip'))
      .field('project', project._id).field('projectDisplayName', name).field('executionTimeout', '900')
      .attach('zipFile', buildZipBuffer(files), `${name}.zip`);
    if (stages) req.field('stages', JSON.stringify(stages));
    const res = await req;
    expect(res.status).toBe(202);
    return res.body.data.job._id;
  };
  const leftovers = (jobId) => {
    const id = String(jobId).slice(-12);
    const c = execFileSync(DOCKER_BIN, ['ps', '-a', '--filter', `name=maac-lab-${id}`, '--format', '{{.Names}}'], { encoding: 'utf8' }).trim();
    const n = execFileSync(DOCKER_BIN, ['network', 'ls', '--filter', `name=maac-lab-${id}`, '--format', '{{.Name}}'], { encoding: 'utf8' }).trim();
    return `${c}${n}`;
  };

  it('starts an Express app in the sandbox (only the selected "server" stage) and browser-tests it', async () => {
    const jobId = await upload({
      'package.json': JSON.stringify({ name: 'gap-express', version: '1.0.0', scripts: { start: 'node server.js', test: 'node -e "process.exit(0)"' }, dependencies: { express: '^4.19.2' } }),
      'server.js': [
        "const express = require('express');",
        'const app = express();',
        "app.get('/', (q, s) => s.send('<!doctype html><html lang=\"en\"><head><title>Gap Express</title><meta name=\"viewport\" content=\"width=device-width\"></head><body><h1>Home</h1><a href=\"/about\">About</a> <a href=\"/missing\">Missing</a></body></html>'));",
        "app.get('/about', (q, s) => s.send('<!doctype html><html lang=\"en\"><head><title>About</title></head><body><h1>About</h1><a href=\"/\">Home</a></body></html>'));",
        "app.get('/missing', (q, s) => { console.error('Error: lookup failed for /missing'); s.status(500).send('boom'); });",
        'app.listen(process.env.PORT || 3000);',
      ].join('\n'),
    }, ['server'], 'gap-express');

    const j = await waitFor(jobId);
    const checks = await checksOf(jobId);
    const names = checks.map((c) => `${c.status} ${c.checkType} ${c.name}`);
    expect(j.config.stages).toEqual(['server']);
    expect(checks.find((c) => c.checkType === 'build_check' && /Dependency installation/.test(c.name))?.status).toBe('passed');
    const started = checks.find((c) => c.checkType === 'server_start' && /Server application started/.test(c.name));
    expect(started).toBeDefined();
    // Playwright reached the app through the relay and recorded real page results
    const pages = checks.filter((c) => c.url && /^http:\/\/127\.0\.0\.1:\d+\//.test(c.url));
    expect(pages.length).toBeGreaterThan(0);
    // the link to /missing (HTTP 500) is reported on the page that contains it
    expect(checks.some((c) => c.checkType === 'broken_link' && /Missing/.test(c.name) && /500/.test(c.name) && c.status === 'failed')).toBe(true);
    expect(checks.some((c) => c.checkType === 'http_status' && /\/about$/.test(c.url) && c.status === 'passed')).toBe(true);
    expect(checks.some((c) => c.checkType === 'server_start' && /error line/.test(c.name) && c.status === 'warning')).toBe(true);
    // Unselected stages are recorded as skipped, never run
    for (const n of ['npm audit', 'ESLint', 'Project tests']) {
      const c = checks.find((x) => x.name === n);
      expect(c?.status).toBe('skipped');
    }
    expect(names.some((n) => /Project tests \(/.test(n))).toBe(false);
    expect(leftovers(jobId)).toBe('');
  });

  it('reports an app that crashes on startup with its log, and cleans up', async () => {
    const jobId = await upload({
      'package.json': JSON.stringify({ name: 'gap-crash', version: '1.0.0', main: 'server.js', scripts: { start: 'node server.js' } }),
      'server.js': "const http = require('http');\nif (!process.env.DATABASE_URL) { console.error('Fatal: DATABASE_URL is not set'); process.exit(1); }\nhttp.createServer((q, s) => s.end('ok')).listen(3000);",
    }, ['server'], 'gap-crash');
    await waitFor(jobId);
    const c = (await checksOf(jobId)).find((x) => x.checkType === 'server_start');
    expect(c.status).toBe('failed');
    expect(c.errorMessage).toMatch(/DATABASE_URL is not set/);
    expect(leftovers(jobId)).toBe('');
  });

  it('the sandboxed app has no internet access', async () => {
    const jobId = await upload({
      'package.json': JSON.stringify({ name: 'gap-net', version: '1.0.0', main: 'server.js', scripts: { start: 'node server.js' } }),
      'server.js': [
        "const http = require('http'); const https = require('https');",
        "let result = 'pending';",
        "https.get('https://example.com', () => { result = 'INTERNET_REACHABLE'; }).on('error', (e) => { result = 'blocked:' + e.code; });",
        "http.createServer((q, s) => s.end('<!doctype html><html lang=\"en\"><head><title>' + result + '</title></head><body><h1>Net probe</h1></body></html>')).listen(3000);",
      ].join('\n'),
    }, ['server'], 'gap-net');
    await waitFor(jobId);
    const checks = await checksOf(jobId);
    expect(checks.some((c) => c.checkType === 'server_start' && /started/.test(c.name))).toBe(true);
    const pageRecord = await require('../models/TestingLab').TestingPage.findOne({ job: jobId, title: { $exists: true, $ne: '' } }).lean();
    expect(pageRecord).toBeTruthy();
    expect(pageRecord.title).toMatch(/^(blocked:|pending)/); // the outbound HTTPS request failed (no route out)
    expect(pageRecord.title).not.toMatch(/INTERNET_REACHABLE/);
  });
});
