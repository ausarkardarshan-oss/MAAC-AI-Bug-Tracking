/**
 * Unified External Testing Tool Execution Engine (Docker + Native Fallback).
 *
 * Supported tools:
 *   - k6            Load testing (Docker `grafana/k6` OR native `k6` CLI)
 *   - zap_baseline  OWASP ZAP passive baseline scan (Docker `zap-baseline.py` OR native ZAP daemon spider + pscan; NO active attacks)
 *   - newman        Postman API collection runner (Docker `postman/newman` OR native npm `newman` / CLI)
 *
 * Security & Reliability guarantees:
 *   - Untrusted ZIP project execution remains isolated strictly inside Docker (`sandboxService.js`); native fallback is ONLY for configured URL/API tool runs.
 *   - Execution mode automatically prefers Docker when running with the image present, and transparently falls back to Native when Docker/image is unavailable.
 *   - Never passes untrusted input through unrestricted shells (`spawn` with `shell: false` and allowlisted binaries).
 *   - Enforces timeout, `ctx.onAbort` cancellation (killing spawned subprocesses cleanly), SSRF validation on Newman collection URLs (including substituted `{{var}}` hosts), and secret redaction across logs, checks, and artifacts.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { TestingCheck, TestingArtifact } = require('../../models/TestingLab');
const { runContainer } = require('./sandboxService');
const { checkHost } = require('../ssrfGuard');
const { readArtifact, saveArtifact } = require('./artifactStore');
const { decrypt } = require('./credentialVault');
const { JobStopped } = require('./jobQueue');
const { detectTools, IMAGES } = require('./toolDetector');

const OUTPUT_CAP = 512 * 1024;
const ZAP_RISK = { 3: 'high', 2: 'medium', 1: 'low', 0: 'info' };
const ZAP_RISK_LABEL = { 3: 'High', 2: 'Medium', 1: 'Low', 0: 'Informational' };

const tmpDir = () => {
  const d = path.join(os.tmpdir(), 'maac-lab-tools', crypto.randomBytes(8).toString('hex'));
  fs.mkdirSync(d, { recursive: true });
  if (process.platform !== 'win32') fs.chmodSync(d, 0o777);
  return d;
};

const safeRm = (dir) => {
  if (!dir) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  } catch {
    // Retry slightly later on Windows if JVM/HSQLDB released its handle right after teardown
    setTimeout(() => {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
    }, 1500).unref();
  }
};

const getFreePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

const killProcessTree = (child) => {
  if (!child || !child.pid || child.killed) return;
  try {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
      child.kill('SIGTERM');
      setTimeout(() => { try { if (!child.killed) child.kill('SIGKILL'); } catch { /* ignore */ } }, 1500).unref();
    }
  } catch { /* ignore */ }
};

/**
 * Controlled native subprocess execution with timeout, live scrubbed log streaming,
 * and cancellation handling via `ctx.onAbort` + `ctx.checkpoint()`.
 */
const spawnControlled = ({ bin, args = [], cwd, env, timeoutMs = 120000, stdinData, ctx, label = 'tool' }) =>
  new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let stopErr = null;
    let out = '';

    // Windows batch scripts (.bat / .cmd) cannot be executed directly via CreateProcess without ComSpec.
    // All arguments are fixed allowlisted server tokens or validated temp paths (never raw user strings).
    let command = bin;
    let finalArgs = args;
    if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(bin)) {
      command = process.env.ComSpec || 'cmd.exe';
      finalArgs = ['/d', '/c', bin, ...args];
    }

    const started = Date.now();
    const child = spawn(command, finalArgs, {
      cwd,
      env: env || process.env,
      shell: false,
      windowsHide: true,
    });

    const append = (chunk) => {
      const txt = chunk.toString('utf8');
      if (out.length < OUTPUT_CAP) out += txt;
      for (const line of txt.split(/\r?\n/)) {
        const clean = line.trim();
        if (clean) ctx?.log?.('info', `[${label}] ${clean}`).catch(() => {});
      }
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    if (stdinData !== undefined && child.stdin) {
      child.stdin.write(typeof stdinData === 'string' ? stdinData : JSON.stringify(stdinData));
      child.stdin.end();
    }

    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(poll);
      unsubAbort?.();
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, Math.max(timeoutMs, 5000));

    const unsubAbort = ctx?.onAbort?.(() => {
      stopErr = new JobStopped(ctx.stopReason || 'cancelled');
      killProcessTree(child);
    });

    const poll = setInterval(async () => {
      try {
        await ctx?.checkpoint?.();
      } catch (e) {
        stopErr = e;
        killProcessTree(child);
      }
    }, 1500);
    if (poll.unref) poll.unref();

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      const scrubbed = ctx?.scrub ? ctx.scrub(out) : out;
      if (stopErr) return reject(stopErr);
      resolve({ code, output: scrubbed, timedOut, durationMs: Date.now() - started });
    });
  });

const httpGetJson = (url, timeoutMs = 10000) =>
  new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body || '{}'), raw: body });
        } catch (e) {
          resolve({ status: res.statusCode, data: null, raw: body, parseError: e.message });
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('HTTP request timeout')); });
  });

