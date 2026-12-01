/**
 * Allure HTML report for a Testing Lab job.
 *
 * Every TestingCheck becomes an Allure result (status, severity, steps, expected/actual, error + stack,
 * console/network evidence, screenshot attachment), grouped Target → Category → Page/module. The Allure
 * CLI (allure-commandline, needs Java) renders it as ONE self-contained HTML file, stored as a private
 * artifact and served only through the org-scoped API. Generated on demand and cached until the job changes.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { TestingJob, TestingCheck, TestingArtifact } = require('../../models/TestingLab');
const { saveArtifact, artifactPath } = require('./artifactStore');

const MAX_ATTACHMENTS = parseInt(process.env.LAB_ALLURE_MAX_SCREENSHOTS, 10) || 150;
const MAX_CHECKS = 5000;
const GEN_TIMEOUT_MS = 180000;

const STATUS = { passed: 'passed', failed: 'failed', warning: 'broken', blocked: 'unknown', needs_review: 'unknown', skipped: 'skipped', not_tested: 'skipped' };
const SEVERITY = { critical: 'blocker', high: 'critical', medium: 'normal', low: 'minor', info: 'trivial' };

// The Allure CLI from the allure-commandline package: its jars are run directly with Java (no shell, no .cmd).
const ALLURE_HOME = process.env.ALLURE_HOME || path.join(__dirname, '..', '..', 'node_modules', 'allure-commandline', 'dist');
const cliInstalled = () => fs.existsSync(path.join(ALLURE_HOME, 'lib')) && fs.readdirSync(path.join(ALLURE_HOME, 'lib')).some((f) => /^allure-commandline-.*\.jar$/.test(f));

const javaExeIn = (home) => home && path.join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
let javaCache;
/**
 * Java executable for Allure: a VALID $JAVA_HOME (machines often carry a stale one), else whatever `java`
 * on PATH reports as its home. Returns null when Java is missing.
 */
const resolveJava = () => new Promise((resolve) => {
  const envExe = javaExeIn(process.env.JAVA_HOME);
  if (envExe && fs.existsSync(envExe)) return resolve(envExe);
  if (javaCache !== undefined) return resolve(javaCache);
  execFile('java', ['-XshowSettings:properties', '-version'], { timeout: 20000, windowsHide: true }, (err, stdout, stderr) => {
    const m = String(stderr || stdout || '').match(/java\.home\s*=\s*(.+)/);
    const exe = m && javaExeIn(m[1].trim());
    javaCache = exe && fs.existsSync(exe) ? exe : null;
    resolve(javaCache);
  });
});

/** Is report generation possible on this host? */
const allureStatus = async () => {
  const java = await resolveJava();
  const cli = cliInstalled();
  return { available: Boolean(java && cli), java: Boolean(java), cli };
};

const md = (s) => String(s ?? '').replace(/[<>]/g, (c) => (c === '<' ? '&lt;' : '&gt;'));

/** Build the allure-results JSON for one check. Exported for tests. */
const toAllureResult = (c, job, attachment) => {
  const start = new Date(c.createdAt || Date.now()).getTime();
  const status = STATUS[c.status] || 'unknown';
  const descLines = [];
  if (c.description) descLines.push(md(c.description), '');
  if (c.url) descLines.push(`**Page:** ${md(c.url)}`);
  if (c.viewport) descLines.push(`**Viewport:** ${c.viewport}`);
  if (c.expectedResult) descLines.push(`**Expected:** ${md(c.expectedResult)}`);
  if (c.actualResult) descLines.push(`**Actual:** ${md(c.actualResult)}`);
  if (c.sourceFile) descLines.push(`**Source:** ${md(c.sourceFile)}${c.sourceLine ? `:${c.sourceLine}` : ''}`);
  if (c.networkErrors?.length) descLines.push('', '**Network errors:**', ...c.networkErrors.slice(0, 10).map((n) => `- ${md(n)}`));
  if (c.consoleLogs?.length) descLines.push('', '**Console:**', ...c.consoleLogs.slice(0, 10).map((n) => `- ${md(n)}`));
  if (c.aiAnalysis?.explanation) descLines.push('', `**AI suggestion (unverified):** ${md(c.aiAnalysis.explanation)}${c.aiAnalysis.suggestedFix ? ` — Fix: ${md(c.aiAnalysis.suggestedFix)}` : ''}`);
  const target = job.targetUrl || job.projectDisplayName || job.zipFileName || 'Testing Lab job';
  const labels = [
    { name: 'parentSuite', value: String(target).slice(0, 200) },
    { name: 'suite', value: c.category || 'General' },
    { name: 'subSuite', value: c.module || (c.url ? (() => { try { return new URL(c.url).pathname; } catch { return c.url; } })() : c.checkType) },
    { name: 'feature', value: c.checkType },
    { name: 'severity', value: SEVERITY[c.severity] || 'normal' },
    { name: 'framework', value: 'MAAC Testing Lab' },
  ];
  if (c.viewport) labels.push({ name: 'tag', value: c.viewport });
  if (c.origin) labels.push({ name: 'tag', value: c.origin === 'ai' ? 'ai-generated' : 'rule-based' });
  const steps = (c.steps || []).map((s, i, arr) => ({
    name: String(s).slice(0, 500), status: i === arr.length - 1 ? status : 'passed', stage: 'finished', start, stop: start,
  }));
  return {
    uuid: crypto.randomUUID(),
    historyId: crypto.createHash('sha1').update(`${job.project}|${c.checkType}|${c.name}|${c.url || ''}|${c.viewport || ''}`).digest('hex'),
    testCaseId: crypto.createHash('sha1').update(`${c.checkType}|${c.name}`).digest('hex'),
    name: String(c.name).slice(0, 500),
    fullName: `${c.category || 'General'} › ${c.name}`.slice(0, 700),
    status,
    statusDetails: (c.errorMessage || c.stackTrace || ['failed', 'broken'].includes(status))
      ? { message: String(c.errorMessage || c.actualResult || '').slice(0, 5000), trace: c.stackTrace ? String(c.stackTrace).slice(0, 10000) : undefined }
      : undefined,
    stage: 'finished',
    descriptionHtml: undefined,
    description: descLines.join('\n'),
    steps,
    labels,
    links: c.url ? [{ name: 'Open page', url: c.url, type: 'link' }] : [],
    parameters: c.viewport ? [{ name: 'viewport', value: c.viewport }] : [],
    attachments: attachment ? [attachment] : [],
    start,
    stop: start + Math.max(0, Number(c.durationMs) || 0),
  };
};

