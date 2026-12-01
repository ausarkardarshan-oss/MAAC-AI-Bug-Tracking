/**
 * Regression tests for Testing Lab fixes:
 *  - coverage module names drop page extensions (About, not "About.Html")
 *  - cancellation/timeout actively aborts in-flight work via the job-context watcher
 */
const mongoose = require('mongoose');
const { moduleOf } = require('../services/lab/crawlerService');
const { createJobContext } = require('../services/lab/jobContext');
const { TestingJob } = require('../models/TestingLab');

jest.setTimeout(30000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('crawlerService.moduleOf', () => {
  it.each([
    ['https://x.test/', 'Home'],
    ['https://x.test/index.html', 'Home'],
    ['https://x.test/about.html', 'About'],
    ['https://x.test/contact-us.php', 'Contact Us'],
    ['https://x.test/user_settings/profile', 'User Settings'],
    ['https://x.test/projects/42', 'Projects'],
  ])('%s → %s', (url, name) => expect(moduleOf(url)).toBe(name));
});

describe('jobContext abort watcher', () => {
  let job;
  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGODB_URI);
  });
  afterAll(async () => {
    if (job) await TestingJob.deleteOne({ _id: job._id });
    await mongoose.connection.close();
  });

  const makeJob = (extra = {}) => TestingJob.create({
    organization: new mongoose.Types.ObjectId(), project: new mongoose.Types.ObjectId(), createdBy: new mongoose.Types.ObjectId(),
    jobType: 'website_url', targetUrl: 'https://example.com', status: 'running', executionTimeout: 600, ...extra,
  });

  it('runs abort handlers as soon as cancellation is requested and makes checkpoints throw', async () => {
    job = await makeJob();
    const ctx = createJobContext(job);
    const aborted = [];
    ctx.onAbort((reason) => aborted.push(reason));
    ctx.startWatch(100);
    await ctx.checkpoint(); // not cancelled yet
    await TestingJob.updateOne({ _id: job._id }, { $set: { cancelRequested: true } });
    for (let i = 0; i < 30 && !aborted.length; i++) await sleep(100);
    ctx.stopWatch();
    expect(aborted).toEqual(['cancelled']);
    expect(ctx.stopReason).toBe('cancelled');
    await expect(ctx.checkpoint()).rejects.toMatchObject({ reason: 'cancelled' });
  });

  it('aborts with reason "timeout" once the deadline passes', async () => {
    const j = await makeJob();
    const ctx = createJobContext(j);
    const realNow = Date.now;
    const aborted = [];
    ctx.onAbort((r) => aborted.push(r));
    try {
      Date.now = () => realNow() + 31 * 60 * 1000; // past the clamped deadline
      ctx.startWatch(50);
      for (let i = 0; i < 30 && !aborted.length; i++) await sleep(50);
    } finally {
      Date.now = realNow;
      ctx.stopWatch();
      await TestingJob.deleteOne({ _id: j._id });
    }
    expect(aborted).toEqual(['timeout']);
    await expect(ctx.checkpoint()).rejects.toMatchObject({ reason: 'timeout' });
  });
});