// ─── k6 Load Test Adapter ────────────────────────────────────────────────────
const k6Script = (url, vus, duration) => `import http from 'k6/http';
import { check, sleep } from 'k6';
export const options = { vus: ${vus}, duration: '${duration}s', thresholds: {} };
export default function () {
  const r = http.get(${JSON.stringify(url)}, { headers: { 'User-Agent': 'MAAC-AI-TestingLab-k6 (+authorized load test)' } });
  check(r, { 'status < 400': (x) => x.status < 400 });
  sleep(1);
}
`;

const parseK6Summary = (summaryJson, { vus, durationSec, url, executionMode, version } = {}) => {
  const m = summaryJson?.metrics || {};
  const durMetric = m.http_req_duration || {};
  const reqMetric = m.http_reqs || {};
  const failMetric = m.http_req_failed || {};

  const requests = Number(reqMetric.count ?? reqMetric.values?.count ?? 0);
  const throughputRps = Math.round(Number(reqMetric.rate ?? reqMetric.values?.rate ?? 0) * 100) / 100;
  const failRate = Number(failMetric.value ?? failMetric.rate ?? failMetric.values?.rate ?? 0);
  const failedRequests = Number.isFinite(failMetric.passes)
    ? Number(failMetric.passes)
    : Number.isFinite(failMetric.values?.passes)
      ? Number(failMetric.values.passes)
      : Math.round(failRate * requests);

  const avgMs = Math.round(Number(durMetric.avg ?? durMetric.values?.avg ?? 0));
  const minMs = Math.round(Number(durMetric.min ?? durMetric.values?.min ?? 0));
  const medMs = Math.round(Number(durMetric.med ?? durMetric.values?.med ?? 0));
  const p95Ms = Math.round(Number(durMetric['p(95)'] ?? durMetric.values?.['p(95)'] ?? 0));
  const maxMs = Math.round(Number(durMetric.max ?? durMetric.values?.max ?? 0));
  const failRatePct = Number((failRate * 100).toFixed(2));
  const status = failRate > 0.01 ? 'failed' : p95Ms > 2000 ? 'warning' : 'passed';

  return {
    status,
    severity: status === 'failed' ? 'high' : status === 'warning' ? 'medium' : 'info',
    metrics: {
      vus,
      durationSec,
      requests,
      failedRequests,
      failRate,
      failRatePct,
      avgMs,
      minMs,
      medMs,
      p95Ms,
      maxMs,
      throughputRps,
      executionMode,
      version: version || null,
      url,
    },
  };
};

const runK6 = async (job, ctx, add, statusInfo) => {
  const vus = Math.min(Math.max(job.config?.performance?.vus || 5, 1), 50);
  const dur = Math.min(Math.max(job.config?.performance?.durationSec || 20, 5), 120);
  const dir = tmpDir();
  const sumPath = path.join(dir, 'summary.json');
  const scriptPath = path.join(dir, 'script.js');

  try {
    fs.writeFileSync(scriptPath, k6Script(job.targetUrl, vus, dur), 'utf8');
    const timeoutMs = Math.min((dur + 60) * 1000, Math.max(ctx.remainingMs() - 5000, 15000));
    const mode = statusInfo.executionMode;
    await ctx.log('info', `k6 load test starting (${mode}, ${vus} VUs, ${dur}s)`);

    let res;
    if (mode === 'docker') {
      res = await runContainer({
        ctx,
        name: `maac-lab-${ctx.jobId}-k6`,
        workspace: null,
        workdir: '/scripts',
        image: statusInfo.image,
        network: 'bridge',
        overrideEntrypoint: true,
        mounts: [`${dir}:/scripts`],
        timeoutMs,
        command: 'k6 run --quiet --summary-export=/scripts/summary.json /scripts/script.js',
      });
    } else {
      res = await spawnControlled({
        bin: statusInfo.nativePath,
        args: ['run', '--quiet', '--summary-export', sumPath, scriptPath],
        cwd: dir,
        timeoutMs,
        ctx,
        label: 'k6',
      });
    }

    if (!fs.existsSync(sumPath)) {
      return add({
        checkType: 'load_test',
        name: 'k6 load test',
        status: 'blocked',
        severity: 'info',
        category: 'Performance',
        url: job.targetUrl,
        errorMessage: (res.timedOut ? 'k6 timed out before generating summary' : res.output).slice(-2000) || 'k6 did not produce summary.json',
        rawData: { executionMode: mode, exitCode: res.code, timedOut: res.timedOut },
      });
    }

    const summaryJson = JSON.parse(fs.readFileSync(sumPath, 'utf8'));
    const parsed = parseK6Summary(summaryJson, {
      vus,
      durationSec: dur,
      url: job.targetUrl,
      executionMode: mode,
      version: statusInfo.version,
    });
    const m = parsed.metrics;
    const artifact = await saveArtifact({
      orgId: ctx.orgId,
      jobId: ctx.jobId,
      projectId: ctx.projectId,
      type: 'report',
      ext: 'json',
      buffer: Buffer.from(JSON.stringify(parsed, null, 2)),
      description: `k6 load test report (${mode})`,
    });

    const modeLabel = statusInfo.executionMethodLabel || mode;
    await ctx.log('info', `k6 completed (${modeLabel}): ${m.requests} reqs, ${m.failedRequests} failed (${m.failRatePct}%), avg ${m.avgMs} ms, p95 ${m.p95Ms} ms, ${m.throughputRps} req/s`);
    return add({
      checkType: 'load_test',
      name: `k6 (${modeLabel}): ${vus} VUs × ${dur}s — p95 ${m.p95Ms} ms, ${m.failRatePct}% failed`,
      status: parsed.status,
      severity: parsed.severity,
      category: 'Performance',
      url: job.targetUrl,
      durationMs: res.durationMs,
      expectedResult: '< 1% failed requests and p95 response time < 2000 ms',
      actualResult: `${m.requests} requests (${m.failedRequests} failed, ${m.throughputRps} req/s), avg ${m.avgMs} ms, p95 ${m.p95Ms} ms`,
      rawData: {
        ...m,
        executionMethodLabel: modeLabel,
        // Keep legacy keys as aliases so older tests/consumers stay compatible
        p95: m.p95Ms,
        avg: m.avgMs,
        reqs: m.requests,
        rps: m.throughputRps,
        artifactId: String(artifact._id),
      },
    });
  } finally {
    safeRm(dir);
  }
};

