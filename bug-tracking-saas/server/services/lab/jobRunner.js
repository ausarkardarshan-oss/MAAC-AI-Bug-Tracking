/**
 * Job runner: executes one claimed TestingJob inside the worker process and finalises it.
 * All totals/coverage are computed from persisted TestingCheck/TestingPage records — never estimated.
 */
const mongoose = require('mongoose');
const { TestingJob, TestingCheck, TestingPage } = require('../../models/TestingLab');
const { TestRun, TestCase } = require('../../models/Testing');
const Notification = require('../../models/Notification');
const logger = require('../../utils/logger');
const ai = require('./ai/aiService');
const { createJobContext } = require('./jobContext');
const { heartbeat, HEARTBEAT_MS } = require('./jobQueue');

/** Aggregate real results for a job. */
const computeTotals = async (jobId) => {
  const id = new mongoose.Types.ObjectId(String(jobId));
  const [byStatus, pageAgg, aiCases, executedCases] = await Promise.all([
    TestingCheck.aggregate([{ $match: { job: id } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    TestingPage.aggregate([{ $match: { job: id } }, {
      $group: {
        _id: null, pages: { $sum: 1 },
        tested: { $sum: { $cond: [{ $in: ['$status', ['tested', 'failed']] }, 1, 0] } },
        elements: { $sum: '$counts.elements' }, elementsTested: { $sum: '$counts.elementsTested' },
      },
    }]),
    TestCase.countDocuments({ labJob: id }),
    TestingCheck.countDocuments({ job: id, checkType: 'ai_scenario', status: { $ne: 'not_tested' } }),
  ]);
  const s = Object.fromEntries(byStatus.map((b) => [b._id, b.n]));
  const passed = s.passed || 0;
  const failed = s.failed || 0;
  const warning = s.warning || 0;
  const blocked = s.blocked || 0;
  const needsReview = s.needs_review || 0;
  const notTested = (s.not_tested || 0) + (s.skipped || 0);
  const judged = passed + failed + warning;
  const p = pageAgg[0] || { pages: 0, tested: 0, elements: 0, elementsTested: 0 };
  return {
    totalTests: passed + failed + warning + blocked + needsReview,
    passedTests: passed,
    failedTests: failed + warning,
    blockedTests: blocked,
    skippedTests: notTested,
    needsReview,
    passRate: judged ? Math.round((passed / judged) * 100) : 0,
    coverage: {
      pages: p.pages,
      elementsDiscovered: p.elements,
      elementsTested: p.elementsTested,
      testCasesGenerated: aiCases,
      testCasesExecuted: executedCases,
      notTested: Math.max(p.elements - p.elementsTested, 0),
      percent: p.elements ? Math.round((p.elementsTested / p.elements) * 100) : 0,
    },
    pagesTested: p.tested,
  };
};

const notify = async (job, title, body) => {
  try {
    const n = await Notification.create({
      organization: job.organization, recipient: job.createdBy, actor: job.createdBy, type: 'test_run_completed',
      title: title.slice(0, 500), body: body.slice(0, 2000), link: `/lab/jobs/${job._id}`, metadata: { jobId: job._id, source: 'automated_testing' },
    });
    return n;
  } catch { return null; }
};

const ensureTestRun = async (job) => {
  if (job.linkedTestRun) return job.linkedTestRun;
  const label = job.testingProjectName || job.websiteName || job.targetUrl || job.projectDisplayName || job.zipFileName;
  const run = await TestRun.create({
    organization: job.organization, project: job.project, testPlan: job.testPlan || undefined,
    name: `[Testing Lab] ${label}`.slice(0, 300), status: 'in_progress', assignedTester: job.createdBy,
    environment: job.targetEnvironment, browser: job.jobType === 'website_url' ? job.browser : undefined,
    startedAt: new Date(), notes: `Automated Testing Lab job ${job._id}`, createdBy: job.createdBy,
  });
  await TestingJob.updateOne({ _id: job._id }, { $set: { linkedTestRun: run._id } });
  job.linkedTestRun = run._id;
  return run._id;
};

// The job's own deadline has already passed when the summary runs, so it gets a separate hard cap.
const SUMMARY_TIMEOUT_MS = 60000;
const withTimeout = (promise, ms, label) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} took longer than ${ms / 1000}s and was skipped`)), ms); }),
  ]).finally(() => clearTimeout(timer));
};

/**
 * @param {object} claimed  claimed TestingJob doc
 * @param {{emit: Function}} opts  emit(event, payload) relays to Socket.IO (via IPC in fork mode)
 */
const runJob = async (claimed, { emit = () => { } } = {}) => {
  const job = await TestingJob.findById(claimed._id).select('+testCredentials.password');
  const ctx = createJobContext(job, { emit });
  const hb = setInterval(() => heartbeat(job._id), HEARTBEAT_MS);
  let final = { status: 'completed', message: '' };
  let engineResult = {};
  ctx.startWatch();
  try {
    await ensureTestRun(job);
    await ctx.log('info', `Job started (${job.jobType}, timeout ${ctx.timeoutSec}s)`);
    if (job.jobType === 'website_url') {
      const { runWebsiteJob } = require('./websiteEngine');
      engineResult = await runWebsiteJob(job, ctx);
      if (engineResult.playwrightMissing) final = { status: 'failed', message: 'Playwright is not installed on the worker' };
      if (!engineResult.playwrightMissing && job.config?.tools?.length) {
        const { runUrlTools } = require('./tools');
        await runUrlTools(job, ctx);
      }
    } else {
      const { runZipJob } = require('./zipEngine');
      engineResult = await runZipJob(job, ctx);
    }
  } catch (err) {
    if (err && (err.reason === 'cancelled' || err.reason === 'timeout')) {
      final = { status: err.reason, message: err.reason === 'cancelled' ? 'Stopped by user — partial results kept' : `Stopped after reaching the ${ctx.timeoutSec}s time limit — partial results kept` };
    } else {
      logger.error(`Lab job ${job._id} failed: ${err?.message}`, { stack: err?.stack });
      final = { status: 'failed', message: ctx.scrub(err?.message || 'Unknown error').slice(0, 900) };
      await TestingJob.updateOne({ _id: job._id }, { $set: { errorLog: ctx.scrub(`${err?.message}\n${err?.stack || ''}`).slice(0, 10000) } }).catch(() => { });
    }
    await ctx.log(final.status === 'failed' ? 'error' : 'warn', final.message);
  } finally {
    clearInterval(hb);
    ctx.stopWatch();
  }
  // The engine may finish its last unit of work after a cancel/timeout was requested — honour it anyway.
  if (final.status === 'completed') {
    const flag = await TestingJob.findById(job._id).select('cancelRequested').lean();
    const reason = ctx.stopReason || (flag?.cancelRequested ? 'cancelled' : null);
    if (reason) {
      final = { status: reason, message: reason === 'cancelled' ? 'Stopped by user — partial results kept' : `Stopped after reaching the ${ctx.timeoutSec}s time limit — partial results kept` };
      await ctx.log('warn', final.message);
    }
  }

  // ── finalise from persisted records ──
  await ctx.progress({ phase: 'reporting' });
  const totals = await computeTotals(job._id);
  const fresh = await TestingJob.findById(job._id).lean();
  const durationMs = Date.now() - new Date(fresh.startedAt || fresh.queuedAt).getTime();

  // AI run summary (numbers come from the DB; AI only writes prose)
  let aiStatus = fresh.aiStatus;
  let aiSummary;
  let aiMessage;
  const aiUsage = engineResult.aiUsage || { requests: 0, failures: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const aiEnabled = engineResult.aiState
    ? engineResult.aiState.enabled
    : (job.jobType === 'zip_upload' || (job.config?.scope || []).includes('ai_scenarios'));
  if (!ai.isConfigured()) {
    aiStatus = 'not_configured';
    aiMessage = 'GEMINI_API_KEY is not set — rule-based testing only. No AI-generated tests or explanations.';
  } else if (!aiEnabled) {
    aiStatus = 'disabled';
    aiMessage = 'AI scenarios were not in the selected testing scope.';
  } else if (engineResult.aiState?.paused) {
    // Gemini was unavailable during the run; don't make the user wait on it again for the summary.
    const errs = engineResult.aiState.errors || [];
    aiStatus = aiUsage.requests > aiUsage.failures ? 'partial' : 'failed';
    aiMessage = `Gemini was unavailable during this run, so AI steps were skipped: ${errs[0] || 'unknown error'}`.slice(0, 2000);
  } else if (final.status !== 'failed' && totals.totalTests > 0) {
    try {
      const topFailures = await TestingCheck.find({ job: job._id, status: { $in: ['failed', 'warning'] } }).sort({ severity: 1 }).limit(10).select('name severity category').lean();
      const bySev = await TestingCheck.aggregate([{ $match: { job: job._id, status: { $in: ['failed', 'warning'] } } }, { $group: { _id: '$severity', n: { $sum: 1 } } }]);
      const s = await withTimeout(ai.summarizeJob({
        target: job.targetUrl || job.projectDisplayName, jobType: job.jobType, endState: final.status, ...totals,
        failuresBySeverity: Object.fromEntries(bySev.map((b) => [b._id, b.n])),
        topFailures: topFailures.map((f) => `[${f.severity}] ${f.category}: ${f.name}`),
      }, aiUsage), SUMMARY_TIMEOUT_MS, 'AI summary');
      aiSummary = { summary: s.summary, riskAreas: s.riskAreas, recommendedTests: s.recommendedTests, model: s.model, promptVersion: s.promptVersion, generatedAt: new Date() };
    } catch (e) {
      engineResult.aiState?.errors.push(e.message);
      aiMessage = `AI summary failed: ${String(e.message).slice(0, 300)}`;
    }
    const errs = engineResult.aiState?.errors || [];
    aiStatus = errs.length === 0 ? 'completed' : aiUsage.requests > aiUsage.failures ? 'partial' : 'failed';
    if (errs.length && !aiMessage) aiMessage = `${errs.length} AI request(s) failed: ${errs[0]}`.slice(0, 2000);
  }

  const statusMessage = final.status === 'completed'
    ? `Completed: ${totals.passedTests} passed, ${totals.failedTests} failed, ${totals.blockedTests} blocked, ${totals.needsReview} need review`
    : final.message;

  await TestingJob.updateOne({ _id: job._id }, {
    $set: {
      status: final.status, statusMessage, completedAt: new Date(), durationMs,
      totalTests: totals.totalTests, passedTests: totals.passedTests, failedTests: totals.failedTests,
      blockedTests: totals.blockedTests, skippedTests: totals.skippedTests, passRate: totals.passRate,
      coverage: totals.coverage, aiStatus, aiMessage, ...(aiSummary ? { aiSummary } : {}), aiUsage,
      'progress.phase': 'done', 'progress.percent': 100, 'progress.pagesTested': totals.pagesTested, 'progress.pagesDiscovered': totals.coverage.pages,
    },
  });

  if (job.linkedTestRun) {
    await TestRun.updateOne({ _id: job.linkedTestRun }, {
      $set: {
        status: 'completed', completedAt: new Date(), totalCases: totals.totalTests, passedCases: totals.passedTests,
        failedCases: totals.failedTests, blockedCases: totals.blockedTests, skippedCases: totals.skippedTests + totals.needsReview,
        notes: `Automated Testing Lab job ${job._id} — ${statusMessage}`.slice(0, 5000),
      },
    }).catch(() => { });
  }

  const label = job.testingProjectName || job.websiteName || job.targetUrl || job.projectDisplayName || job.zipFileName;
  const n = await notify(job, `Testing ${final.status === 'completed' ? 'finished' : final.status}: ${label}`, statusMessage);
  if (n) emit('user:notification', { userId: job.createdBy.toString(), notificationId: n._id, title: n.title, link: n.link });
  ctx.emit('lab:job:status', { status: final.status, message: statusMessage });
  await require('../integrations/slackService').notifyEvent(job.organization, 'lab_job_finished', {
    label, status: final.status, message: statusMessage, passRate: totals.passRate, failed: totals.failedTests,
    url: `${(process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '')}/lab/jobs/${job._id}`,
  });
  logger.info(`Lab job ${job._id} → ${final.status}: ${statusMessage}`);
  return { status: final.status, totals };
};

module.exports = { runJob, computeTotals };
