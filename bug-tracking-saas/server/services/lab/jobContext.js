/**
 * Per-job execution context handed to engines: progress, logs, cancellation/timeout, socket relay.
 * Engines must call `await ctx.checkpoint()` between units of work; it throws JobStopped when the
 * user cancelled or the deadline passed, so partial results are kept and the job ends cleanly.
 */
const { TestingJob } = require('../../models/TestingLab');
const { JobStopped } = require('./jobQueue');
const { redact } = require('./credentialVault');

const PHASE_PERCENT = { queued: 0, scanning: 5, discovering: 10, generating: 40, executing: 50, analyzing: 85, reporting: 95, done: 100 };

const createJobContext = (job, { emit = () => {}, secrets = [] } = {}) => {
  const jobId = job._id.toString();
  const orgId = job.organization.toString();
  const timeoutSec = Math.min(Math.max(Number(job.executionTimeout) || 600, 30), 3600);
  const deadline = Date.now() + timeoutSec * 1000;
  let lastCancelPoll = 0;
  let cancelled = false;
  let stopReason = null; // 'cancelled' | 'timeout' once the watcher (or a checkpoint) saw it
  const abortHandlers = new Set();
  let watchTimer = null;
  const fireAbort = async (reason) => {
    if (stopReason) return;
    stopReason = reason;
    if (reason === 'cancelled') cancelled = true;
    for (const fn of [...abortHandlers]) { try { await fn(reason); } catch { /* best effort */ } }
  };
  const scrub = (s) => redact(String(s ?? ''), secrets);

  const ctx = {
    jobId,
    orgId,
    projectId: job.project.toString(),
    deadline,
    timeoutSec,
    secrets,
    scrub,

    emit: (event, data) => {
      try { emit(event, { jobId, orgId, ...data }); } catch { /* socket relay is best effort */ }
    },

    log: async (level, message) => {
      const msg = scrub(message).slice(0, 1000);
      await TestingJob.updateOne(
        { _id: jobId },
        { $push: { executionLog: { $each: [{ at: new Date(), level, message: msg }], $slice: -500 } } }
      ).catch(() => {});
      ctx.emit('lab:job:log', { level, message: msg });
    },

    /** Merge progress fields; `phase` also drives a coarse percent unless one is given. */
    progress: async (patch = {}) => {
      const set = {};
      for (const [k, v] of Object.entries(patch)) set[`progress.${k}`] = k === 'currentPage' ? scrub(v).slice(0, 2000) : v;
      if (patch.phase && patch.percent == null) set['progress.percent'] = PHASE_PERCENT[patch.phase] ?? 0;
      await TestingJob.updateOne({ _id: jobId }, { $set: set }).catch(() => {});
      ctx.emit('lab:job:progress', { progress: patch });
    },

    setStatus: async (status, statusMessage) => {
      await TestingJob.updateOne({ _id: jobId }, { $set: { status, statusMessage: scrub(statusMessage).slice(0, 1000) } });
      ctx.emit('lab:job:status', { status, message: scrub(statusMessage) });
    },

    remainingMs: () => deadline - Date.now(),

    /**
     * Await a slow external step (e.g. an AI call) without letting it outlive the job: rejects with
     * JobStopped on cancel/timeout, or with a STEP_TIMEOUT error after `capMs` (never past the deadline).
     * The underlying promise is abandoned, not cancelled; it settles on its own later.
     */
    race: (promise, capMs = Infinity) => {
      if (stopReason) return Promise.reject(new JobStopped(stopReason));
      const remaining = deadline - Date.now();
      if (remaining <= 0) return Promise.reject(new JobStopped('timeout'));
      const ms = Math.min(capMs, remaining);
      return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); abortHandlers.delete(onStop); fn(v); };
        const onStop = (reason) => finish(reject, new JobStopped(reason));
        const timer = setTimeout(() => {
          if (Date.now() >= deadline) return finish(reject, new JobStopped('timeout'));
          finish(reject, Object.assign(new Error(`Step took longer than ${Math.round(ms / 1000)}s and was skipped`), { code: 'STEP_TIMEOUT' }));
        }, ms);
        abortHandlers.add(onStop);
        Promise.resolve(promise).then((v) => finish(resolve, v), (e) => finish(reject, e));
      });
    },

    /** 'cancelled' | 'timeout' | null */
    get stopReason() { return stopReason; },

    /**
     * Register work to abort immediately on cancel/timeout (e.g. close the browser so a slow navigation
     * stops now instead of at the next checkpoint). Returns an unregister function.
     */
    onAbort: (fn) => { abortHandlers.add(fn); return () => abortHandlers.delete(fn); },

    /** Poll for cancel/deadline in the background so in-flight steps are interrupted. */
    startWatch: (intervalMs = 1500) => {
      if (watchTimer) return;
      watchTimer = setInterval(async () => {
        if (stopReason) return;
        if (Date.now() > deadline) return fireAbort('timeout');
        const j = await TestingJob.findById(jobId).select('cancelRequested').lean().catch(() => null);
        if (j?.cancelRequested) fireAbort('cancelled');
      }, intervalMs);
      if (watchTimer.unref) watchTimer.unref();
    },
    stopWatch: () => { if (watchTimer) clearInterval(watchTimer); watchTimer = null; },

    /** Throws JobStopped if cancelled or timed out. Polls the DB at most every 2s. */
    checkpoint: async () => {
      if (stopReason) throw new JobStopped(stopReason);
      if (Date.now() > deadline) throw new JobStopped('timeout');
      if (cancelled) throw new JobStopped('cancelled');
      if (Date.now() - lastCancelPoll > 2000) {
        lastCancelPoll = Date.now();
        const j = await TestingJob.findById(jobId).select('cancelRequested').lean();
        if (j?.cancelRequested) { cancelled = true; throw new JobStopped('cancelled'); }
      }
    },
  };
  return ctx;
};

module.exports = { createJobContext, PHASE_PERCENT };
