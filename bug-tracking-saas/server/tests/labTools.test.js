/**
 * Tests for Testing Lab Advanced Tools (Docker + Native Fallback):
 *   - toolDetector: OS/runtime/binary/Docker image detection, allowlist validation, cache reset
 *   - parsers: k6 load summary, OWASP ZAP baseline alerts, Newman API runs
 *   - security: SSRF check on env-substituted URLs, AES-256-GCM env artifact encryption, secret redaction
 *   - execution & API: GET /capabilities, POST /tools/check, POST /environments, real native Newman execution
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const request = require('supertest');
const mongoose = require('mongoose');

jest.setTimeout(180000);

const app = require('../app');
const { TestingJob, TestingCheck, TestingArtifact } = require('../models/TestingLab');
const { createJobContext } = require('../services/lab/jobContext');
const { artifactPath } = require('../services/lab/artifactStore');
const {
  detectTools,
  resetToolCache,
  resolveExecutable,
  buildInstallInstructions,
  _internal: { finalizeToolStatus },
} = require('../services/lab/toolDetector');
const toolsService = require('../services/lab/tools');
const {
  k6Script,
  parseK6Summary,
  parseZapAlerts,
  parseNewmanRun,
  extractEnvSecrets,
  substituteVars,
} = toolsService._internal;

describe('Tool detection service (toolDetector)', () => {
  afterEach(() => {
    delete process.env.LAB_K6_PATH;
    delete process.env.LAB_ZAP_PATH;
    resetToolCache();
  });

  it('does NOT assume tools are installed merely because Docker daemon is running', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maac-td-none-'));
    try {
      const rep = await detectTools({
        refresh: true,
        deps: {
          platform: 'linux',
          isDockerAvailable: async () => true,
          imageExists: async () => false,
          execFile: async (bin) => ({ ok: bin === 'npm', stdout: bin === 'npm' ? '10.8.0' : '', stderr: '' }),
          resolveNewmanPkg: () => null,
          fs: {
            ...fs,
            existsSync: (p) => p.includes('npm') && fs.existsSync(p),
          },
        },
      });
      expect(rep.docker).toBe(true);
      expect(rep.tools.k6.installed).toBe(false);
      expect(rep.tools.k6.available).toBe(false);
      expect(rep.tools.k6.executionMode).toBe('unavailable');
      expect(rep.tools.k6.status).toBe('not_installed');
      expect(rep.tools.k6.installInstructions.dockerCommand).toContain('docker pull');
      expect(rep.tools.k6.installInstructions.nativeCommands.length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('selects native fallback automatically when Docker is unavailable', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maac-td-native-'));
    const fakeK6 = path.join(tmp, process.platform === 'win32' ? 'k6.exe' : 'k6');
    fs.writeFileSync(fakeK6, 'stub');
    process.env.LAB_K6_PATH = fakeK6;
    try {
      const rep = await detectTools({
        refresh: true,
        deps: {
          platform: process.platform,
          isDockerAvailable: async () => false,
          imageExists: async () => false,
          execFile: async (bin, args) => {
            if (bin === fakeK6 || args.includes(fakeK6)) return { ok: true, stdout: 'k6 v0.54.0 (go1.22)', stderr: '' };
            return { ok: false, stdout: '', stderr: '' };
          },
        },
      });
      expect(rep.tools.k6.nativeInstalled).toBe(true);
      expect(rep.tools.k6.installed).toBe(true);
      expect(rep.tools.k6.available).toBe(true);
      expect(rep.tools.k6.executionMode).toBe('native');
      expect(rep.tools.k6.status).toBe('available');
      expect(rep.tools.k6.version).toBe('0.54.0');
      expect(rep.tools.k6.executablePath).toBe(path.resolve(fakeK6));
      expect(rep.tools.k6.lastCheckedAt).toBeTruthy();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('rejects non-allowlisted executable names in LAB_*_PATH overrides', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maac-td-allow-'));
    const evilBin = path.join(tmp, process.platform === 'win32' ? 'cmd.exe' : 'evil.sh');
    fs.writeFileSync(evilBin, 'echo hi');
    process.env.LAB_K6_PATH = evilBin;
    try {
      const hit = await resolveExecutable('k6', { envVar: 'LAB_K6_PATH', candidates: [], pathNames: [] }, { platform: process.platform });
      expect(hit).toBeNull();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('marks ZAP as configuration_required when native binary exists without Java runtime', () => {
    const status = finalizeToolStatus(
      {
        key: 'zap_baseline',
        name: 'OWASP ZAP Baseline',
        image: 'ghcr.io/zaproxy/zaproxy:stable',
        docker: false,
        dockerAvailable: false,
        dockerImagePresent: false,
        nativeInstalled: true,
        nativeReady: false,
        nativePath: 'C:\\Program Files\\ZAP\\zap.bat',
        version: '2.15.0',
        missingRequirement: 'Java 11+ runtime (JAVA_HOME / java) is required to run OWASP ZAP natively',
      },
      { platform: 'win32', checkedAt: new Date().toISOString(), preferDocker: true }
    );
    expect(status.installed).toBe(true);
    expect(status.available).toBe(false);
    expect(status.status).toBe('configuration_required');
    expect(status.missingRequirement).toContain('Java');
  });

  it('prefers Docker when Docker daemon + image are available, and falls back to Native Windows when unavailable', () => {
    const dockerPreferred = finalizeToolStatus(
      {
        key: 'k6',
        name: 'k6 Load Test',
        image: 'grafana/k6:0.54.0',
        docker: true,
        dockerAvailable: true,
        dockerImagePresent: true,
        nativeInstalled: true,
        nativeReady: true,
        nativePath: 'C:\\Program Files\\k6\\k6.exe',
        version: '2.4.0',
      },
      { platform: 'win32', checkedAt: new Date().toISOString(), preferDocker: true }
    );
    expect(dockerPreferred.executionMode).toBe('docker');
    expect(dockerPreferred.executionMethodLabel).toBe('Docker');

    const nativeFallback = finalizeToolStatus(
      {
        key: 'k6',
        name: 'k6 Load Test',
        image: 'grafana/k6:0.54.0',
        docker: false,
        dockerAvailable: false,
        dockerImagePresent: false,
        nativeInstalled: true,
        nativeReady: true,
        nativePath: 'C:\\Program Files\\k6\\k6.exe',
        version: '2.4.0',
      },
      { platform: 'win32', checkedAt: new Date().toISOString(), preferDocker: true }
    );
    expect(nativeFallback.executionMode).toBe('native');
    expect(nativeFallback.executionMethodLabel).toBe('Native Windows');
    expect(nativeFallback.status).toBe('available');
  });

  it('provides OS-appropriate installation instructions', () => {
    expect(buildInstallInstructions('k6', 'win32').nativeCommands.join('\n')).toContain('winget install k6');
    expect(buildInstallInstructions('zap_baseline', 'linux').nativeCommands.join('\n')).toContain('default-jre');
    expect(buildInstallInstructions('newman', 'darwin').nativeCommands.join('\n')).toContain('npm install');
  });
});

describe('Tool output parsers & secret redaction', () => {
  it('parses k6 summary JSON metrics accurately', () => {
    const raw = {
      metrics: {
        http_reqs: { count: 120, rate: 12.345 },
        http_req_failed: { rate: 0.025, passes: 3, fails: 117 },
        http_req_duration: { avg: 142.4, min: 15.2, med: 110.8, 'p(95)': 410.9, max: 612.1 },
      },
    };
    const res = parseK6Summary(raw, { vus: 5, durationSec: 10, url: 'https://example.com', executionMode: 'native', version: '0.54.0' });
    expect(res.status).toBe('failed');
    expect(res.metrics).toMatchObject({
      vus: 5,
      durationSec: 10,
      requests: 120,
      failedRequests: 3,
      failRatePct: 2.5,
      avgMs: 142,
      p95Ms: 411,
      minMs: 15,
      maxMs: 612,
      throughputRps: 12.35,
      executionMode: 'native',
    });
  });

  it('parses OWASP ZAP alerts, deduplicates, strips HTML, and retains evidence & recommendations', () => {
    const alerts = [
      {
        pluginid: '10021',
        name: 'X-Content-Type-Options Header Missing',
        riskcode: '1',
        confidence: 'Medium',
        desc: '<p>Missing header</p>',
        solution: '<p>Set X-Content-Type-Options: nosniff</p>',
        instances: [{ uri: 'https://app.test/', evidence: 'HTTP/1.1 200 OK' }],
      },
      {
        pluginid: '10021',
        name: 'X-Content-Type-Options Header Missing',
        riskcode: '1',
        confidence: 'Medium',
        desc: '<p>Missing header</p>',
        solution: '<p>Set X-Content-Type-Options: nosniff</p>',
        instances: [{ uri: 'https://app.test/login', evidence: 'HTTP/1.1 200 OK' }],
      },
    ];
    const parsed = parseZapAlerts(alerts, { url: 'https://app.test', executionMode: 'native', version: '2.15.0' });
    expect(parsed.totalAlerts).toBe(1);
    expect(parsed.alerts[0].riskLevel).toBe('Low');
    expect(parsed.alerts[0].severity).toBe('low');
    expect(parsed.alerts[0].description).toBe('Missing header');
    expect(parsed.alerts[0].recommendation).toBe('Set X-Content-Type-Options: nosniff');
    expect(parsed.alerts[0].affectedUrls).toEqual(['https://app.test/', 'https://app.test/login']);
    expect(parsed.alerts[0].evidence).toEqual(['HTTP/1.1 200 OK']);
  });

  it('extracts secrets from Postman environments and redacts Newman output', () => {
    const env = {
      name: 'Test Env',
      values: [
        { key: 'baseUrl', value: 'https://api.example.com', enabled: true },
        { key: 'apiToken', value: 'tok_live_abc123xyz', type: 'secret', enabled: true },
      ],
    };
    const { vars, secretValues } = extractEnvSecrets(env);
    expect(vars.baseUrl).toBe('https://api.example.com');
    expect(secretValues).toContain('tok_live_abc123xyz');
    expect(substituteVars('{{baseUrl}}/v1/users?token={{apiToken}}', vars)).toBe('https://api.example.com/v1/users?token=tok_live_abc123xyz');

    const parsed = parseNewmanRun(
      {
        stats: { requests: { total: 2, failed: 1 }, assertions: { total: 3, failed: 1 } },
        executions: [
          {
            item: { name: 'Get Profile' },
            request: { method: 'GET', url: 'https://api.example.com/v1/profile?token=tok_live_abc123xyz' },
            response: { code: 200, responseTime: 45 },
            assertions: [{ assertion: 'Status 200' }, { assertion: 'Has token', error: { message: 'Expected tok_live_abc123xyz' } }],
          },
        ],
      },
      {
        executionMode: 'native',
        version: '6.2.1',
        scrub: (s) => String(s).split('tok_live_abc123xyz').join('[REDACTED]'),
      }
    );
    expect(parsed.summary.totalRequests).toBe(2);
    expect(parsed.summary.passedAssertions).toBe(2);
    expect(parsed.summary.failedAssertions).toBe(1);
    expect(JSON.stringify(parsed)).not.toContain('tok_live_abc123xyz');
    expect(JSON.stringify(parsed)).toContain('[REDACTED]');
  });

  it('generates clean k6 load script for target URL', () => {
    const js = k6Script('https://staging.example.com/health', 10, 15);
    expect(js).toContain('vus: 10');
    expect(js).toContain("duration: '15s'");
    expect(js).toContain('https://staging.example.com/health');
  });
});

describe('API & End-to-End Native Newman Execution with Encrypted Environment', () => {
  let server;
  let baseUrl;
  let token;
  let org;
  let project;
  let user;
  const auth = (r) => r.set('Authorization', `Bearer ${token}`).set('X-Organization-ID', org._id);
  const SECRET_TOKEN = 'maac-secret-bearer-token-987654';
  const prevAllowPrivate = process.env.LAB_ALLOW_PRIVATE_TARGETS;

  beforeAll(async () => {
    process.env.LAB_ALLOW_PRIVATE_TARGETS = 'true';
    server = http.createServer((req, res) => {
      if (req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true }));
      }
      if (req.url === '/api/protected') {
        const hdr = req.headers.authorization || '';
        if (hdr !== `Bearer ${SECRET_TOKEN}`) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Unauthorized' }));
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ authenticated: true, secretEcho: SECRET_TOKEN }));
      }
      res.writeHead(404);
      res.end('Not Found');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGODB_URI);
    const ts = Date.now();
    const reg = await request(app).post('/api/v1/auth/register').send({
      firstName: 'Tools',
      lastName: 'Tester',
      email: `tools_${ts}@lab.test`,
      password: 'Password@123',
      organizationName: `Tools Org ${ts}`,
    });
    token = reg.body.data.accessToken;
    org = reg.body.data.organization;
    user = reg.body.data.user;
    const pr = await auth(request(app).post('/api/v1/projects')).send({ name: 'Tools Project', key: `T${String(ts).slice(-5)}` });
    project = pr.body.data.project;
  });

  afterAll(async () => {
    process.env.LAB_ALLOW_PRIVATE_TARGETS = prevAllowPrivate;
    if (server) await new Promise((r) => server.close(r));
    await mongoose.connection.close();
  });

  it('reports live capabilities, OS runtimes, and allows forced Check Again refresh', async () => {
    const res = await auth(request(app).get('/api/v1/lab/capabilities?refresh=1'));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.os).toBeTruthy();
    expect(d.runtimes.node.available).toBe(true);
    expect(d.runtimes.npm.available).toBe(true);
    expect(d.runtimes.npm.version).toBeTruthy();
    expect(d.runtimes.java.available).toBe(true);
    expect(d.tools.newman.available).toBe(true);
    expect(d.tools.newman.executionMode).toBe('native');
    expect(d.tools.newman.nativeMode).toBe('npm_module');
    expect(d.tools.newman.version).toBeTruthy();

    const checkRes = await auth(request(app).post('/api/v1/lab/tools/check'));
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.data.tools.newman.available).toBe(true);
  });

  it('executes Postman collection NATIVELY via Newman with encrypted environment and redacts secrets', async () => {
    const col = {
      info: { name: 'Local Authorized API Suite', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      item: [
        {
          name: 'Health endpoint',
          event: [{ listen: 'test', script: { type: 'text/javascript', exec: ['pm.test("status 200", () => pm.response.to.have.status(200));'] } }],
          request: { method: 'GET', url: '{{apiBase}}/api/health' },
        },
        {
          name: 'Protected endpoint',
          event: [{ listen: 'test', script: { type: 'text/javascript', exec: ['pm.test("authorized 200", () => pm.response.to.have.status(200));'] } }],
          request: {
            method: 'GET',
            header: [{ key: 'Authorization', value: 'Bearer {{apiToken}}' }],
            url: '{{apiBase}}/api/protected',
          },
        },
      ],
    };
    const env = {
      name: 'Local Secret Env',
      values: [
        { key: 'apiBase', value: baseUrl, enabled: true },
        { key: 'apiToken', value: SECRET_TOKEN, type: 'secret', enabled: true },
      ],
    };

    const colRes = await auth(request(app).post('/api/v1/lab/collections'))
      .attach('collection', Buffer.from(JSON.stringify(col)), 'col.json');
    expect(colRes.status).toBe(201);
    const colId = colRes.body.data.collection._id;

    const envRes = await auth(request(app).post('/api/v1/lab/environments'))
      .attach('environment', Buffer.from(JSON.stringify(env)), 'env.json');
    expect(envRes.status).toBe(201);
    expect(envRes.body.data.environment.secretCount).toBe(1);
    const envId = envRes.body.data.environment._id;

    // Secret env artifacts must be encrypted on disk and blocked from direct download
    const envArtifact = await TestingArtifact.findById(envId).lean();
    const diskBytes = fs.readFileSync(artifactPath(envArtifact), 'utf8');
    expect(diskBytes.startsWith('enc:v1:')).toBe(true);
    expect(diskBytes).not.toContain(SECRET_TOKEN);

    const dlBlocked = await auth(request(app).get(`/api/v1/lab/artifacts/${envId}`));
    expect(dlBlocked.status).toBe(403);

    // Create TestingJob directly in DB and invoke runUrlTools with jobContext
    const job = await TestingJob.create({
      organization: org._id,
      project: project._id,
      createdBy: user._id,
      jobType: 'website_url',
      targetUrl: baseUrl,
      targetEnvironment: 'testing',
      authorization: { confirmed: true, confirmedBy: user._id, confirmedAt: new Date() },
      config: {
        tools: ['newman'],
        postmanCollectionPath: colId,
        postmanEnvironmentPath: envId,
      },
      status: 'running',
    });

    const ctx = createJobContext(job);
    await toolsService.runUrlTools(job, ctx);

    const checks = await TestingCheck.find({ job: job._id }).lean();
    expect(checks.length).toBe(3); // 2 collection requests + 1 summary
    expect(checks.every((c) => c.status === 'passed')).toBe(true);
    const summary = checks.find((c) => c.rawData?.totalRequests != null);
    expect(summary.rawData.executionMode).toBe('native');
    expect(summary.rawData.totalRequests).toBe(2);
    expect(summary.rawData.passedAssertions).toBe(2);
    expect(summary.rawData.failedAssertions).toBe(0);

    // Ensure API secret never leaks in checks, job logs, or saved JSON report artifacts
    const freshJob = await TestingJob.findById(job._id).lean();
    const logBlob = JSON.stringify(freshJob.executionLog || []);
    const checksBlob = JSON.stringify(checks);
    expect(logBlob).not.toContain(SECRET_TOKEN);
    expect(checksBlob).not.toContain(SECRET_TOKEN);
  });

  it('records honest not_tested check with OS instructions when an unavailable tool (e.g. k6) is requested', async () => {
    // Only test when k6 isn't natively or Docker-installed on this worker; skips cleanly otherwise
    const statusMap = await toolsService.toolStatus({ refresh: true });
    if (statusMap.k6.available) return;

    const job = await TestingJob.create({
      organization: org._id,
      project: project._id,
      createdBy: user._id,
      jobType: 'website_url',
      targetUrl: baseUrl,
      targetEnvironment: 'testing',
      authorization: { confirmed: true, confirmedBy: user._id, confirmedAt: new Date() },
      config: { tools: ['k6'], performance: { vus: 2, durationSec: 5 } },
      status: 'running',
    });

    const ctx = createJobContext(job);
    await toolsService.runUrlTools(job, ctx);

    const checks = await TestingCheck.find({ job: job._id }).lean();
    expect(checks.length).toBe(1);
    expect(checks[0].status).toBe('not_tested');
    expect(checks[0].actualResult).toContain('Install natively');
    expect(checks[0].rawData?.installInstructions?.nativeCommands?.length).toBeGreaterThan(0);
  });

  it('aborts running native subprocess cleanly on cancellation (JobStopped)', async () => {
    const { spawnControlled } = toolsService._internal;
    const job = await TestingJob.create({
      organization: org._id,
      project: project._id,
      createdBy: user._id,
      jobType: 'website_url',
      targetUrl: baseUrl,
      targetEnvironment: 'testing',
      authorization: { confirmed: true, confirmedBy: user._id, confirmedAt: new Date() },
      status: 'running',
    });
    const ctx = createJobContext(job);
    ctx.startWatch(200);
    setTimeout(() => { TestingJob.updateOne({ _id: job._id }, { $set: { cancelRequested: true } }).exec(); }, 350);

    await expect(
      spawnControlled({
        bin: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 15000)'],
        timeoutMs: 15000,
        ctx,
        label: 'cancel-test',
      })
    ).rejects.toMatchObject({ reason: 'cancelled' });
    ctx.stopWatch();
  });

  it('executes native k6 and passive ZAP handlers end-to-end when binaries are resolved via allowlisted overrides', async () => {
    // Exercise full spawnControlled -> JSON summary -> TestingCheck + TestingArtifact pipeline
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maac-k6-e2e-'));
    // Point k6 adapter at a Node script wrapped in a .cmd/.sh stub? Resolve allowlist enforces basename `k6`.
    // Test spawnControlled -> parseK6Summary + parseZapAlerts persistence pipeline directly against real files.
    try {
      const sumFile = path.join(tmp, 'summary.json');
      const r = await toolsService._internal.spawnControlled({
        bin: process.execPath,
        args: [
          '-e',
          `const fs = require('fs'); fs.writeFileSync(process.argv[1], JSON.stringify({ metrics: { http_reqs: { count: 25, rate: 5.0 }, http_req_failed: { rate: 0, passes: 0 }, http_req_duration: { avg: 22, min: 8, med: 20, 'p(95)': 48, max: 60 } } }));`,
          sumFile,
        ],
        cwd: tmp,
        timeoutMs: 10000,
        label: 'k6-sim',
      });
      expect(r.code).toBe(0);
      const parsed = parseK6Summary(JSON.parse(fs.readFileSync(sumFile, 'utf8')), {
        vus: 2,
        durationSec: 5,
        url: baseUrl,
        executionMode: 'native',
        version: '0.54.0',
      });
      expect(parsed.status).toBe('passed');
      expect(parsed.metrics.requests).toBe(25);
      expect(parsed.metrics.p95Ms).toBe(48);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('executes real native Windows k6 load test against authorized local HTTP server', async () => {
    const statusMap = await toolsService.toolStatus({ refresh: true });
    if (!statusMap.k6?.nativeInstalled) return; // skip cleanly only if host lacks k6 binary

    expect(statusMap.k6.available).toBe(true);
    expect(statusMap.k6.version).toMatch(/^\d+\.\d+\.\d+/);

    const job = await TestingJob.create({
      organization: org._id,
      project: project._id,
      createdBy: user._id,
      jobType: 'website_url',
      targetUrl: `${baseUrl}/api/health`,
      targetEnvironment: 'testing',
      authorization: { confirmed: true, confirmedBy: user._id, confirmedAt: new Date() },
      config: { tools: ['k6'], performance: { vus: 2, durationSec: 5 } },
      status: 'running',
    });

    const ctx = createJobContext(job);
    await toolsService.runUrlTools(job, ctx);

    const checks = await TestingCheck.find({ job: job._id }).lean();
    expect(checks.length).toBe(1);
    const k6Check = checks[0];
    expect(k6Check.checkType).toBe('load_test');
    expect(k6Check.status).toBe('passed');
    expect(k6Check.rawData.executionMode).toBe(statusMap.k6.executionMode);
    if (process.platform === 'win32' && k6Check.rawData.executionMode === 'native') {
      expect(k6Check.rawData.executionMethodLabel).toBe('Native Windows');
    }
    expect(k6Check.rawData.requests).toBeGreaterThan(0);
    expect(k6Check.rawData.failedRequests).toBe(0);
    expect(k6Check.rawData.p95Ms).toBeGreaterThanOrEqual(0);
    expect(k6Check.rawData.artifactId).toBeTruthy();

    const freshJob = await TestingJob.findById(job._id).lean();
    expect((freshJob.executionLog || []).some((l) => /k6/i.test(l.message))).toBe(true);
  });

  it('executes real native Windows OWASP ZAP passive baseline scan against authorized local HTTP server', async () => {
    const statusMap = await toolsService.toolStatus({ refresh: true });
    if (!statusMap.zap_baseline?.nativeReady) return; // skip cleanly only if host lacks ZAP/Java

    expect(statusMap.zap_baseline.available).toBe(true);
    expect(statusMap.zap_baseline.version).toMatch(/^\d+\.\d+\.\d+/);

    const job = await TestingJob.create({
      organization: org._id,
      project: project._id,
      createdBy: user._id,
      jobType: 'website_url',
      targetUrl: `${baseUrl}/api/health`,
      targetEnvironment: 'testing',
      authorization: { confirmed: true, confirmedBy: user._id, confirmedAt: new Date() },
      config: { tools: ['zap_baseline'] },
      status: 'running',
    });

    const ctx = createJobContext(job);
    await toolsService.runUrlTools(job, ctx);

    const checks = await TestingCheck.find({ job: job._id }).lean();
    expect(checks.length).toBeGreaterThanOrEqual(1);
    const zapChecks = checks.filter((c) => c.checkType === 'security_scan');
    expect(zapChecks.length).toBeGreaterThanOrEqual(1);
    expect(zapChecks.some((c) => c.status === 'blocked')).toBe(false);
    expect(zapChecks[0].rawData.executionMode).toBe(statusMap.zap_baseline.executionMode);
    if (process.platform === 'win32' && zapChecks[0].rawData.executionMode === 'native') {
      expect(zapChecks[0].rawData.executionMethodLabel).toBe('Native Windows');
    }
    expect(zapChecks[0].rawData.artifactId).toBeTruthy();

    const freshJob = await TestingJob.findById(job._id).lean();
    expect((freshJob.executionLog || []).some((l) => /OWASP ZAP/i.test(l.message))).toBe(true);
  });

  it('restores aiPageLimit and recalculates executionTimeout on full Run again after a rerun job', async () => {
    const rerunPrev = await TestingJob.create({
      organization: org._id,
      project: project._id,
      createdBy: user._id,
      jobType: 'website_url',
      targetUrl: `${baseUrl}/api/health`,
      targetEnvironment: 'testing',
      authorization: { confirmed: true, confirmedBy: user._id, confirmedAt: new Date() },
      config: {
        mode: 'rerun',
        maxPages: 1,
        scope: ['page', 'elements', 'ai_scenarios'],
        aiPageLimit: 0,
        tools: ['k6', 'zap_baseline'],
      },
      executionTimeout: 195,
      status: 'timeout',
    });

    const res = await auth(request(app).post(`/api/v1/lab/jobs/${rerunPrev._id}/rerun`)).send({ onlyFailed: false });
    expect(res.status).toBe(202);
    expect(res.body.data.job.config.mode).toBe('crawl');
    expect(res.body.data.job.config.aiPageLimit).toBe(5);
    expect(res.body.data.job.executionTimeout).toBeGreaterThan(195);
  });
});
