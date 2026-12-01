/**
 * Lightweight MongoDB-backed job queue for the Testing Lab.
 *
 * Why Mongo: the project already depends on it and has no Redis. TestingJob documents ARE the queue:
 *   queued → (atomic claim) preparing → running/analyzing → completed | failed | cancelled | timeout
 *
 * - claimNext() uses findOneAndUpdate so two workers can never take the same job
 * - running jobs send a heartbeat; recoverStale() fails jobs whose worker died (crash/restart)
 * - cancellation of a running job is cooperative: cancelRequested is polled by the job context
 */
const os = require('os');
const crypto = require('crypto');
const { TestingJob } = require('../../models/TestingLab');

const WORKER_ID = `${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString('hex')}`;
const HEARTBEAT_MS = 10000;
const STALE_MS = parseInt(process.env.LAB_STALE_JOB_MS, 10) || 90000;
const ACTIVE = ['preparing', 'running', 'analyzing'];

class JobStopped extends Error {
  constructor(reason) {
    super(reason === 'timeout' ? 'Job exceeded its maximum execution time' : 'Job cancelled by user');
    this.reason = reason; // 'cancelled' | 'timeout'
  }
}

const claimNext = () =>
  TestingJob.findOneAndUpdate(
    { status: 'queued', cancelRequested: { $ne: true } },
    {
      $set: {
        status: 'preparing',
        startedAt: new Date(),
        heartbeatAt: new Date(),
        workerId: WORKER_ID,
        workerPid: process.pid,
        statusMessage: 'Picked up by testing worker…',
        'progress.phase': 'scanning',
      },
    },
    { sort: { queuedAt: 1 }, new: true }
  );

const heartbeat = (jobId) =>
  TestingJob.updateOne({ _id: jobId, workerId: WORKER_ID }, { $set: { heartbeatAt: new Date() } }).catch(() => {});

/** Fail jobs whose worker stopped sending heartbeats. Returns the number of recovered jobs. */
const recoverStale = async () => {
  const cutoff = new Date(Date.now() - STALE_MS);
  const res = await TestingJob.updateMany(
    {
      status: { $in: ACTIVE },
      $or: [{ heartbeatAt: { $lt: cutoff } }, { heartbeatAt: { $exists: false }, startedAt: { $lt: cutoff } }],
    },
    {
      $set: {
        status: 'failed',
        completedAt: new Date(),
        statusMessage: 'The testing worker stopped unexpectedly (crash or restart). Partial results were kept — rerun the job to test again.',
        'progress.phase': 'done',
      },
      $push: { executionLog: { at: new Date(), level: 'error', message: 'Recovered stale job: worker heartbeat lost' } },
    }
  );
  return res.modifiedCount || 0;
};

/**
 * Request cancellation. Queued jobs are cancelled immediately; running jobs are flagged and the worker
 * stops at the next safe point (between pages / tests).
 * @returns {Promise<{job, immediate: boolean} | null>}
 */
const requestCancel = async (jobId, orgId, userId) => {
  const queued = await TestingJob.findOneAndUpdate(
    { _id: jobId, organization: orgId, status: 'queued' },
    { $set: { status: 'cancelled', cancelRequested: true, cancelRequestedBy: userId, completedAt: new Date(), statusMessage: 'Cancelled by user before start', 'progress.phase': 'done' } },
    { new: true }
  );
  if (queued) return { job: queued, immediate: true };
  const running = await TestingJob.findOneAndUpdate(
    { _id: jobId, organization: orgId, status: { $in: ACTIVE } },
    { $set: { cancelRequested: true, cancelRequestedBy: userId, statusMessage: 'Stopping… (finishing the current step)' } },
    { new: true }
  );
  return running ? { job: running, immediate: false } : null;
};

module.exports = { claimNext, heartbeat, recoverStale, requestCancel, JobStopped, WORKER_ID, HEARTBEAT_MS, ACTIVE };