// ─── OWASP ZAP Baseline (Passive Only) Adapter ───────────────────────────────
const stripHtml = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const parseZapAlerts = (rawAlerts = [], { url, executionMode, version, scanStatus = 'completed' } = {}) => {
  const alerts = rawAlerts.map((a) => {
    const riskCode = Number(a.riskcode ?? a.riskCode ?? (
      /^high/i.test(a.risk || a.riskdesc || '') ? 3
        : /^med/i.test(a.risk || a.riskdesc || '') ? 2
          : /^low/i.test(a.risk || a.riskdesc || '') ? 1 : 0
    ));
    const instances = Array.isArray(a.instances) ? a.instances : (a.uri || a.url ? [{ uri: a.uri || a.url, evidence: a.evidence }] : []);
    const affectedUrls = [...new Set(instances.map((i) => i.uri || i.url).filter(Boolean))].slice(0, 25);
    const evidenceList = [...new Set([
      ...(a.evidence ? [String(a.evidence)] : []),
      ...instances.map((i) => i.evidence).filter(Boolean),
    ])].slice(0, 10);

    return {
      pluginId: a.pluginid || a.pluginId || a.alertRef || null,
      cweid: a.cweid || null,
      name: a.name || a.alert || 'Security alert',
      riskCode,
      riskLevel: ZAP_RISK_LABEL[riskCode] || 'Informational',
      severity: ZAP_RISK[riskCode] || 'info',
      confidence: a.confidence || 'Medium',
      description: stripHtml(a.desc || a.description).slice(0, 2000),
      recommendation: stripHtml(a.solution).slice(0, 2000),
      affectedUrls: affectedUrls.length ? affectedUrls : (url ? [url] : []),
      evidence: evidenceList.map((e) => String(e).slice(0, 500)),
      instanceCount: Number(a.count || instances.length || 1),
      riskdesc: a.riskdesc || `${ZAP_RISK_LABEL[riskCode] || 'Info'} (${a.confidence || 'Medium'})`,
    };
  });

  // Deduplicate identical alerts returned in flat JSON alerts view by pluginId + name
  const grouped = new Map();
  for (const al of alerts) {
    const k = `${al.pluginId || ''}:${al.name}:${al.riskCode}`;
    if (!grouped.has(k)) {
      grouped.set(k, al);
    } else {
      const cur = grouped.get(k);
      cur.affectedUrls = [...new Set([...cur.affectedUrls, ...al.affectedUrls])].slice(0, 25);
      cur.evidence = [...new Set([...cur.evidence, ...al.evidence])].slice(0, 10);
      cur.instanceCount += al.instanceCount;
    }
  }
  const uniqueAlerts = [...grouped.values()];
  const summary = { high: 0, medium: 0, low: 0, info: 0 };
  for (const a of uniqueAlerts) summary[a.severity] = (summary[a.severity] || 0) + 1;

  return {
    scanStatus,
    executionMode,
    version: version || null,
    targetUrl: url,
    totalAlerts: uniqueAlerts.length,
    riskBreakdown: summary,
    alerts: uniqueAlerts,
  };
};

