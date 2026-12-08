/**
 * Website engine + Gemini outages: a 503 pauses AI for a cool-down instead of for the whole job, AI resumes on later
 * pages, an outage does not use up the AI page budget, and repeated outages (or a bad key) stop AI for the job.
 * Real Chromium against a local fixture site; the AI task layer is stubbed.
 */
process.env.LAB_ALLOW_PRIVATE_TARGETS = 'true';
process.env.LAB_AI_COOLDOWN_SEC = '1';
process.env.LAB_AI_MAX_PAUSES = '3';

const http = require('http');
const mongoose = require('mongoose');
const ai = require('../services/lab/ai/aiService');
const { AIProviderError } = require('../services/lab/ai/geminiProvider');
const { runWebsiteJob } = require('../services/lab/websiteEngine');
const { createJobContext } = require('../services/lab/jobContext');
const { TestingJob } = require('../models/TestingLab');

jest.setTimeout(180000);

const PAGES = ['/', '/a', '/b', '/c', '/d'];
let server; let base;
const ids = { org: new mongoose.Types.ObjectId(), project: new mongoose.Types.ObjectId(), user: new mongoose.Types.ObjectId() };

beforeAll(async () => {
  if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGODB_URI);
  server = http.createServer((req, res) => {
    // Each page takes longer than the 1 s AI cool-down, so the next page is allowed to try AI again
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<!doctype html><html><head><title>Page ${req.url}</title></head><body><h1>Page ${req.url}</h1>
        <nav>${PAGES.map((p) => `<a href="${p}">Go ${p}</a>`).join(' ')}</nav><button>Click me</button></body></html>`);
    }, req.url === '/robots.txt' || req.url.includes('sitemap') ? 0 : 1300);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => { server.close(); await mongoose.connection.close(); });
afterEach(() => jest.restoreAllMocks());

const run = async () => {
  const job = await TestingJob.create({
    organization: ids.org, project: ids.project, createdBy: ids.user, jobType: 'website_url', targetUrl: `${base}/`, status: 'running',
    executionTimeout: 600, targetEnvironment: 'staging',
    config: { maxPages: 5, maxDepth: 1, viewports: ['desktop'], scope: ['page', 'ai_scenarios'], aiPageLimit: 3, mode: 'crawl', maxElementTestsPerPage: 0 },
  });
  const ctx = createJobContext(job);
  ctx.startWatch();
  try {
    const res = await runWebsiteJob(job, ctx);
    const fresh = await TestingJob.findById(job._id).lean();
    return { res, log: fresh.executionLog.map((l) => l.message) };
  } finally { ctx.stopWatch(); }
};

const unavailable = () => new AIProviderError('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}} (tried models: a, b)', { code: 'AI_UNAVAILABLE', status: 503 });
const noScenarios = { scenarios: [], rejected: 0, model: 'stub', promptVersion: 'test' };

test('one 503 pauses AI briefly; later pages still get AI and the page budget is not consumed by the outage', async () => {
  jest.spyOn(ai, 'isConfigured').mockReturnValue(true);
  jest.spyOn(ai, 'analyzeFailures').mockResolvedValue({ analyses: [] });
  let n = 0;
  const gen = jest.spyOn(ai, 'generateScenarios').mockImplementation(async () => { n += 1; if (n === 1) throw unavailable(); return noScenarios; });

  const { res, log } = await run();
  expect(res.aiState.paused).toBe(false);
  expect(res.aiState.trips).toBe(1);
  expect(gen.mock.calls.length).toBe(4); // 1 failed + 3 successful = full aiPageLimit of 3 despite the outage
  expect(res.aiState.pagesWithAi).toBe(3);
  expect(log.some((m) => /Gemini is busy right now .*Pausing AI for 1s/.test(m))).toBe(true);
  expect(log.some((m) => /rest of this job/.test(m))).toBe(false);
});

test('repeated outages stop AI for the rest of the job after LAB_AI_MAX_PAUSES', async () => {
  jest.spyOn(ai, 'isConfigured').mockReturnValue(true);
  jest.spyOn(ai, 'analyzeFailures').mockResolvedValue({ analyses: [] });
  const gen = jest.spyOn(ai, 'generateScenarios').mockImplementation(async () => { throw unavailable(); });

  const { res, log } = await run();
  expect(res.aiState.paused).toBe(true);
  expect(gen.mock.calls.length).toBe(3);
  expect(log.some((m) => /outage 3 in this run, so AI steps are skipped for the rest of this job/.test(m))).toBe(true);
});

test('a rejected API key stops AI immediately', async () => {
  jest.spyOn(ai, 'isConfigured').mockReturnValue(true);
  const gen = jest.spyOn(ai, 'generateScenarios').mockImplementation(async () => { throw new AIProviderError('API key not valid', { code: 'AI_AUTH_FAILED', status: 403 }); });
  const { res } = await run(); // no cool-down/retry: a bad key will not fix itself mid-run
  expect(gen.mock.calls.length).toBe(1);
  expect(res.aiState.paused).toBe(true);
});
