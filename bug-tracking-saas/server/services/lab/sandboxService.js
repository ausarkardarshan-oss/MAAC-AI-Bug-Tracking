/**
 * Secure sandbox for uploaded ZIP projects (Docker).
 *
 * Isolation for every stage:
 *   --user 1000:1000 (non-root)  --read-only root fs + tmpfs /tmp   --cap-drop=ALL   --security-opt no-new-privileges
 *   --cpus / --memory / --pids-limit   no host env/secrets passed   no Docker socket   only the extracted workspace is mounted
 *   --network=none for every stage that executes project code (lint, type-check, build, tests)
 *
 * Dependency installation is the only networked stage, and it runs with --ignore-scripts so no package
 * lifecycle script (i.e. untrusted code) executes while the network is available. Set
 * LAB_SANDBOX_INSTALL_NETWORK to a Docker network that only reaches an allow-listed registry mirror
 * (e.g. Verdaccio) for stricter control, or "none" to disable installation entirely.
 *
 * Each stage has its own timeout and is killed on job cancellation/timeout.
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { TestingCheck } = require('../../models/TestingLab');
const { isDockerAvailable, DOCKER_BIN } = require('../dockerSandboxService');

const IMAGE = process.env.LAB_SANDBOX_IMAGE || 'node:20-alpine';
const INSTALL_NETWORK = process.env.LAB_SANDBOX_INSTALL_NETWORK || 'bridge';
const CPUS = process.env.LAB_SANDBOX_CPUS || '1';
const MEMORY = process.env.LAB_SANDBOX_MEMORY || '1g';
const OUTPUT_CAP = 2 * 1024 * 1024;

const STAGE_TIMEOUT = {
  install: (parseInt(process.env.LAB_SANDBOX_INSTALL_TIMEOUT_SEC, 10) || 240) * 1000,
  audit: 90 * 1000, lint: 120 * 1000, typecheck: 180 * 1000,
  build: (parseInt(process.env.LAB_SANDBOX_BUILD_TIMEOUT_SEC, 10) || 300) * 1000,
  test: (parseInt(process.env.LAB_SANDBOX_TEST_TIMEOUT_SEC, 10) || 300) * 1000,
  semgrep: 240 * 1000,
};

const tail = (s, n = 4000) => (s.length > n ? s.slice(-n) : s);

/** Make the workspace writable for uid 1000 inside the container (no-op on Windows). */
const relaxPermissions = (dir) => {
  if (process.platform === 'win32') return;
  const walk = (d) => {
    fs.chmodSync(d, 0o777);
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p); else fs.chmodSync(p, 0o666);
    }
  };
  walk(dir);
};

const dockerKill = (name) => new Promise((r) => execFile(DOCKER_BIN, ['kill', name], { timeout: 15000 }, () => r()));

/**
 * Run one locked-down container. Never throws for non-zero exit; throws JobStopped on cancel/timeout.
 * @returns {Promise<{code:number|null, output:string, timedOut:boolean, durationMs:number}>}
 */
const runContainer = ({ ctx, name, workspace, workdir, command, network = 'none', timeoutMs, readOnlyMount = false, image = IMAGE, extraArgs = [], readOnlyRoot = true, user = '1000:1000', overrideEntrypoint = false, mounts = [] }) =>
  new Promise((resolve, reject) => {
    const args = [
      'run', '--rm', '--name', name,
      `--network=${network}`, `--cpus=${CPUS}`, `--memory=${MEMORY}`, '--pids-limit=256',
      '--cap-drop=ALL', '--security-opt=no-new-privileges', ...(readOnlyRoot ? ['--read-only'] : []),
      '--tmpfs', '/tmp:rw,exec,size=512m', '--user', user,
      '-e', 'CI=true', '-e', 'HOME=/tmp', '-e', 'npm_config_cache=/tmp/.npm', '-e', 'npm_config_update_notifier=false', '-e', 'NO_COLOR=1',
      ...(workspace ? ['-v', `${path.resolve(workspace)}:/workspace${readOnlyMount ? ':ro' : ''}`] : []),
      ...mounts.flatMap((m) => ['-v', m]), '-w', workdir,
      ...(overrideEntrypoint ? ['--entrypoint', 'sh'] : []),
      ...extraArgs, image, ...(overrideEntrypoint ? [] : ['sh']), '-c', command,
    ];
    const started = Date.now();
    const child = spawn(DOCKER_BIN, args, { windowsHide: true });
    let out = '';
    const onData = (d) => { if (out.length < OUTPUT_CAP) out += d.toString(); };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    let timedOut = false;
    let stopErr = null;
    const timer = setTimeout(() => { timedOut = true; dockerKill(name); }, timeoutMs);
    const poll = setInterval(async () => {
      try { await ctx.checkpoint(); } catch (e) { stopErr = e; dockerKill(name); }
    }, 2000);
    child.on('error', (e) => { clearTimeout(timer); clearInterval(poll); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer); clearInterval(poll);
      if (stopErr) return reject(stopErr);
      resolve({ code, output: ctx.scrub(out), timedOut, durationMs: Date.now() - started });
    });
  });