const runZapNativeDaemon = async ({ job, ctx, statusInfo, dir, timeoutMs }) => {
  const port = await getFreePort();
  const apiKey = crypto.randomBytes(16).toString('hex');
  ctx.secrets?.push?.(apiKey);
  const zapHome = path.join(dir, 'zap-home');
  fs.mkdirSync(zapHome, { recursive: true });

  const args = [
    '-daemon',
    '-silent',
    '-host', '127.0.0.1',
    '-port', String(port),
    '-dir', zapHome,
    '-config', `api.key=${apiKey}`,
    '-config', 'spider.maxDuration=3',
  ];

  const zapDir = path.dirname(statusInfo.nativePath);
  let zapJar = null;
  try {
    const files = fs.readdirSync(zapDir);
    const jarName = files.find((f) => /^zap-\d+\.\d+\.\d+\.jar$/i.test(f));
    if (jarName) zapJar = path.join(zapDir, jarName);
  } catch { /* ignore */ }

  let command = statusInfo.nativePath;
  let finalArgs = args;
  // Launch Java directly against the ZAP jar when available (avoids intermediate cmd.exe on Windows so PID/kill stays exact)
  if (zapJar && statusInfo.requirements?.java?.path && fs.existsSync(statusInfo.requirements.java.path)) {
    command = statusInfo.requirements.java.path;
    finalArgs = ['-Xmx512m', '-jar', zapJar, ...args];
  } else if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(command)) {
    command = process.env.ComSpec || 'cmd.exe';
    finalArgs = ['/d', '/c', statusInfo.nativePath, ...args];
  }

  const startedAt = Date.now();
  const child = spawn(command, finalArgs, {
    cwd: zapDir,
    env: {
      ...process.env,
      ...(statusInfo.requirements?.java?.path && !process.env.JAVA_HOME
        ? { JAVA_HOME: path.dirname(path.dirname(statusInfo.requirements.java.path)) }
        : {}),
    },
    shell: false,
    windowsHide: true,
  });

  let daemonOut = '';
  const collectOut = (d) => {
    const t = d.toString('utf8');
    if (daemonOut.length < OUTPUT_CAP) daemonOut += t;
  };
  child.stdout?.on('data', collectOut);
  child.stderr?.on('data', collectOut);

  let aborted = null;
  const unsub = ctx.onAbort?.(() => {
    aborted = new JobStopped(ctx.stopReason || 'cancelled');
    killProcessTree(child);
  });

  const apiBase = `http://127.0.0.1:${port}`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let daemonExited = false;
  child.on('close', () => { daemonExited = true; });

  try {
    // 1. Wait until ZAP API responds
    const readyDeadline = Date.now() + Math.min(90000, Math.floor(timeoutMs * 0.6));
    let ready = false;
    let version = statusInfo.version;
    while (Date.now() < readyDeadline) {
      await ctx.checkpoint();
      if (aborted) throw aborted;
      if (daemonExited) break;
      try {
        const vr = await httpGetJson(`${apiBase}/JSON/core/view/version/?apikey=${apiKey}`, 2500);
        if (vr.status === 200 && vr.data?.version) {
          version = vr.data.version;
          ready = true;
          break;
        }
      } catch { /* booting */ }
      await sleep(1000);
    }
    if (!ready) {
      return {
        ok: false,
        version,
        output: ctx.scrub(daemonOut),
        errorMessage: 'OWASP ZAP daemon failed to start within 60s',
      };
    }

    await ctx.log('info', `OWASP ZAP daemon ${version || ''} ready on 127.0.0.1:${port}; starting passive spider`.trim());

    // 2. Passive spider only (NO active scanner invoked)
    const encUrl = encodeURIComponent(job.targetUrl);
    const sp = await httpGetJson(`${apiBase}/JSON/spider/action/scan/?apikey=${apiKey}&url=${encUrl}&maxChildren=50&recurse=true`, 10000);
    const scanId = sp.data?.scan;
    const scanDeadline = Date.now() + Math.min(timeoutMs - (Date.now() - startedAt), 4 * 60 * 1000);

    if (scanId !== undefined) {
      while (Date.now() < scanDeadline) {
        await ctx.checkpoint();
        const st = await httpGetJson(`${apiBase}/JSON/spider/view/status/?apikey=${apiKey}&scanId=${encodeURIComponent(scanId)}`, 5000);
        if (Number(st.data?.status) >= 100) break;
        await sleep(1500);
      }
    }

    // 3. Drain passive scan queue
    while (Date.now() < scanDeadline) {
      await ctx.checkpoint();
      const ps = await httpGetJson(`${apiBase}/JSON/pscan/view/recordsToScan/?apikey=${apiKey}`, 5000);
      if (Number(ps.data?.recordsToScan || 0) <= 0) break;
      await sleep(1000);
    }

    // 4. Collect alerts for authorized origin
    const origin = encodeURIComponent(new URL(job.targetUrl).origin);
    const al = await httpGetJson(`${apiBase}/JSON/core/view/alerts/?apikey=${apiKey}&baseurl=${origin}&start=0&count=200`, 15000);
    const alerts = Array.isArray(al.data?.alerts) ? al.data.alerts : [];

    // Graceful shutdown before teardown
    await httpGetJson(`${apiBase}/JSON/core/action/shutdown/?apikey=${apiKey}`, 3000).catch(() => {});
    return { ok: true, version, alerts, output: ctx.scrub(daemonOut), durationMs: Date.now() - startedAt };
  } finally {
    unsub?.();
    if (!daemonExited) {
      await new Promise((resolve) => {
        const t = setTimeout(() => { killProcessTree(child); resolve(); }, 2500);
        child.once('close', () => { clearTimeout(t); resolve(); });
      });
    }
  }
};

