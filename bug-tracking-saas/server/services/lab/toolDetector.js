/**
 * Tool Installation & Detection Service for Testing Lab Advanced Tools.
 *
 * Inspects BOTH execution modes for each URL testing tool (k6, zap_baseline, newman):
 *   1. Docker execution: Docker daemon running AND the configured tool image is pulled locally.
 *   2. Native execution: Allowlisted host executable (or npm module for Newman) + runtime deps
 *      (e.g. Java for OWASP ZAP, Node/npm for Newman).
 *
 * Important safety rules:
 *   - Never assumes a tool is installed merely because Docker daemon is running.
 *   - Never executes arbitrary shell strings or auto-installs OS software.
 *   - Custom path overrides (`LAB_K6_PATH`, `LAB_ZAP_PATH`, `LAB_NEWMAN_PATH`, `LAB_JAVA_PATH`)
 *     are validated to exist on disk and match an allowlisted executable basename.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { isDockerAvailable } = require('../dockerSandboxService');
const { imageExists } = require('./sandboxService');

const IMAGES = {
  k6: process.env.LAB_K6_IMAGE || 'grafana/k6:0.54.0',
  zap_baseline: process.env.LAB_ZAP_IMAGE || 'ghcr.io/zaproxy/zaproxy:stable',
  newman: process.env.LAB_NEWMAN_IMAGE || 'postman/newman:6-alpine',
};

const CACHE_TTL_MS = 30 * 1000;
let cachedReport = { checkedAt: 0, data: null };

const EXEC_ALLOWLIST = {
  k6: /^k6(\.exe)?$/i,
  zap_baseline: /^(zap(\.bat|\.sh)?|zaproxy(\.exe)?)$/i,
  newman: /^newman(\.cmd|\.exe)?$/i,
  java: /^java(\.exe)?$/i,
  npm: /^npm(\.cmd)?$/i,
};

const defaultExecFile = (bin, args, opts = {}) =>
  new Promise((resolve) => {
    execFile(bin, args, { timeout: opts.timeout || 8000, windowsHide: true, ...opts }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? (err.code ?? 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), err });
    });
  });

/**
 * Resolve an executable safely from:
 *   1. Explicit env override (`envVar`), verified to match allowlist regex
 *   2. Standard OS install directories (`candidates`)
 *   3. System PATH via `where` (Windows) or `which` (POSIX)
 */
const resolveExecutable = async (kind, { envVar, candidates = [], pathNames = [] }, deps = {}) => {
  const fsApi = deps.fs || fs;
  const run = deps.execFile || defaultExecFile;
  const platform = deps.platform || process.platform;
  const pattern = EXEC_ALLOWLIST[kind];

  const isAllowedFile = (p) => {
    if (!p || typeof p !== 'string') return false;
    const base = path.basename(p.trim());
    if (pattern && !pattern.test(base)) return false;
    try {
      return fsApi.existsSync(p.trim()) && fsApi.statSync(p.trim()).isFile();
    } catch {
      return false;
    }
  };

  if (envVar && process.env[envVar]) {
    const raw = process.env[envVar].trim();
    if (isAllowedFile(raw)) return { path: path.resolve(raw), source: 'env' };
  }

  for (const c of candidates) {
    if (isAllowedFile(c)) return { path: path.resolve(c), source: 'standard_dir' };
  }

  const locator = platform === 'win32' ? 'where' : 'which';
  for (const name of pathNames) {
    const r = await run(locator, [name], { timeout: 5000 });
    if (r.ok && r.stdout.trim()) {
      const lines = r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      // On Windows `where newman` returns both `newman` (POSIX sh) and `newman.cmd`; prefer .exe/.cmd/.bat first.
      const sorted = platform === 'win32'
        ? [...lines].sort((a, b) => (/\.(exe|cmd|bat)$/i.test(b) ? 1 : 0) - (/\.(exe|cmd|bat)$/i.test(a) ? 1 : 0))
        : lines;
      for (const hit of sorted) {
        if (isAllowedFile(hit)) return { path: path.resolve(hit), source: 'system_path' };
      }
    }
  }
  return null;
};