const imageExists = (image) => new Promise((r) => execFile(DOCKER_BIN, ['image', 'inspect', image], { timeout: 15000 }, (e) => r(!e)));

/** Parsers — exported for unit tests */
const parsers = {
  eslint(output) {
    const start = output.indexOf('[');
    if (start === -1) return null;
    try {
      const files = JSON.parse(output.slice(start, output.lastIndexOf(']') + 1));
      const issues = [];
      for (const f of files) for (const m of f.messages || []) issues.push({ file: f.filePath.replace(/^\/workspace\/?/, ''), line: m.line, column: m.column, rule: m.ruleId, severity: m.severity, message: m.message, fatal: m.fatal });
      return issues;
    } catch { return null; }
  },
  tsc(output) {
    const re = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.+)$/gm;
    const issues = [];
    let m;
    while ((m = re.exec(output)) && issues.length < 500) issues.push({ file: m[1].replace(/^\/workspace\/?/, ''), line: +m[2], column: +m[3], code: m[4], message: m[5] });
    return issues;
  },
  npmAudit(output) {
    const start = output.indexOf('{');
    if (start === -1) return null;
    try {
      const j = JSON.parse(output.slice(start, output.lastIndexOf('}') + 1));
      const vulns = Object.values(j.vulnerabilities || {}).map((v) => ({
        name: v.name, severity: v.severity, range: v.range, fixAvailable: Boolean(v.fixAvailable), isDirect: v.isDirect,
        via: (v.via || []).filter((x) => typeof x === 'object').map((x) => ({ title: x.title, url: x.url, cwe: x.cwe })).slice(0, 3),
      }));
      return { vulns, counts: j.metadata?.vulnerabilities || {} };
    } catch { return null; }
  },
  testSummary(output) {
    const jest = output.match(/Tests:\s+(?:(\d+) failed, )?(?:(\d+) skipped, )?(?:(\d+) passed, )?(\d+) total/);
    if (jest) return { failed: +(jest[1] || 0), skipped: +(jest[2] || 0), passed: +(jest[3] || 0), total: +jest[4], runner: 'jest' };
    const vitest = output.match(/Tests\s+(?:(\d+) failed\s*\|\s*)?(\d+) passed(?:\s*\|\s*(\d+) skipped)?\s*\((\d+)\)/);
    if (vitest) return { failed: +(vitest[1] || 0), passed: +vitest[2], skipped: +(vitest[3] || 0), total: +vitest[4], runner: 'vitest' };
    const pw = output.match(/(\d+) passed[\s\S]*?(?:(\d+) failed)?/);
    if (/playwright/i.test(output) && pw) return { passed: +pw[1], failed: +(pw[2] || 0), runner: 'playwright' };
    return null;
  },
};

const AUDIT_SEV = { critical: 'high', high: 'medium', moderate: 'low', low: 'low', info: 'info' };

const ZIP_STAGES = ['install', 'audit', 'lint', 'typecheck', 'build', 'test', 'semgrep', 'browser', 'server'];
const NEEDS_INSTALL = ['lint', 'typecheck', 'build', 'test', 'browser', 'server'];