const runZap = async (job, ctx, add, statusInfo) => {
  if (!job.authorization?.confirmed) {
    return add({
      checkType: 'security_scan',
      name: 'OWASP ZAP baseline scan',
      status: 'blocked',
      severity: 'medium',
      category: 'Security',
      url: job.targetUrl,
      errorMessage: 'Security scanning requires explicit target authorization.',
    });
  }
  const targetHost = new URL(job.targetUrl).hostname;
  const hc = await checkHost(targetHost);
  if (!hc.ok) {
    return add({
      checkType: 'security_scan',
      name: 'OWASP ZAP baseline scan',
      status: 'blocked',
      severity: 'medium',
      category: 'Security',
      url: job.targetUrl,
      errorMessage: `Target refused by SSRF guard: ${hc.reason}`,
    });
  }

  const dir = tmpDir();
  const mode = statusInfo.executionMode;
  const timeoutMs = Math.min(10 * 60 * 1000, Math.max(ctx.remainingMs() - 5000, 30000));
  await ctx.log('info', `OWASP ZAP baseline passive scan starting (${mode}) on ${job.targetUrl}`);

  try {
    let rawAlerts = null;
    let version = statusInfo.version;
    let durationMs = 0;

    if (mode === 'docker') {
      const r = await runContainer({
        ctx,
        name: `maac-lab-${ctx.jobId}-zap`,
        workspace: null,
        workdir: '/zap/wrk',
        image: statusInfo.image,
        network: 'bridge',
        readOnlyRoot: false,
        user: 'zap',
        mounts: [`${dir}:/zap/wrk:rw`],
        timeoutMs,
        command: `zap-baseline.py -t ${JSON.stringify(job.targetUrl)} -J report.json -I -m 3`,
      });
      durationMs = r.durationMs;
      const rp = path.join(dir, 'report.json');
      if (!fs.existsSync(rp)) {
        return add({
          checkType: 'security_scan',
          name: 'OWASP ZAP baseline scan',
          status: 'blocked',
          severity: 'info',
          category: 'Security',
          url: job.targetUrl,
          errorMessage: r.output.slice(-2000) || 'ZAP did not produce report.json',
          rawData: { executionMode: mode },
        });
      }
      const rep = JSON.parse(fs.readFileSync(rp, 'utf8'));
      rawAlerts = (rep.site || []).flatMap((s) => s.alerts || []);
    } else {
      const nativeRes = await runZapNativeDaemon({ job, ctx, statusInfo, dir, timeoutMs });
      durationMs = nativeRes.durationMs || 0;
      version = nativeRes.version || version;
      if (!nativeRes.ok) {
        return add({
          checkType: 'security_scan',
          name: 'OWASP ZAP baseline scan',
          status: 'blocked',
          severity: 'info',
          category: 'Security',
          url: job.targetUrl,
          errorMessage: (nativeRes.errorMessage || nativeRes.output || 'ZAP native scan failed').slice(-2000),
          rawData: { executionMode: mode },
        });
      }
      rawAlerts = nativeRes.alerts;
    }

    const parsed = parseZapAlerts(rawAlerts, {
      url: job.targetUrl,
      executionMode: mode,
      version,
      scanStatus: 'completed',
    });

    const artifact = await saveArtifact({
      orgId: ctx.orgId,
      jobId: ctx.jobId,
      projectId: ctx.projectId,
      type: 'report',
      ext: 'json',
      buffer: Buffer.from(JSON.stringify(parsed, null, 2)),
      description: `OWASP ZAP passive baseline report (${mode})`,
    });

    const modeLabel = statusInfo.executionMethodLabel || mode;
    for (const a of parsed.alerts.slice(0, 40)) {
      await add({
        checkType: 'security_scan',
        name: `ZAP: ${a.name}`,
        status: a.severity === 'info' ? 'passed' : 'warning',
        severity: a.severity,
        category: 'Security',
        url: a.affectedUrls[0] || job.targetUrl,
        durationMs,
        description: a.description,
        expectedResult: a.recommendation || 'Follow OWASP security remediation guidance',
        actualResult: `${a.riskLevel} risk · ${a.instanceCount} instance(s); confidence ${a.confidence}${a.evidence.length ? ` · evidence: ${a.evidence[0].slice(0, 120)}` : ''}`,
        rawData: {
          pluginId: a.pluginId,
          cweid: a.cweid,
          riskLevel: a.riskLevel,
          riskdesc: a.riskdesc,
          affectedUrls: a.affectedUrls,
          evidence: a.evidence,
          recommendation: a.recommendation,
          executionMode: mode,
          executionMethodLabel: modeLabel,
          version,
          artifactId: String(artifact._id),
        },
      });
    }

    if (!parsed.alerts.length) {
      await add({
        checkType: 'security_scan',
        name: `ZAP baseline (${modeLabel}): no alerts`,
        status: 'passed',
        severity: 'info',
        category: 'Security',
        url: job.targetUrl,
        durationMs,
        actualResult: 'Passive baseline scan completed with 0 security alerts',
        rawData: { ...parsed, executionMethodLabel: modeLabel, artifactId: String(artifact._id) },
      });
    }
    await ctx.log('info', `OWASP ZAP baseline finished (${modeLabel}): ${parsed.totalAlerts} alert(s)`);
  } finally {
    safeRm(dir);
  }
};

// ─── Postman / Newman Adapter ────────────────────────────────────────────────
const collectUrls = (items, out = []) => {
  for (const it of items || []) {
    if (it.item) collectUrls(it.item, out);
    const u = it.request?.url;
    if (u) out.push(typeof u === 'string' ? u : u.raw || `${(u.protocol || 'https')}://${(u.host || []).join('.')}`);
  }
  return out;
};