/** Build exact Windows/Linux/macOS installation commands for missing tools. */
const buildInstallInstructions = (toolKey, platform = process.platform) => {
  const win = platform === 'win32';
  const mac = platform === 'darwin';
  if (toolKey === 'k6') {
    return {
      os: platform,
      summary: 'Install Grafana k6 natively or pull the official Docker image.',
      nativeCommands: win
        ? ['winget install k6 --source winget', 'choco install k6', 'scoop install k6']
        : mac
          ? ['brew install k6']
          : ['sudo gpg -k && curl -fsSL https://dl.k6.io/key.gpg | sudo gpg --dearmor -o /usr/share/keyrings/k6-archive-keyring.gpg', 'sudo apt-get update && sudo apt-get install -y k6'],
      dockerCommand: `docker pull ${IMAGES.k6}`,
      envOverride: 'LAB_K6_PATH',
      docsUrl: 'https://grafana.com/docs/k6/latest/set-up/install-k6/',
    };
  }
  if (toolKey === 'zap_baseline') {
    return {
      os: platform,
      summary: 'Install Java 11+ and OWASP ZAP natively, or pull the official ZAP Docker image.',
      nativeCommands: win
        ? ['winget install EclipseAdoptium.Temurin.17.JDK', 'winget install zaproxy.zap', 'choco install zap']
        : mac
          ? ['brew install --cask zap']
          : ['sudo apt-get install -y default-jre', 'Download ZAP Linux archive from https://www.zaproxy.org/download/ and set LAB_ZAP_PATH=/path/to/zap.sh'],
      dockerCommand: `docker pull ${IMAGES.zap_baseline}`,
      envOverride: 'LAB_ZAP_PATH',
      docsUrl: 'https://www.zaproxy.org/download/',
    };
  }
  return {
    os: platform,
    summary: 'Install Newman via npm in the worker/server package or globally, or pull the Newman Docker image.',
    nativeCommands: ['npm install newman --prefix bug-tracking-saas/server', 'npm install -g newman'],
    dockerCommand: `docker pull ${IMAGES.newman}`,
    envOverride: 'LAB_NEWMAN_PATH',
    docsUrl: 'https://learning.postman.com/docs/collections/using-newman-cli/installing-running-newman/',
  };
};

const runVersionCmd = async (bin, args, regex, execFn = defaultExecFile, platform = process.platform) => {
  if (!bin) return null;
  let cmd = bin;
  let finalArgs = args;
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) {
    // Pass via cmd /c with explicit quotes on spaced executable path cleanly
    cmd = process.env.ComSpec || 'cmd.exe';
    finalArgs = ['/d', '/c', bin, ...args];
  }
  const r = await execFn(cmd, finalArgs, { timeout: 10000 });
  const text = `${r.stdout}\n${r.stderr}`;
  const m = text.match(regex);
  return m ? m[1] : null;
};

const detectRuntimes = async (deps = {}) => {
  const execFn = deps.execFile || defaultExecFile;
  const platform = deps.platform || process.platform;
  const fsApi = deps.fs || fs;

  const node = {
    available: true,
    version: (deps.nodeVersion || process.version).replace(/^v/i, ''),
    path: process.execPath,
  };

  const npmHit = await resolveExecutable('npm', {
    candidates: platform === 'win32'
      ? [path.join(path.dirname(process.execPath), 'npm.cmd')]
      : [path.join(path.dirname(process.execPath), 'npm')],
    pathNames: platform === 'win32' ? ['npm.cmd', 'npm'] : ['npm'],
  }, deps);
  // Prefer direct npm-cli.js with node.exe on Windows to avoid cmd.exe quoting quirks with "Program Files"
  const npmCliJs = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  let npmVersion = null;
  if (!deps.execFile && fsApi.existsSync(npmCliJs)) {
    npmVersion = await runVersionCmd(process.execPath, [npmCliJs, '--version'], /(\d+\.\d+\.\d+)/, execFn, platform);
  }
  if (!npmVersion && npmHit) {
    npmVersion = await runVersionCmd(npmHit.path, ['--version'], /(\d+\.\d+\.\d+)/, execFn, platform);
  }
  const npm = {
    available: Boolean((npmHit || fsApi.existsSync(npmCliJs)) && npmVersion),
    version: npmVersion,
    path: npmHit?.path || (fsApi.existsSync(npmCliJs) ? npmCliJs : null),
  };

  const javaCandidates = [
    process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', platform === 'win32' ? 'java.exe' : 'java') : null,
    ...(platform === 'win32'
      ? [
          'C:\\Program Files\\Common Files\\Oracle\\Java\\javapath\\java.exe',
          'C:\\Program Files\\Eclipse Adoptium\\jdk-17\\bin\\java.exe',
          'C:\\Program Files\\Java\\jdk-17\\bin\\java.exe',
        ]
      : ['/usr/bin/java', '/usr/local/bin/java', '/opt/homebrew/opt/openjdk/bin/java']),
  ].filter(Boolean);
  const javaHit = await resolveExecutable('java', { envVar: 'LAB_JAVA_PATH', candidates: javaCandidates, pathNames: ['java'] }, deps);
  const javaVersion = javaHit ? await runVersionCmd(javaHit.path, ['-version'], /version\s+"?([0-9._+-]+)"?/i, execFn, platform) : null;
  const java = {
    available: Boolean(javaHit),
    version: javaVersion,
    path: javaHit?.path || null,
  };

  // Look inside standard Windows Program Files JDK directories dynamically when JAVA_HOME isn't set
  if (!java.available && platform === 'win32') {
    for (const rootDir of ['C:\\Program Files\\Eclipse Adoptium', 'C:\\Program Files\\Java', 'C:\\Program Files\\Microsoft']) {
      try {
        if (!fsApi.existsSync(rootDir)) continue;
        for (const sub of fsApi.readdirSync(rootDir)) {
          const cand = path.join(rootDir, sub, 'bin', 'java.exe');
          if (fsApi.existsSync(cand)) {
            java.path = cand;
            java.available = true;
            java.version = await runVersionCmd(cand, ['-version'], /version\s+"?([0-9._+-]+)"?/i, execFn, platform);
            break;
          }
        }
        if (java.available) break;
      } catch { /* ignore unreadable dirs */ }
    }
  }

  return { node, npm, java };
};

