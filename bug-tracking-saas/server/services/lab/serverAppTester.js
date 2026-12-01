/**
 * Start an uploaded SERVER application (Express, Koa, Fastify, Nest, Next…) inside the Docker sandbox and
 * browser-test it with Playwright.
 *
 * Isolation:
 *   app container  : same lock-down as every sandbox stage (non-root, --read-only root, --cap-drop=ALL,
 *                    no-new-privileges, CPU/memory/PID limits, no host env or secrets) on a per-job
 *                    `--internal` Docker network, so the app has NO route to the internet or the host.
 *   proxy container: runs only the small TCP relay below (our code, not the project's). It sits on that
 *                    internal network + the default bridge and publishes ONE port on 127.0.0.1 only, so the
 *                    worker's Chromium can reach the app and nothing else can.
 * Everything (both containers + the network) is removed when testing ends, fails, times out or is cancelled.
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { DOCKER_BIN } = require('../dockerSandboxService');

const IMAGE = process.env.LAB_SANDBOX_IMAGE || 'node:20-alpine';
const CPUS = process.env.LAB_SANDBOX_CPUS || '1';
const MEMORY = process.env.LAB_SANDBOX_SERVER_MEMORY || process.env.LAB_SANDBOX_MEMORY || '1g';
const START_TIMEOUT_MS = (parseInt(process.env.LAB_SERVER_START_TIMEOUT_SEC, 10) || 90) * 1000;
const APP_PORT = 3000;

const SERVER_DEPS = ['express', 'koa', 'fastify', '@nestjs/core', '@hapi/hapi', 'hapi', 'restify', 'next', 'nuxt', 'polka', 'micro', '@remix-run/serve', 'sails', 'loopback', '@adonisjs/core', 'http-server', 'serve', 'json-server'];

// TCP relay run inside the proxy container (node -e). Trusted code; target comes from env.
const PROXY_SCRIPT = "const n=require('net');n.createServer(c=>{const s=n.connect(+process.env.T_PORT,process.env.T_HOST);c.pipe(s);s.pipe(c);s.on('error',()=>c.destroy());c.on('error',()=>s.destroy())}).listen(8080,'0.0.0.0')";

const docker = (args, timeout = 30000) => new Promise((resolve) => {
  execFile(DOCKER_BIN, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
    resolve({ ok: !err, code: err ? (err.code ?? 1) : 0, out: String(stdout || ''), err: String(stderr || '') });
  });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tail = (s, n = 3000) => (s.length > n ? s.slice(-n) : s);

/** Does this package look like a server app (vs a static frontend)? Exported for tests. */
const detectServerApp = (pkg, pkgDir) => {
  const scripts = pkg.scripts || {};
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const serverDep = SERVER_DEPS.find((d) => deps[d]);
  const mainCandidates = [pkg.main, 'server.js', 'app.js', 'index.js', 'src/server.js', 'src/index.js', 'src/app.js', 'bin/www'].filter(Boolean);
  const main = mainCandidates.find((f) => pkgDir && fs.existsSync(path.join(pkgDir, f)));
  // `react-scripts start` / `vite` are frontend dev servers, not server apps
  const startIsFrontendDev = /react-scripts start|vite(\s|$)|webpack(-dev-server)? serve/.test(scripts.start || '');
  // No framework dependency: still a server if the entry file (or the file `npm start` runs) calls .listen()
  // on Node's http/https/net module. Read as text only; nothing is executed here.
  const startFile = (scripts.start || '').match(/^\s*node\s+([\w./-]+\.(?:c|m)?js)\b/)?.[1];
  const entry = [startFile, main].find((f) => f && pkgDir && fs.existsSync(path.join(pkgDir, f)));
  let plainNodeServer = false;
  if (!serverDep && entry) {
    try {
      const src = fs.readFileSync(path.join(pkgDir, entry), 'utf8').slice(0, 200000);
      plainNodeServer = /require\(\s*['"](?:node:)?(?:http|https|net)['"]\s*\)|from\s+['"](?:node:)?(?:http|https|net)['"]/.test(src) && /\.listen\s*\(/.test(src);
    } catch { /* unreadable entry → not a server */ }
  }
  let command = null;
  if (scripts.start && !startIsFrontendDev) command = 'npm start --silent';
  else if (main && (serverDep || plainNodeServer)) command = `node ${main.replace(/[^a-zA-Z0-9_./-]/g, '')}`;
  const kind = serverDep || (plainNodeServer ? 'node:http' : null);
  return { isServer: Boolean(kind && command), serverDep: kind, command, main };
};

/**
 * Parse /proc/net/tcp{,6} for LISTEN sockets the relay can reach. Loopback-bound sockets are ignored:
 * they are unreachable from outside the container, and Docker's embedded DNS listens on 127.0.0.11 at a
 * random port inside every container on a user-defined network. Exported for tests.
 */
const isLoopbackHex = (hex) => {
  if (hex.length === 8) return hex.endsWith('7F'); // IPv4, little-endian: 0100007F = 127.0.0.1, 0B00007F = 127.0.0.11
  if (hex === '00000000000000000000000001000000') return true; // ::1
  return /^0000000000000000FFFF0000[0-9A-F]{6}7F$/i.test(hex); // ::ffff:127.x.x.x
};
const parseListenPorts = (text) => {
  const ports = new Set();
  for (const line of String(text).split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length > 3 && cols[3] === '0A') {
      const [addrHex, portHex] = cols[1].split(':');
      const port = parseInt(portHex, 16);
      if (port > 0 && !isLoopbackHex(addrHex.toUpperCase())) ports.add(port);
    }
  }
  return [...ports];
};

const httpProbe = (url) => new Promise((resolve) => {
  const req = http.get(url, { timeout: 5000 }, (res) => { res.resume(); resolve(res.statusCode); });
  req.on('timeout', () => { req.destroy(); resolve(null); });
  req.on('error', () => resolve(null));
});

/**
 * @returns {Promise<{started:boolean, tested:boolean, reason?:string, result?:object}>}
 */
const testServerApp = async ({ job, ctx, extractDir, workdir, command, add }) => {
  const id = `${ctx.jobId}`.slice(-12);
  const net = `maac-lab-${id}-net`;
  const app = `maac-lab-${id}-app`;
  const proxy = `maac-lab-${id}-proxy`;
  const cleanup = async () => {
    await docker(['rm', '-f', app, proxy], 30000);
    await docker(['network', 'rm', net], 30000);
  };
  const appLogs = async (n) => { const r = await docker(['logs', '--tail', String(n), app]); return r.out + r.err; };
  const unregister = ctx.onAbort(cleanup);
  let logs = '';
  const t0 = Date.now();
  try {
    await cleanup(); // leftovers from a crashed earlier attempt of this job
    await ctx.setStatus('running', 'Starting server application in sandbox (no internet access)…');
    await ctx.progress({ phase: 'executing', percent: 88, currentPage: command });

    const mk = await docker(['network', 'create', '--internal', net]);
    if (!mk.ok) throw Object.assign(new Error(`Could not create isolated network: ${mk.err.trim()}`), { infra: true });

    const run = await docker([
      'run', '-d', '--name', app, `--network=${net}`, '--network-alias', 'app',
      `--cpus=${CPUS}`, `--memory=${MEMORY}`, '--pids-limit=256', '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--read-only', '--tmpfs', '/tmp:rw,exec,size=256m', '--user', '1000:1000',
      '-e', `PORT=${APP_PORT}`, '-e', 'HOST=0.0.0.0', '-e', 'HOSTNAME=0.0.0.0', '-e', 'NODE_ENV=production', '-e', 'CI=true',
      '-e', 'HOME=/tmp', '-e', 'npm_config_cache=/tmp/.npm', '-e', 'npm_config_update_notifier=false', '-e', 'NO_COLOR=1',
      '-v', `${path.resolve(extractDir)}:/workspace`, '-w', workdir,
      IMAGE, 'sh', '-c', command,
    ], 60000);
    if (!run.ok) throw Object.assign(new Error(`Could not start the app container: ${run.err.trim()}`), { infra: true });

    // Wait until the app listens on a TCP port (or exits)
    let port = null;
    while (Date.now() - t0 < START_TIMEOUT_MS) {
      await ctx.checkpoint();
      const st = await docker(['inspect', '-f', '{{.State.Running}} {{.State.ExitCode}}', app]);
      if (st.out.startsWith('false')) {
        logs = await appLogs(200);
        await add({ checkType: 'server_start', name: 'Server application start', status: 'failed', severity: 'high', category: 'Build',
          steps: [`Install dependencies (--ignore-scripts)`, `Run "${command}" with PORT=${APP_PORT}, no internet access`],
          expectedResult: 'The application starts and listens on a port',
          actualResult: `Process exited with code ${st.out.split(' ')[1]?.trim()} before listening on a port`,
          errorMessage: ctx.scrub(tail(logs, 3000)) || 'No output',
          description: 'Apps that need a database, external API or secret env vars at startup cannot start in the isolated sandbox. The log above shows the reason.' });
        return { started: false, tested: false, reason: 'exited' };
      }
      const tcp = await docker(['exec', app, 'cat', '/proc/net/tcp', '/proc/net/tcp6'], 10000);
      const ports = parseListenPorts(tcp.out);
      if (ports.length) { port = ports.includes(APP_PORT) ? APP_PORT : ports.sort((a, b) => a - b)[0]; break; }
      await sleep(1500);
    }
    if (!port) {
      logs = await appLogs(200);
      await add({ checkType: 'server_start', name: 'Server application start', status: 'failed', severity: 'high', category: 'Build',
        expectedResult: `Listens on a port within ${START_TIMEOUT_MS / 1000}s`, actualResult: 'Still running but not listening on any TCP port',
        errorMessage: ctx.scrub(tail(logs, 3000)) || 'No output' });
      return { started: false, tested: false, reason: 'no_port' };
    }

    // Relay: 127.0.0.1:<random> on the host → proxy:8080 → app:<port> on the internal network
    const px = await docker([
      'run', '-d', '--name', proxy, '--network=bridge', '-p', '127.0.0.1::8080',
      '--memory=64m', '--cpus=0.25', '--pids-limit=32', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--read-only', '--user', '1000:1000',
      '-e', 'T_HOST=app', '-e', `T_PORT=${port}`, IMAGE, 'node', '-e', PROXY_SCRIPT,
    ], 60000);
    if (!px.ok) throw Object.assign(new Error(`Could not start the relay: ${px.err.trim()}`), { infra: true });
    const conn = await docker(['network', 'connect', net, proxy]);
    if (!conn.ok) throw Object.assign(new Error(`Could not attach the relay: ${conn.err.trim()}`), { infra: true });
    const pp = await docker(['port', proxy, '8080/tcp']);
    const m = pp.out.match(/127\.0\.0\.1:(\d+)/);
    if (!m) throw Object.assign(new Error(`Relay port not published (${pp.out.trim() || pp.err.trim()})`), { infra: true });
    const hostPort = Number(m[1]);
    const url = `http://127.0.0.1:${hostPort}/`;

    let httpStatus = null;
    const probeUntil = Date.now() + 30000;
    while (Date.now() < probeUntil && httpStatus == null) {
      await ctx.checkpoint();
      httpStatus = await httpProbe(url);
      if (httpStatus == null) await sleep(1000);
    }
    const startMs = Date.now() - t0;
    if (httpStatus == null) {
      logs = await appLogs(200);
      await add({ checkType: 'server_start', name: `Server application start (port ${port})`, status: 'failed', severity: 'high', category: 'Build',
        expectedResult: 'Answers HTTP requests', actualResult: `Listening on port ${port} but no HTTP response within 30s`, errorMessage: ctx.scrub(tail(logs, 3000)) });
      return { started: false, tested: false, reason: 'no_http' };
    }
    await add({ checkType: 'server_start', name: `Server application started (port ${port}, ${Math.round(startMs / 100) / 10}s)`, status: 'passed', severity: 'info', category: 'Build',
      durationMs: startMs, steps: [`Run "${command}"`, `Wait for a listening port`, `GET / → HTTP ${httpStatus}`],
      expectedResult: 'The application starts and answers HTTP', actualResult: `Listening on ${port}; GET / returned HTTP ${httpStatus}` });
    await ctx.log('info', `Server app is up (container port ${port}) — browser testing via ${url}`);

    const { runWebsiteJob } = require('./websiteEngine');
    const synthetic = {
      _id: job._id, organization: job.organization, project: job.project, createdBy: job.createdBy, linkedTestRun: job.linkedTestRun,
      targetUrl: url, browser: 'chromium', targetEnvironment: 'sandbox', testCredentials: {},
      config: { maxPages: 8, maxDepth: 2, viewports: ['desktop', 'mobile'], scope: ['page', 'elements', 'forms', 'responsive', 'accessibility', 'security_headers', 'ai_scenarios'], aiPageLimit: 2, mode: 'crawl', allowFormSubmission: true },
    };
    const result = await runWebsiteJob(synthetic, ctx, { allowHostPorts: [`127.0.0.1:${hostPort}`] });

    // Server-side errors logged while the browser exercised the app
    logs = await appLogs(400);
    const errLines = logs.split('\n').filter((l) => /\b(Error|Exception|Unhandled|ECONNREFUSED|TypeError|ReferenceError)\b/.test(l));
    await add({ checkType: 'server_start', name: errLines.length ? `Server logged ${errLines.length} error line(s) during browser testing` : 'No server errors logged during browser testing',
      status: errLines.length ? 'warning' : 'passed', severity: errLines.length ? 'medium' : 'info', category: 'Functional',
      expectedResult: 'No errors in the server log', actualResult: errLines.length ? ctx.scrub(errLines.slice(0, 5).join('\n')).slice(0, 2000) : 'Clean log',
      stackTrace: errLines.length ? ctx.scrub(tail(logs, 9000)) : undefined });
    return { started: true, tested: true, port, hostPort, result };
  } catch (e) {
    if (e && e.reason) throw e; // JobStopped
    await add({ checkType: 'server_start', name: 'Server application testing', status: 'blocked', severity: 'info', category: 'Build',
      errorMessage: ctx.scrub(String(e.message)).slice(0, 2000), actualResult: e.infra ? 'Sandbox infrastructure problem (not a bug in the uploaded app)' : undefined });
    return { started: false, tested: false, reason: 'error' };
  } finally {
    unregister();
    await cleanup();
  }
};

module.exports = { testServerApp, detectServerApp, parseListenPorts, PROXY_SCRIPT };