/**
 * Keep the report working inside a sandboxed iframe (opaque origin, where localStorage throws):
 * swap in an in-memory Storage before Allure's scripts run. Exported for tests.
 */
const STORAGE_SHIM = '<script>(function(){function m(){var s={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(s,k)?s[k]:null},setItem:function(k,v){s[k]=String(v)},removeItem:function(k){delete s[k]},clear:function(){s={}},key:function(i){return Object.keys(s)[i]||null},get length(){return Object.keys(s).length}}}["localStorage","sessionStorage"].forEach(function(n){try{window[n].getItem("x")}catch(e){try{Object.defineProperty(window,n,{value:m(),configurable:true})}catch(_){}}})})();</script>';
const injectShim = (html) => (html.includes('<head>') ? html.replace('<head>', `<head>${STORAGE_SHIM}`) : STORAGE_SHIM + html);

const runAllure = async (resultsDir, outDir, name) => {
  const java = await resolveJava();
  if (!java) throw Object.assign(new Error('Java is not installed on the server (the Allure CLI needs Java 8+). Install a JDK/JRE.'), { code: 'ALLURE_UNAVAILABLE' });
  if (!cliInstalled()) throw Object.assign(new Error('Allure CLI not installed on the server (npm install allure-commandline in server/).'), { code: 'ALLURE_UNAVAILABLE' });
  const classpath = [path.join(ALLURE_HOME, 'lib', '*'), path.join(ALLURE_HOME, 'lib', 'config')].join(path.delimiter);
  const heap = (process.env.LAB_ALLURE_JAVA_OPTS || '-Xmx384m').split(/\s+/).filter((o) => /^-X[a-z]+\d+[kmg]?$/i.test(o));
  const args = [...heap, '-classpath', classpath, 'io.qameta.allure.CommandLine', 'generate', resultsDir, '--single-file', '--clean', '-o', outDir, '--name', name];
  // APP_HOME tells the CLI where its config + plugins live (what the allure launcher script normally sets)
  const env = { ...process.env, APP_HOME: ALLURE_HOME };
  await new Promise((resolve, reject) => {
    execFile(java, args, { timeout: GEN_TIMEOUT_MS, windowsHide: true, env, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = `${stderr || stdout || err.message}`.trim();
        return reject(Object.assign(new Error(`Allure generation failed: ${msg.slice(-800)}`), { code: 'ALLURE_FAILED' }));
      }
      resolve();
    });
  });
  const file = path.join(outDir, 'index.html');
  if (!fs.existsSync(file)) throw Object.assign(new Error('Allure produced no index.html'), { code: 'ALLURE_FAILED' });
  return file;
};

const inflight = new Map();

/**
 * Generate (or regenerate) the Allure report for a job. Returns the TestingArtifact.
 * Concurrent calls for the same job share one generation.
 */