const detectK6 = async ({ docker, dockerImageFn, platform, deps }) => {
  const execFn = deps.execFile || defaultExecFile;
  const localApp = process.env.LOCALAPPDATA || '';
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const candidates = platform === 'win32'
    ? [
        'C:\\Program Files\\k6\\k6.exe',
        'C:\\ProgramData\\chocolatey\\bin\\k6.exe',
        home ? path.join(home, 'scoop', 'shims', 'k6.exe') : null,
        localApp ? path.join(localApp, 'Microsoft', 'WinGet', 'Links', 'k6.exe') : null,
      ].filter(Boolean)
    : ['/usr/local/bin/k6', '/usr/bin/k6', '/opt/homebrew/bin/k6'];

  const hit = await resolveExecutable('k6', { envVar: 'LAB_K6_PATH', candidates, pathNames: ['k6'] }, deps);
  const version = hit ? await runVersionCmd(hit.path, ['version'], /k6(?:\.exe)?\s+v?([0-9]+\.[0-9]+\.[0-9]+)/i, execFn, platform) : null;
  const dockerImagePresent = docker ? await dockerImageFn(IMAGES.k6) : false;

  return {
    key: 'k6',
    name: 'k6 Load Test',
    image: IMAGES.k6,
    docker,
    dockerAvailable: docker,
    dockerImagePresent,
    nativeInstalled: Boolean(hit),
    nativeReady: Boolean(hit),
    nativePath: hit?.path || null,
    nativeSource: hit?.source || null,
    version,
    requirements: {},
  };
};

