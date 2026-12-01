/**
 * Testing Lab worker — executes queued TestingJobs OUTSIDE the API process.
 *
 * Run modes (LAB_WORKER_MODE):
 *   fork      (default) server.js forks this file and relays its events to Socket.IO over IPC
 *   external  run it yourself: `npm run worker` (any number of instances; claims are atomic)
 *   off       no worker (jobs stay queued) — used by tests that drive the queue explicitly
 *
 * Concurrency: LAB_WORKER_CONCURRENCY (default 1 — each website job runs a full browser).
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const logger = require('../utils/logger');
const { claimNext, recoverStale, WORKER_ID } = require('../services/lab/jobQueue');
const { runJob } = require('../services/lab/jobRunner');

require('../models/User');
require('../models/Organization');
require('../models/Project');
require('../models/Issue');
require('../models/Notification');
require('../models/TestPlan');
require('../models/Testing');
require('../models/TestingLab');

/**
 * Start the claim loop in the current process.
 * @returns {{stop: () => Promise<void>, drain: () => Promise<void>, kick: () => void}}
 */
const startWorker = ({ concurrency = parseInt(process.env.LAB_WORKER_CONCURRENCY, 10) || 1, pollMs = 2000, emit = () => {} } = {}) => {
  let running = 0;
  let stopped = false;
  const inflight = new Set();
  let timer = null;

  const tick = async () => {
    if (stopped) return;
    try {
      while (!stopped && running < concurrency) {
        const job = await claimNext();
        if (!job) break;
        running++;
        emit('lab:job:status', { jobId: job._id.toString(), orgId: job.organization.toString(), status: 'preparing', message: 'Picked up by testing worker…' });
        const p = runJob(job, { emit })
          .catch((e) => logger.error(`Worker job ${job._id} crashed: ${e.message}`, { stack: e.stack }))
          .finally(() => { running--; inflight.delete(p); setImmediate(tick); });
        inflight.add(p);
      }
    } catch (e) {
      if (!stopped) logger.warn(`Lab worker poll error: ${e.message}`);
    }
  };

  recoverStale().then((n) => n && logger.warn(`Lab worker recovered ${n} stale job(s)`)).catch(() => {});
  const staleTimer = setInterval(() => recoverStale().catch(() => {}), 60000);
  timer = setInterval(tick, pollMs);
  setImmediate(tick);
  logger.info(`Testing Lab worker ${WORKER_ID} started (concurrency ${concurrency})`);

  return {
    kick: () => setImmediate(tick),
    drain: async () => { while (inflight.size) await Promise.allSettled([...inflight]); },
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      clearInterval(staleTimer);
      await Promise.allSettled([...inflight]);
    },
  };
};

module.exports = { startWorker };

// ── standalone / forked entry point ──────────────────────────────────────────
if (require.main === module) {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/maac_bugtracker';
  const emit = process.send ? (event, data) => { try { process.send({ type: 'emit', event, data }); } catch { /* parent gone */ } } : () => {};
  mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 }).then(() => {
    const w = startWorker({ emit });
    process.on('message', (m) => { if (m && m.type === 'kick') w.kick(); });
    const shutdown = async () => {
      logger.info('Lab worker shutting down — waiting for running jobs to reach a checkpoint');
      await Promise.race([w.stop(), new Promise((r) => setTimeout(r, 15000))]);
      await mongoose.connection.close().catch(() => {});
      process.exit(0);
    };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
    process.on('disconnect', shutdown); // parent API process exited
  }).catch((e) => {
    logger.error(`Lab worker could not connect to MongoDB: ${e.message}`);
    process.exit(1);
  });
}