const extractEnvSecrets = (envJson) => {
  const vars = {};
  const secretValues = [];
  for (const v of envJson?.values || []) {
    if (v?.enabled === false || !v?.key) continue;
    const key = String(v.key);
    const val = v.value == null ? '' : String(v.value);
    vars[key] = val;
    if (
      val.length >= 3 &&
      (v.type === 'secret' || /(secret|token|key|password|passwd|auth|bearer|credential|cookie|session)/i.test(key))
    ) {
      secretValues.push(val);
    } else if (val.length >= 8) {
      // Mask non-trivial literal env values as well unless clearly a host/URL placeholder
      if (!/^https?:\/\//i.test(val) && !/^[a-z0-9.-]+(:\d+)?$/i.test(val)) {
        secretValues.push(val);
      }
    }
  }
  return { vars, secretValues };
};

const substituteVars = (rawUrl, vars = {}) =>
  String(rawUrl || '').replace(/\{\{([^}]+)\}\}/g, (_, k) => (vars[k.trim()] !== undefined ? vars[k.trim()] : 'x'));

const formatReqUrl = (reqUrl) => {
  if (!reqUrl) return '';
  if (typeof reqUrl === 'string') return reqUrl;
  const proto = reqUrl.protocol || 'https';
  const host = Array.isArray(reqUrl.host) ? reqUrl.host.join('.') : String(reqUrl.host || '');
  const port = reqUrl.port ? `:${reqUrl.port}` : '';
  const p = Array.isArray(reqUrl.path) ? `/${reqUrl.path.join('/')}` : String(reqUrl.path || '');
  return host ? `${proto}://${host}${port}${p}` : p;
};

const parseNewmanRun = (run = {}, { executionMode, version, scrub = (s) => String(s ?? '') } = {}) => {
  const executions = Array.isArray(run.executions) ? run.executions : [];
  const totalRequests = Number(run.stats?.requests?.total ?? executions.length);
  const failedRequests = Number(run.stats?.requests?.failed ?? executions.filter((e) => e.requestError).length);
  const totalAssertions = Number(run.stats?.assertions?.total ?? executions.reduce((n, e) => n + (e.assertions?.length || 0), 0));
  const failedAssertions = Number(run.stats?.assertions?.failed ?? executions.reduce((n, e) => n + (e.assertions || []).filter((a) => a.error).length, 0));
  const passedAssertions = Math.max(totalAssertions - failedAssertions, 0);

  const times = executions.map((e) => e.response?.responseTime).filter((n) => typeof n === 'number' && Number.isFinite(n));
  const avgResponseMs = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : 0;
  const minResponseMs = times.length ? Math.min(...times) : 0;
  const maxResponseMs = times.length ? Math.max(...times) : 0;

  const requestErrors = [];
  const items = executions.slice(0, 100).map((ex) => {
    const assertions = ex.assertions || [];
    const fails = assertions.filter((a) => a.error);
    const code = ex.response?.code;
    const failed = Boolean(ex.requestError || fails.length);
    const reqUrl = scrub(formatReqUrl(ex.request?.url));
    const reqErrMsg = ex.requestError ? scrub(ex.requestError.message || String(ex.requestError)) : null;
    if (reqErrMsg) {
      requestErrors.push({
        name: ex.item?.name || reqUrl,
        url: reqUrl,
        message: reqErrMsg.slice(0, 500),
      });
    }
    return {
      name: scrub(`API ${ex.request?.method || ''} ${ex.item?.name || reqUrl}`.trim()).slice(0, 500),
      status: failed ? 'failed' : 'passed',
      severity: failed ? (code >= 500 || ex.requestError ? 'high' : 'medium') : 'info',
      url: reqUrl,
      code,
      responseTimeMs: ex.response?.responseTime,
      expectedAssertions: assertions.map((a) => scrub(a.assertion)).join('; ').slice(0, 2000) || 'Request succeeds',
      actualResult: reqErrMsg ? reqErrMsg : `HTTP ${code ?? 'n/a'} in ${ex.response?.responseTime ?? 0} ms`,
      errorMessage: fails.length ? scrub(fails.map((a) => `${a.assertion}: ${a.error.message}`).join('\n')).slice(0, 5000) : (reqErrMsg || undefined),
      assertionsCount: assertions.length,
      failedAssertionsCount: fails.length,
    };
  });

  return {
    executionMode,
    version: version || null,
    summary: {
      totalRequests,
      failedRequests,
      totalAssertions,
      passedAssertions,
      failedAssertions,
      avgResponseMs,
      minResponseMs,
      maxResponseMs,
      requestErrors,
    },
    executions: items,
  };
};