const detectZap = async ({ docker, dockerImageFn, runtimes, platform, deps }) => {
  const fsApi = deps.fs || fs;
  const localApp = process.env.LOCALAPPDATA || '';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const candidates = platform === 'win32'
    ? [
        path.join(pf, 'ZAP', 'Zed Attack Proxy', 'zap.bat'),
        path.join(pf86, 'ZAP', 'Zed Attack Proxy', 'zap.bat'),
        path.join(pf, 'OWASP', 'Zed Attack Proxy', 'zap.bat'),
        path.join(pf86, 'OWASP', 'Zed Attack Proxy', 'zap.bat'),
        localApp ? path.join(localApp, 'Programs', 'ZAP', 'zap.bat') : null,
        'C:\\ProgramData\\chocolatey\\bin\\zap.bat',
      ].filter(Boolean)
    : [
        '/usr/share/zaproxy/zap.sh',
        '/opt/zaproxy/zap.sh',
        '/usr/local/bin/zap.sh',
        '/usr/bin/zaproxy',
        '/Applications/ZAP.app/Contents/Java/zap.sh',
      ];

  const hit = await resolveExecutable('zap_baseline', {
    envVar: 'LAB_ZAP_PATH',
    candidates,
    pathNames: platform === 'win32' ? ['zap.bat', 'zaproxy'] : ['zap.sh', 'zaproxy'],
  }, deps);

  // Extract ZAP version safely from adjacent lib/zap-*.jar or VERSION file (faster & safer than booting JVM)
  let version = null;
  if (hit) {
    try {
      const zapDir = path.dirname(hit.path);
      const files = fsApi.existsSync(zapDir) ? fsApi.readdirSync(zapDir) : [];
      const jar = files.find((f) => /^zap-(\d+\.\d+\.\d+)\.jar$/i.test(f));
      if (jar) version = jar.match(/^zap-(\d+\.\d+\.\d+)\.jar$/i)[1];
      if (!version && fsApi.existsSync(path.join(zapDir, 'lib'))) {
        const libs = fsApi.readdirSync(path.join(zapDir, 'lib'));
        const libJar = libs.find((f) => /^zap-core-(\d+\.\d+\.\d+)\.jar$/i.test(f));
        if (libJar) version = libJar.match(/^zap-core-(\d+\.\d+\.\d+)\.jar$/i)[1];
      }
    } catch { /* ignore */ }
  }

  const dockerImagePresent = docker ? await dockerImageFn(IMAGES.zap_baseline) : false;
  const javaOk = Boolean(runtimes.java?.available);
  const nativeInstalled = Boolean(hit);
  const nativeReady = nativeInstalled && javaOk;

  return {
    key: 'zap_baseline',
    name: 'OWASP ZAP Baseline',
    image: IMAGES.zap_baseline,
    docker,
    dockerAvailable: docker,
    dockerImagePresent,
    nativeInstalled,
    nativeReady,
    nativePath: hit?.path || null,
    nativeSource: hit?.source || null,
    version,
    requirements: { java: runtimes.java },
    missingRequirement: nativeInstalled && !javaOk ? 'Java 11+ runtime (JAVA_HOME / java) is required to run OWASP ZAP natively' : null,
  };
};

const detectNewman = async ({ docker, dockerImageFn, runtimes, platform, deps }) => {
  const execFn = deps.execFile || defaultExecFile;
  const fsApi = deps.fs || fs;
  const resolvePkg = deps.resolveNewmanPkg || (() => {
    try {
      const pkgPath = require.resolve('newman/package.json');
      const pkg = JSON.parse(fsApi.readFileSync(pkgPath, 'utf8'));
      const binCand = path.resolve(path.dirname(pkgPath), '..', '.bin', platform === 'win32' ? 'newman.cmd' : 'newman');
      return {
        version: pkg.version,
        modulePath: path.dirname(pkgPath),
        binPath: fsApi.existsSync(binCand) ? binCand : pkgPath,
      };
    } catch {
      return null;
    }
  });

  const localPkg = resolvePkg();
  let cliHit = null;
  if (!localPkg) {
    const localBin = path.resolve(__dirname, '..', '..', 'node_modules', '.bin', platform === 'win32' ? 'newman.cmd' : 'newman');
    cliHit = await resolveExecutable('newman', {
      envVar: 'LAB_NEWMAN_PATH',
      candidates: [localBin],
      pathNames: platform === 'win32' ? ['newman.cmd', 'newman'] : ['newman'],
    }, deps);
  }

  let version = localPkg?.version || null;
  if (!version && cliHit) {
    version = await runVersionCmd(cliHit.path, ['--version'], /(\d+\.\d+\.\d+)/, execFn, platform);
  }

  const nativePath = localPkg ? localPkg.modulePath : (cliHit?.path || null);
  const nativeInstalled = Boolean(localPkg || cliHit);
  const nativeReady = nativeInstalled && Boolean(runtimes.node?.available);
  const dockerImagePresent = docker ? await dockerImageFn(IMAGES.newman) : false;

  return {
    key: 'newman',
    name: 'Postman / Newman',
    image: IMAGES.newman,
    docker,
    dockerAvailable: docker,
    dockerImagePresent,
    nativeInstalled,
    nativeReady,
    nativeMode: localPkg ? 'npm_module' : cliHit ? 'cli' : null,
    nativePath,
    nativeSource: localPkg ? 'local_npm' : (cliHit?.source || null),
    version,
    requirements: { node: runtimes.node, npm: runtimes.npm },
  };
};