/** Resolve the selected stages (empty = all). Stages that need node_modules pull in "install". Exported for tests. */
const resolveStages = (requested) => {
  const list = Array.isArray(requested) ? requested.filter((s) => ZIP_STAGES.includes(s)) : [];
  if (!list.length) return { selected: new Set(ZIP_STAGES), all: true, autoAdded: [] };
  const selected = new Set(list);
  const autoAdded = [];
  if (!selected.has('install') && list.some((s) => NEEDS_INSTALL.includes(s))) { selected.add('install'); autoAdded.push('install'); }
  if (selected.has('browser') && !selected.has('build')) { selected.add('build'); autoAdded.push('build'); }
  return { selected, all: false, autoAdded };
};

const runSandboxPipeline = async ({ job, ctx, extractDir, analysis }) => {
  const base = { organization: ctx.orgId, job: ctx.jobId, project: ctx.projectId };
  const add = (c) => TestingCheck.create({ ...base, ...c });
  const stagesRun = [];
  const { selected, all, autoAdded } = resolveStages(job.config?.stages);
  const want = (s) => selected.has(s);
  const notSelected = (checkType, name, category) => add({ checkType, name, status: 'skipped', severity: 'info', category, actualResult: 'Stage not selected for this run' });
  if (!all) await ctx.log('info', `Selected stages: ${[...selected].join(', ')}${autoAdded.length ? ` (auto-added ${autoAdded.join(', ')}: required by the selected stages)` : ''}`);

  if (!(await isDockerAvailable())) {
    await add({ checkType: 'test_script', name: 'Sandbox execution', status: 'blocked', severity: 'info', category: 'Build',
      errorMessage: 'Docker is not available on the worker host. Uploaded code was NOT executed (no build, tests, lint or audit). Install/start Docker to enable sandboxed execution.' });
    return { available: false, reason: 'Docker not available', stagesRun };
  }
  if (!analysis.hasPackageJson) {
    await add({ checkType: 'build_check', name: 'Sandbox execution', status: 'not_tested', severity: 'info', category: 'Build', actualResult: 'No package.json — no Node.js commands to run (static analysis only)' });
    return { available: true, stagesRun };
  }

  relaxPermissions(extractDir);
  const rel = analysis.packageDir ? path.relative(extractDir, analysis.packageDir).replace(/\\/g, '/') : '';
  const workdir = rel && !rel.startsWith('..') ? `/workspace/${rel}` : '/workspace';
  const pkgDirHost = analysis.packageDir || extractDir;
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDirHost, 'package.json'), 'utf8'));
  const scripts = pkg.scripts || {};
  const hasLock = fs.existsSync(path.join(pkgDirHost, 'package-lock.json'));
  const name = (stage) => `maac-lab-${ctx.jobId}-${stage}`.slice(0, 63);
  const run = (stage, command, opts = {}) => runContainer({ ctx, name: name(stage), workspace: extractDir, workdir, command, timeoutMs: STAGE_TIMEOUT[stage], ...opts });
  const binExists = (bin) => fs.existsSync(path.join(pkgDirHost, 'node_modules', '.bin', bin)) || fs.existsSync(path.join(pkgDirHost, 'node_modules', '.bin', `${bin}.cmd`));

  // 1. install (network, but --ignore-scripts so no untrusted code runs)
  const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }).length;
  // A project with no declared dependencies has nothing to install — it is ready to build/test as-is.
  let installed = deps === 0 || fs.existsSync(path.join(pkgDirHost, 'node_modules'));
  if (!installed && deps && !want('install')) {
    await notSelected('build_check', 'Dependency installation', 'Build');
  } else if (!installed && deps && INSTALL_NETWORK !== 'none') {
    await ctx.setStatus('running', 'Installing dependencies in sandbox (lifecycle scripts disabled)…');
    await ctx.progress({ phase: 'executing', percent: 30, currentPage: 'npm install' });
    const cmd = `${hasLock ? 'npm ci' : 'npm install'} --ignore-scripts --no-audit --no-fund --loglevel=error`;
    const r = await run('install', cmd, { network: INSTALL_NETWORK });
    stagesRun.push('install');
    installed = r.code === 0;
    await add({ checkType: 'build_check', name: `Dependency installation (${hasLock ? 'npm ci' : 'npm install'} --ignore-scripts)`, status: installed ? 'passed' : 'failed',
      severity: installed ? 'info' : 'high', category: 'Build', durationMs: r.durationMs,
      actualResult: installed ? `Installed ${deps} declared dependenc${deps === 1 ? 'y' : 'ies'}` : undefined,
      errorMessage: installed ? undefined : (r.timedOut ? 'Installation timed out' : tail(r.output, 3000)), stackTrace: installed ? undefined : tail(r.output, 9000) });
  } else if (!installed && deps) {
    await add({ checkType: 'build_check', name: 'Dependency installation', status: 'not_tested', severity: 'info', category: 'Build', actualResult: 'Disabled (LAB_SANDBOX_INSTALL_NETWORK=none); build/test stages may fail without node_modules' });
  }

  // 2. npm audit (needs registry; reads lockfile only)
  if (!want('audit')) {
    await notSelected('dependency_audit', 'npm audit', 'Security');
  } else if (hasLock && INSTALL_NETWORK !== 'none') {
    await ctx.progress({ phase: 'executing', percent: 40, currentPage: 'npm audit' });
    const r = await run('audit', 'npm audit --json', { network: INSTALL_NETWORK, readOnlyMount: true });
    stagesRun.push('audit');
    const res = parsers.npmAudit(r.output);
    if (!res) {
      await add({ checkType: 'dependency_audit', name: 'npm audit', status: 'blocked', severity: 'info', category: 'Security', errorMessage: tail(r.output, 1000) || 'npm audit produced no JSON' });
    } else if (!res.vulns.length) {
      await add({ checkType: 'dependency_audit', name: 'npm audit: no known vulnerable dependencies', status: 'passed', severity: 'info', category: 'Security' });
    } else {
      for (const v of res.vulns.sort((a, b) => ['critical', 'high', 'moderate', 'low', 'info'].indexOf(a.severity) - ['critical', 'high', 'moderate', 'low', 'info'].indexOf(b.severity)).slice(0, 25)) {
        await add({ checkType: 'dependency_audit', name: `Vulnerable dependency: ${v.name} (${v.severity})`, status: 'warning', severity: AUDIT_SEV[v.severity] || 'low', category: 'Security',
          description: 'Known advisory from npm audit. Exploitability in this project has NOT been verified.',
          actualResult: `${v.name} ${v.range || ''} — ${v.via.map((x) => x.title).filter(Boolean).join('; ') || 'transitive'}${v.fixAvailable ? ' (fix available)' : ''}`.slice(0, 2000),
          expectedResult: 'No dependencies with known advisories', rawData: v });
      }
    }
  }

  // 3. lint (project config only, network none)
  const eslintCfg = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', '.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml'].find((f) => fs.existsSync(path.join(pkgDirHost, f))) || (pkg.eslintConfig ? 'package.json' : null);
  if (!want('lint')) {
    await notSelected('lint', 'ESLint', 'Code Quality');
  } else if (installed && eslintCfg && binExists('eslint')) {
    await ctx.progress({ phase: 'executing', percent: 50, currentPage: 'ESLint' });
    const r = await run('lint', 'npx --no-install eslint . -f json');
    stagesRun.push('lint');
    const issues = parsers.eslint(r.output);
    if (!issues) {
      await add({ checkType: 'lint', name: 'ESLint', status: 'blocked', severity: 'info', category: 'Code Quality', errorMessage: tail(r.output, 2000) });
    } else {
      const errors = issues.filter((i) => i.severity === 2);
      for (const e of errors.slice(0, 30)) {
        await add({ checkType: 'lint', name: `ESLint ${e.fatal ? 'parse error' : e.rule || 'error'}: ${e.message}`.slice(0, 500), status: 'failed', severity: e.fatal ? 'high' : 'low', category: 'Code Quality',
          sourceFile: e.file, sourceLine: e.line, sourceColumn: e.column, errorMessage: e.message, module: e.file.split('/')[0] });
      }
      await add({ checkType: 'lint', name: `ESLint: ${errors.length} error(s), ${issues.length - errors.length} warning(s)`, status: errors.length ? 'warning' : 'passed', severity: 'info', category: 'Code Quality' });
    }
  } else {
    await add({ checkType: 'lint', name: 'ESLint', status: 'not_tested', severity: 'info', category: 'Code Quality', actualResult: !eslintCfg ? 'No ESLint configuration in the project' : 'ESLint not installed in the project' });
  }

  // 4. type check
  if (!want('typecheck')) {
    if (fs.existsSync(path.join(pkgDirHost, 'tsconfig.json'))) await notSelected('type_check', 'TypeScript', 'Code Quality');
  } else if (installed && fs.existsSync(path.join(pkgDirHost, 'tsconfig.json')) && binExists('tsc')) {
    await ctx.progress({ phase: 'executing', percent: 60, currentPage: 'TypeScript' });
    const r = await run('typecheck', 'npx --no-install tsc --noEmit --pretty false');
    stagesRun.push('typecheck');
    const issues = parsers.tsc(r.output);
    for (const e of issues.slice(0, 30)) {
      await add({ checkType: 'type_check', name: `${e.code}: ${e.message}`.slice(0, 500), status: 'failed', severity: 'medium', category: 'Code Quality', sourceFile: e.file, sourceLine: e.line, sourceColumn: e.column, errorMessage: e.message, module: e.file.split('/')[0] });
    }
    await add({ checkType: 'type_check', name: `TypeScript: ${issues.length} type error(s)`, status: r.code === 0 ? 'passed' : issues.length ? 'warning' : 'failed', severity: r.code === 0 ? 'info' : 'medium', category: 'Code Quality',
      errorMessage: r.code !== 0 && !issues.length ? tail(r.output, 2000) : undefined });
  }

  // 5. build
  let buildOk = false;
  if (scripts.build && !want('build')) {
    await notSelected('build_check', 'Build (npm run build)', 'Build');
  } else if (installed && scripts.build) {
    await ctx.setStatus('running', 'Building project in sandbox (no network)…');
    await ctx.progress({ phase: 'executing', percent: 70, currentPage: 'npm run build' });
    const r = await run('build', 'npm run build --silent');
    stagesRun.push('build');
    buildOk = r.code === 0;
    await add({ checkType: 'build_check', name: `Build (npm run build)${r.timedOut ? ' timed out' : ''}`, status: buildOk ? 'passed' : 'failed', severity: buildOk ? 'info' : 'critical', category: 'Build', durationMs: r.durationMs,
      actualResult: buildOk ? 'Build succeeded' : undefined, errorMessage: buildOk ? undefined : tail(r.output, 3000), stackTrace: buildOk ? undefined : tail(r.output, 9000) });
  } else if (scripts.build) {
    await add({ checkType: 'build_check', name: 'Build (npm run build)', status: 'not_tested', severity: 'info', category: 'Build', actualResult: 'Dependencies could not be installed, so the build was not run' });
  }

  // 6. tests
  if (!want('test')) {
    await notSelected('test_script', 'Project tests', 'Functional');
  } else if (installed && scripts.test && !/no test specified/i.test(scripts.test)) {
    await ctx.setStatus('running', 'Running project tests in sandbox (no network)…');
    await ctx.progress({ phase: 'executing', percent: 80, currentPage: 'npm test' });
    const r = await run('test', 'npm test --silent');
    stagesRun.push('test');
    const sum = parsers.testSummary(r.output);
    const ok = r.code === 0;
    await add({ checkType: 'test_script', name: `Project tests (${sum?.runner || 'npm test'})${sum ? `: ${sum.passed} passed, ${sum.failed} failed` : ''}`, status: ok ? 'passed' : 'failed', severity: ok ? 'info' : 'high',
      category: 'Functional', durationMs: r.durationMs, actualResult: ok ? tail(r.output, 1500) : undefined, errorMessage: ok ? undefined : (r.timedOut ? 'Test run timed out' : tail(r.output, 3000)),
      stackTrace: ok ? undefined : tail(r.output, 9000), rawData: sum || undefined });
  } else {
    await add({ checkType: 'test_script', name: 'Project tests', status: 'not_tested', severity: 'info', category: 'Functional', actualResult: !scripts.test ? 'No "test" script in package.json' : 'Dependencies not installed' });
  }

  // 7. Semgrep (opt-in; scanner image, project mounted read-only, project code never executed)
  if (process.env.LAB_ENABLE_SEMGREP === 'true' && want('semgrep')) {
    const img = process.env.LAB_SEMGREP_IMAGE || 'semgrep/semgrep';
    if (await imageExists(img)) {
      await ctx.progress({ phase: 'executing', percent: 85, currentPage: 'Semgrep' });
      const r = await runContainer({ ctx, name: name('semgrep'), workspace: extractDir, workdir: '/workspace', image: img, network: 'bridge', readOnlyMount: true, timeoutMs: STAGE_TIMEOUT.semgrep,
        command: `semgrep scan --config ${process.env.LAB_SEMGREP_CONFIG || 'p/javascript'} --json --metrics=off --quiet --exclude node_modules` });
      stagesRun.push('semgrep');
      try {
        const j = JSON.parse(r.output.slice(r.output.indexOf('{')));
        for (const f of (j.results || []).slice(0, 30)) {
          await add({ checkType: 'static_analysis', name: `Semgrep ${f.check_id.split('.').pop()}: ${f.extra?.message || ''}`.slice(0, 500), status: 'warning', severity: { ERROR: 'medium', WARNING: 'low' }[f.extra?.severity] || 'low',
            category: 'Security', sourceFile: f.path, sourceLine: f.start?.line, description: 'Security-relevant code pattern (static match, not a verified exploit)', errorMessage: f.extra?.lines?.slice(0, 500) });
        }
        if (!(j.results || []).length) await add({ checkType: 'static_analysis', name: 'Semgrep: no findings', status: 'passed', severity: 'info', category: 'Security' });
      } catch {
        await add({ checkType: 'static_analysis', name: 'Semgrep', status: 'blocked', severity: 'info', category: 'Security', errorMessage: tail(r.output, 1000) });
      }
    } else {
      await add({ checkType: 'static_analysis', name: 'Semgrep', status: 'not_tested', severity: 'info', category: 'Security', actualResult: `Image ${img} not present (docker pull ${img})` });
    }
  }

  // 8. Server apps (Express etc.): start in the sandbox on an internal-only network and browser-test them
  const { detectServerApp, testServerApp } = require('./serverAppTester');
  const server = detectServerApp(pkg, pkgDirHost);
  let serverTested = false;
  if (server.isServer) {
    if (!want('server')) {
      await notSelected('server_start', 'Server application testing', 'Build');
    } else if (!installed) {
      await add({ checkType: 'server_start', name: 'Server application testing', status: 'not_tested', severity: 'info', category: 'Build', actualResult: 'Dependencies are not installed, so the server cannot start' });
    } else {
      stagesRun.push('server');
      await ctx.log('info', `Detected a ${server.serverDep} server app — starting it with "${server.command}"`);
      const r = await testServerApp({ job, ctx, extractDir, workdir, command: server.command, add });
      serverTested = r.tested;
    }
  }

  // 9. browser-test the built frontend (static output served from the worker; Chromium runs the JS)
  const outDir = buildOk ? ['dist', 'build', 'out', 'public'].map((d) => path.join(pkgDirHost, d)).find((d) => fs.existsSync(path.join(d, 'index.html'))) : null;
  if (!want('browser')) {
    if (buildOk) await notSelected('page_load', 'Browser testing of built frontend', 'UI');
  } else if (serverTested) {
    // The running server already served (and was tested with) its frontend
  } else if (buildOk && outDir) {
    stagesRun.push('browser');
    const { testBuiltFrontend } = require('./builtAppTester');
    await testBuiltFrontend({ job, ctx, outDir });
  } else if (buildOk) {
    await add({ checkType: 'page_load', name: 'Browser testing of built app', status: 'not_tested', severity: 'info', category: 'UI', actualResult: 'Build output has no index.html (backend-only project or custom output dir)' });
  } else if (!server.isServer && scripts.start) {
    await add({ checkType: 'page_load', name: 'Browser testing of running app', status: 'not_tested', severity: 'info', category: 'UI',
      actualResult: 'The "start" script does not look like a server app (no Express/Koa/Fastify/Next… dependency) and there is no build output to serve' });
  }

  return { available: true, stagesRun, stages: [...selected] };
};

module.exports = { runSandboxPipeline, runContainer, parsers, relaxPermissions, imageExists, resolveStages, ZIP_STAGES };