const runNewman = async (job, ctx, add, statusInfo) => {
  const art = await TestingArtifact.findOne({ _id: job.config.postmanCollectionPath, organization: ctx.orgId }).lean();
  if (!art) {
    return add({ checkType: 'api_check', name: 'Postman collection (Newman)', status: 'blocked', severity: 'info', category: 'API', errorMessage: 'Collection file not found' });
  }
  const collection = JSON.parse((await readArtifact(art)).toString('utf8'));

  let environment = null;
  let envVars = {};
  if (job.config.postmanEnvironmentPath) {
    const envArt = await TestingArtifact.findOne({ _id: job.config.postmanEnvironmentPath, organization: ctx.orgId }).lean();
    if (envArt) {
      const rawEnvText = decrypt((await readArtifact(envArt)).toString('utf8'));
      environment = JSON.parse(rawEnvText);
      const { vars, secretValues } = extractEnvSecrets(environment);
      envVars = vars;
      if (secretValues.length) ctx.secrets?.push?.(...secretValues);
    }
  }

  // SSRF check all resolved request hosts (after expanding {{var}} placeholders)
  const urls = collectUrls(collection.item);
  for (const raw of urls) {
    const expanded = substituteVars(raw, envVars);
    let host;
    try { host = new URL(expanded).hostname; } catch { continue; }
    const hc = await checkHost(host);
    if (!hc.ok) {
      return add({
        checkType: 'api_check',
        name: 'Postman collection (Newman)',
        status: 'blocked',
        severity: 'medium',
        category: 'API',
        errorMessage: ctx.scrub(`Collection refused: request to ${host} is blocked (${hc.reason})`),
      });
    }
  }

  const dir = tmpDir();
  const mode = statusInfo.executionMode;
  const outPath = path.join(dir, 'out.json');
  const timeoutMs = Math.min(5 * 60 * 1000, Math.max(ctx.remainingMs() - 5000, 15000));
  await ctx.log('info', `Newman API run starting (${mode}) for collection "${art.description || 'Postman'}"`);

  try {
    let res;
    if (mode === 'docker') {
      fs.writeFileSync(path.join(dir, 'collection.json'), JSON.stringify(collection));
      let envFlag = '';
      if (environment) {
        fs.writeFileSync(path.join(dir, 'environment.json'), JSON.stringify(environment), { mode: 0o600 });
        envFlag = ' -e /etc/newman/environment.json';
      }
      res = await runContainer({
        ctx,
        name: `maac-lab-${ctx.jobId}-newman`,
        workspace: null,
        workdir: '/etc/newman',
        image: statusInfo.image,
        network: 'bridge',
        overrideEntrypoint: true,
        mounts: [`${dir}:/etc/newman`],
        timeoutMs,
        command: `newman run collection.json${envFlag} --reporters json --reporter-json-export /etc/newman/out.json --timeout-request 15000`,
      });
    } else if (statusInfo.nativeMode === 'npm_module') {
      res = await spawnControlled({
        bin: process.execPath,
        args: [path.join(__dirname, 'newmanWorkerScript.js')],
        cwd: dir,
        timeoutMs,
        stdinData: JSON.stringify({ collection, environment, timeoutRequest: 15000, outPath }),
        ctx,
        label: 'newman',
      });
    } else {
      const colPath = path.join(dir, 'collection.json');
      fs.writeFileSync(colPath, JSON.stringify(collection));
      const cliArgs = ['run', colPath, '--reporters', 'json', '--reporter-json-export', outPath, '--timeout-request', '15000', '--color', 'off'];
      if (environment) {
        const envPath = path.join(dir, 'environment.json');
        fs.writeFileSync(envPath, JSON.stringify(environment), { mode: 0o600 });
        cliArgs.push('-e', envPath);
      }
      res = await spawnControlled({
        bin: statusInfo.nativePath,
        args: cliArgs,
        cwd: dir,
        timeoutMs,
        ctx,
        label: 'newman',
      });
    }

    if (!fs.existsSync(outPath)) {
      return add({
        checkType: 'api_check',
        name: 'Postman collection (Newman)',
        status: 'blocked',
        severity: 'info',
        category: 'API',
        errorMessage: ctx.scrub(res.output).slice(-2000) || 'Newman did not produce out.json',
        rawData: { executionMode: mode, exitCode: res.code, timedOut: res.timedOut },
      });
    }

    const rawRun = JSON.parse(fs.readFileSync(outPath, 'utf8')).run || {};
    const parsed = parseNewmanRun(rawRun, {
      executionMode: mode,
      version: statusInfo.version,
      scrub: ctx.scrub,
    });

    const sanitizedReport = {
      executionMode: mode,
      version: statusInfo.version,
      summary: parsed.summary,
      executions: parsed.executions,
    };
    const reportArt = await saveArtifact({
      orgId: ctx.orgId,
      jobId: ctx.jobId,
      projectId: ctx.projectId,
      type: 'report',
      ext: 'json',
      buffer: Buffer.from(JSON.stringify(sanitizedReport, null, 2)),
      description: `Newman API test report (${mode})`,
    });

    const modeLabel = statusInfo.executionMethodLabel || mode;
    for (const ex of parsed.executions) {
      await add({
        checkType: 'api_check',
        name: ex.name,
        status: ex.status,
        severity: ex.severity,
        category: 'API',
        url: ex.url,
        durationMs: ex.responseTimeMs,
        expectedResult: ex.expectedAssertions,
        actualResult: ex.actualResult,
        errorMessage: ex.errorMessage,
        rawData: {
          code: ex.code,
          assertionsCount: ex.assertionsCount,
          failedAssertionsCount: ex.failedAssertionsCount,
          executionMode: mode,
          executionMethodLabel: modeLabel,
          version: statusInfo.version,
          artifactId: String(reportArt._id),
        },
      });
    }

    const s = parsed.summary;
    const sumFailed = s.failedRequests > 0 || s.failedAssertions > 0;
    await add({
      checkType: 'api_check',
      name: `Newman summary (${modeLabel}): ${s.totalRequests} req(s), ${s.passedAssertions}/${s.totalAssertions} assertions passed`,
      status: sumFailed ? 'failed' : 'passed',
      severity: sumFailed ? 'medium' : 'info',
      category: 'API',
      durationMs: res.durationMs,
      expectedResult: 'All collection requests and assertions pass',
      actualResult: `${s.totalRequests} requests (${s.failedRequests} failed), ${s.passedAssertions} passed / ${s.failedAssertions} failed assertions, avg ${s.avgResponseMs} ms`,
      rawData: { ...s, executionMode: mode, executionMethodLabel: modeLabel, version: statusInfo.version, artifactId: String(reportArt._id) },
    });

    await ctx.log('info', `Newman completed (${modeLabel}): ${s.totalRequests} requests, ${s.passedAssertions}/${s.totalAssertions} assertions passed, avg ${s.avgResponseMs} ms`);
  } finally {
    safeRm(dir);
  }
};