const finalizeToolStatus = (raw, { platform, checkedAt, preferDocker }) => {
  const dockerReady = Boolean(raw.docker && raw.dockerImagePresent);
  const nativeReady = Boolean(raw.nativeReady);
  let executionMode = 'unavailable';
  if (preferDocker && dockerReady) executionMode = 'docker';
  else if (nativeReady) executionMode = 'native';
  else if (dockerReady) executionMode = 'docker';

  const availableModes = [];
  if (dockerReady) availableModes.push('docker');
  if (nativeReady) availableModes.push('native');

  const available = executionMode !== 'unavailable';
  const installed = Boolean(raw.nativeInstalled || dockerReady);

  let status;
  if (available) status = 'available';
  else if (raw.nativeInstalled && raw.missingRequirement) status = 'configuration_required';
  else if (!raw.docker) status = 'docker_unavailable';
  else status = 'not_installed';

  const executablePath = executionMode === 'docker'
    ? `docker://${raw.image}`
    : (raw.nativePath || null);

  const executionMethodLabel = executionMode === 'docker'
    ? 'Docker'
    : executionMode === 'native'
      ? (platform === 'win32' ? 'Native Windows' : platform === 'darwin' ? 'Native macOS' : 'Native Linux')
      : 'Unavailable';

  return {
    ...raw,
    installed,
    available,
    executionMode,
    executionMethodLabel,
    availableModes,
    status,
    executablePath,
    lastCheckedAt: checkedAt,
    installInstructions: buildInstallInstructions(raw.key, platform),
  };
};

/**
 * Detect availability of all Testing Lab external tools & host runtimes.
 * @param {{ refresh?: boolean, preferDocker?: boolean, deps?: object }} opts
 */
const detectTools = async (opts = {}) => {
  const refresh = Boolean(opts.refresh);
  const hasDepsOverride = Boolean(opts.deps);
  if (!refresh && !hasDepsOverride && cachedReport.data && (Date.now() - cachedReport.checkedAt) < CACHE_TTL_MS) {
    return cachedReport.data;
  }

  const deps = opts.deps || {};
  const platform = deps.platform || process.platform;
  const preferDocker = opts.preferDocker ?? ((process.env.LAB_PREFER_DOCKER || 'true').toLowerCase() !== 'false');
  const dockerCheckFn = deps.isDockerAvailable || isDockerAvailable;

  const [docker, runtimes] = await Promise.all([
    dockerCheckFn(refresh),
    detectRuntimes(deps),
  ]);

  let dockerImageFn = deps.imageExists;
  if (!dockerImageFn) {
    if (!docker) {
      dockerImageFn = async () => false;
    } else {
      // Batch-query all local Docker images in a single CLI call instead of 3 separate `docker image inspect` processes
      const { DOCKER_BIN } = require('../dockerSandboxService');
      const r = await defaultExecFile(DOCKER_BIN, ['images', '--format', '{{.Repository}}:{{.Tag}}'], { timeout: 8000 });
      const tagSet = r.ok ? new Set(r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) : null;
      dockerImageFn = async (img) => (tagSet ? tagSet.has(img) || tagSet.has(`${img}:latest`) : imageExists(img));
    }
  }

  const checkedAt = new Date().toISOString();
  const [k6Raw, zapRaw, newmanRaw] = await Promise.all([
    detectK6({ docker, dockerImageFn, platform, deps }),
    detectZap({ docker, dockerImageFn, runtimes, platform, deps }),
    detectNewman({ docker, dockerImageFn, runtimes, platform, deps }),
  ]);

  const tools = {
    k6: finalizeToolStatus(k6Raw, { platform, checkedAt, preferDocker }),
    zap_baseline: finalizeToolStatus(zapRaw, { platform, checkedAt, preferDocker }),
    newman: finalizeToolStatus(newmanRaw, { platform, checkedAt, preferDocker }),
  };

  const result = {
    os: platform,
    arch: deps.arch || process.arch,
    preferDocker,
    docker,
    runtimes,
    lastCheckedAt: checkedAt,
    tools,
  };

  if (!hasDepsOverride) {
    cachedReport = { checkedAt: Date.now(), data: result };
  }
  return result;
};

const resetToolCache = () => { cachedReport = { checkedAt: 0, data: null }; };

module.exports = {
  IMAGES,
  EXEC_ALLOWLIST,
  detectTools,
  resetToolCache,
  resolveExecutable,
  buildInstallInstructions,
  _internal: { detectRuntimes, detectK6, detectZap, detectNewman, finalizeToolStatus, runVersionCmd },
};