const generateAllureReport = (jobId, orgId) => {
  const key = String(jobId);
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    const job = await TestingJob.findOne({ _id: jobId, organization: orgId }).lean();
    if (!job) throw Object.assign(new Error('Job not found'), { code: 'NOT_FOUND' });
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'maac-allure-'));
    const resultsDir = path.join(tmp, 'results');
    const outDir = path.join(tmp, 'report');
    await fs.promises.mkdir(resultsDir, { recursive: true });
    try {
      const checks = await TestingCheck.find({ job: job._id, organization: orgId }).sort({ createdAt: 1 }).limit(MAX_CHECKS).lean();
      // Screenshots: failed/warning checks first, then the rest, up to the cap
      const shotIds = [...new Set(checks
        .filter((c) => c.screenshotArtifact)
        .sort((a, b) => (['failed', 'warning'].includes(b.status) ? 1 : 0) - (['failed', 'warning'].includes(a.status) ? 1 : 0))
        .map((c) => String(c.screenshotArtifact)))].slice(0, MAX_ATTACHMENTS);
      const arts = await TestingArtifact.find({ _id: { $in: shotIds }, organization: orgId }).lean();
      const artById = new Map(arts.map((a) => [String(a._id), a]));
      const copied = new Map();
      for (const c of checks) {
        let attachment = null;
        const aid = c.screenshotArtifact && String(c.screenshotArtifact);
        if (aid && artById.has(aid)) {
          if (!copied.has(aid)) {
            const art = artById.get(aid);
            const src = artifactPath(art);
            const ext = (art.mimeType || '').includes('png') ? 'png' : 'jpg';
            const dest = `${crypto.randomUUID()}-attachment.${ext}`;
            try { await fs.promises.copyFile(src, path.join(resultsDir, dest)); copied.set(aid, { name: art.artifactType === 'visual_diff' ? 'Visual diff' : 'Screenshot', source: dest, type: art.mimeType || 'image/png' }); } catch { copied.set(aid, null); }
          }
          attachment = copied.get(aid);
        }
        const r = toAllureResult(c, job, attachment);
        await fs.promises.writeFile(path.join(resultsDir, `${r.uuid}-result.json`), JSON.stringify(r));
      }
      const target = job.targetUrl || job.projectDisplayName || job.zipFileName || '';
      const props = {
        'Job.ID': String(job._id), 'Job.Type': job.jobType, Target: target, Browser: job.browser || 'chromium',
        Environment: job.targetEnvironment || '', Status: job.status, 'Pass.Rate': `${job.passRate ?? 0}%`,
        Started: job.startedAt ? new Date(job.startedAt).toISOString() : '', Completed: job.completedAt ? new Date(job.completedAt).toISOString() : '',
        ...(job.config?.stages?.length ? { Stages: job.config.stages.join(',') } : {}),
      };
      await fs.promises.writeFile(path.join(resultsDir, 'environment.properties'),
        Object.entries(props).map(([k, v]) => `${k}=${String(v).replace(/[\r\n]/g, ' ')}`).join('\n'));
      await fs.promises.writeFile(path.join(resultsDir, 'executor.json'), JSON.stringify({ name: 'MAAC AI Testing Lab', type: 'maac', buildName: `Job ${job._id}`, reportName: `Testing Lab — ${target}`.slice(0, 200) }));
      await fs.promises.writeFile(path.join(resultsDir, 'categories.json'), JSON.stringify([
        { name: 'Visual changes', matchedStatuses: ['broken', 'failed'], messageRegex: '.*(px differ|size changed|→).*' },
        { name: 'Server / build problems', matchedStatuses: ['failed', 'broken'], traceRegex: '[\\s\\S]*' },
        { name: 'Product defects', matchedStatuses: ['failed'] },
        { name: 'Warnings', matchedStatuses: ['broken'] },
        { name: 'Could not run', matchedStatuses: ['unknown'] },
      ]));

      const name = `Testing Lab - ${String(target).replace(/[^\w .:/-]/g, '').slice(0, 80) || job._id}`;
      const file = await runAllure(resultsDir, outDir, name);
      const html = injectShim(await fs.promises.readFile(file, 'utf8'));
      const art = await saveArtifact({ orgId, jobId: String(job._id), projectId: job.project, type: 'allure_report', ext: 'html', buffer: Buffer.from(html, 'utf8'), description: `Allure report (${checks.length} checks)` });
      const old = job.allureReport?.artifact;
      await TestingJob.updateOne({ _id: job._id }, { $set: { allureReport: { artifact: art._id, generatedAt: new Date() } } });
      if (old) {
        const prev = await TestingArtifact.findOneAndDelete({ _id: old, organization: orgId, artifactType: 'allure_report' }).lean();
        if (prev) fs.promises.unlink(artifactPath(prev)).catch(() => {});
      }
      return art;
    } catch (e) {
      await TestingJob.updateOne({ _id: job._id }, { $set: { 'allureReport.error': String(e.message).slice(0, 2000) } }).catch(() => {});
      throw e;
    } finally {
      fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  })();
  inflight.set(key, p);
  p.finally(() => inflight.delete(key)).catch(() => {});
  return p;
};

/** The cached report is stale if the job finished (or was re-finalised) after it was generated. */
const isStale = (job) => !job.allureReport?.artifact || !job.allureReport.generatedAt
  || (job.completedAt && new Date(job.completedAt) > new Date(job.allureReport.generatedAt));

module.exports = { generateAllureReport, allureStatus, toAllureResult, injectShim, isStale, STATUS, SEVERITY };