// ─── Unified Tool Adapter Registry & Runner ──────────────────────────────────
const ADAPTERS = {
  k6: { id: 'k6', name: 'k6 Load Test', checkType: 'load_test', category: 'Performance', run: runK6 },
  zap_baseline: { id: 'zap_baseline', name: 'OWASP ZAP Baseline', checkType: 'security_scan', category: 'Security', run: runZap },
  newman: { id: 'newman', name: 'Postman / Newman', checkType: 'api_check', category: 'API', run: runNewman },
};

const toolStatus = async (opts = {}) => {
  const report = await detectTools(opts);
  return report.tools;
};

const getFullCapabilitiesReport = async (opts = {}) => detectTools(opts);

const formatUnavailableReason = (st) => {
  if (st.status === 'configuration_required' && st.missingRequirement) return st.missingRequirement;
  const nativeCmd = st.installInstructions?.nativeCommands?.[0] || '';
  const dockerCmd = st.installInstructions?.dockerCommand || `docker pull ${st.image}`;
  return st.docker
    ? `${st.name} is not installed natively and Docker image is missing. Install natively (${nativeCmd}) or pull image (${dockerCmd}).`
    : `${st.name} requires either Docker or a native installation. Install natively (${nativeCmd}).`;
};

const runUrlTools = async (job, ctx) => {
  const add = (c) => TestingCheck.create({ organization: ctx.orgId, job: ctx.jobId, project: ctx.projectId, ...c });
  const statusMap = await toolStatus({ refresh: true });

  for (const tool of job.config?.tools || []) {
    await ctx.checkpoint();
    const adapter = ADAPTERS[tool];
    if (!adapter) continue;
    if (tool === 'newman' && !job.config.postmanCollectionPath) {
      await add({
        checkType: 'api_check',
        name: 'Postman collection (Newman)',
        status: 'not_tested',
        severity: 'info',
        category: 'API',
        actualResult: 'Configuration required: no Postman collection uploaded for this job.',
      });
      continue;
    }

    const st = statusMap[tool];
    if (!st?.available) {
      const reason = formatUnavailableReason(st);
      await ctx.log('warn', `${adapter.name} skipped: ${reason}`);
      await add({
        checkType: adapter.checkType,
        name: `${adapter.name} not run`,
        status: 'not_tested',
        severity: 'info',
        category: adapter.category,
        url: job.targetUrl,
        actualResult: reason,
        rawData: { tool, toolStatus: st?.status || 'not_installed', installInstructions: st?.installInstructions },
      });
      continue;
    }

    await ctx.setStatus('running', `Running ${adapter.name} (${st.executionMethodLabel || st.executionMode})…`);
    await ctx.progress({ phase: 'executing', currentPage: `${tool} (${st.executionMethodLabel || st.executionMode})` });
    try {
      await adapter.run(job, ctx, add, st);
    } catch (e) {
      if (e && e.reason) throw e; // preserve JobStopped cancellation/timeout
      const errMsg = ctx.scrub(e?.message || String(e)).slice(0, 2000);
      await ctx.log('error', `${adapter.name} failed (${st.executionMethodLabel || st.executionMode}): ${errMsg}`);
      await add({
        checkType: adapter.checkType,
        name: `${adapter.name} failed (${st.executionMethodLabel || st.executionMode})`,
        status: 'blocked',
        severity: 'medium',
        category: adapter.category,
        url: job.targetUrl,
        errorMessage: errMsg,
        rawData: { tool, executionMode: st.executionMode, executionMethodLabel: st.executionMethodLabel },
      });
    }
  }
};

module.exports = {
  runUrlTools,
  toolStatus,
  getFullCapabilitiesReport,
  IMAGES,
  ADAPTERS,
  _internal: {
    collectUrls,
    k6Script,
    parseK6Summary,
    parseZapAlerts,
    parseNewmanRun,
    extractEnvSecrets,
    substituteVars,
    spawnControlled,
    formatUnavailableReason,
  },
};
