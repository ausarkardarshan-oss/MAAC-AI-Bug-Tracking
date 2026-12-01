/**
 * Isolated Docker Sandbox Runner for ZIP Project Testing
 *
 * Checks whether Docker is installed and running on the host.
 * Never executes uploaded code directly on the host machine.
 * When Docker is available, runs tests inside an isolated container
 * (--network=none, memory/CPU/PID limits, dropped capabilities).
 */

const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const logger = require('../utils/logger');

const resolveDockerBin = () => {
  if (process.env.DOCKER_BIN) return process.env.DOCKER_BIN;
  const candidates = [
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DockerDesktop', 'resources', 'bin', 'docker.exe'),
    'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return 'docker';
};

const DOCKER_BIN = resolveDockerBin();
const SANDBOX_IMAGE = process.env.LAB_SANDBOX_IMAGE || 'node:20-alpine';
const EXEC_TIMEOUT_MS = 60000;

let cachedCheck = { checkedAt: 0, available: false };

const resetDockerCache = () => { cachedCheck = { checkedAt: 0, available: false }; };

/**
 * Check if Docker CLI and daemon are available.
 * Positive checks are cached for 30s; negative checks only for 3s.
 */
const isDockerAvailable = (forceRefresh = false) => {
  const now = Date.now();
  const ttl = cachedCheck.available ? 30000 : 3000;
  if (!forceRefresh && now - cachedCheck.checkedAt < ttl) {
    return Promise.resolve(cachedCheck.available);
  }

  return new Promise((resolve) => {
    execFile(DOCKER_BIN, ['info', '--format', '{{.ServerVersion}}'], { timeout: 10000 }, (err, stdout) => {
      const available = !err && Boolean((stdout || '').trim());
      cachedCheck = { checkedAt: Date.now(), available };
      resolve(available);
    });
  });
};

/**
 * Extract a readable failure line from container output without exposing host CLI paths.
 */
const summarizeSandboxFailure = (err, output) => {
  if (err.killed) return 'Sandbox execution timed out after 60s';
  const lines = (output || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errorLine = lines.find((l) =>
    /^(error:|not ok |AssertionError|TypeError|SyntaxError|ReferenceError|FAIL )/i.test(l)
  );
  if (errorLine) return errorLine.slice(0, 300);
  const exitCode = typeof err.code === 'number' ? err.code : 1;
  return `Test suite exited with code ${exitCode}`;
};

/**
 * Run project tests inside a locked-down Docker container.
 * Uses --network=none so untrusted code cannot make outbound requests or reach LAN/metadata IPs.
 */
const runInDockerSandbox = (extractDir, testScript, packageDir) => {
  return new Promise((resolve) => {
    const absDir = path.resolve(extractDir);
    const relSubdir = packageDir
      ? path.relative(absDir, path.resolve(packageDir)).replace(/\\/g, '/')
      : '';
    const containerWorkDir = relSubdir && !relSubdir.startsWith('..') ? `/workspace/${relSubdir}` : '/workspace';

    const args = [
      'run',
      '--rm',
      '--network=none',
      '--cpus=1',
      '--memory=512m',
      '--pids-limit=64',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '-e',
      'CI=true',
      '-v',
      `${absDir}:/workspace`,
      '-w',
      containerWorkDir,
      SANDBOX_IMAGE,
      'sh',
      '-c',
      testScript ? 'npm test' : 'node -v',
    ];

    const startMs = Date.now();
    execFile(DOCKER_BIN, args, { timeout: EXEC_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const durationMs = Date.now() - startMs;
      const output = [stdout, stderr].filter(Boolean).join('\n').slice(0, 4000);
      if (err) {
        logger.warn(`Docker sandbox execution failed (exit ${err.code || 'unknown'})`);
        return resolve({
          executed: true,
          passed: false,
          durationMs,
          output,
          errorMessage: summarizeSandboxFailure(err, output),
        });
      }
      return resolve({
        executed: true,
        passed: true,
        durationMs,
        output,
      });
    });
  });
};

module.exports = {
  isDockerAvailable,
  resetDockerCache,
  runInDockerSandbox,
  DOCKER_BIN,
};

