/**
 * AI Bug Fix Prompt Generator: service, API, permissions/tenancy, Gemini failure handling and Excel export.
 *
 * The Gemini provider is stubbed at the provider boundary (geminiProvider.generateJson) so these tests are
 * deterministic and quota-free. Everything else (evidence collection, redaction, path verification, prompt
 * assembly, persistence, queue, routes, Excel) runs for real against MongoDB.
 * Live Gemini is not called under Jest (its VM sandbox breaks the SDK's fetch); verify live generation against a running server.
 */
const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const ExcelJS = require('exceljs');
const app = require('../app');
const Issue = require('../models/Issue');
const User = require('../models/User');
const Membership = require('../models/Membership');
const BugFixPrompt = require('../models/BugFixPrompt');
const { TestingJob, TestingCheck } = require('../models/TestingLab');
const gemini = require('../services/lab/ai/geminiProvider');
const svc = require('../services/lab/bugFixPromptService');
const { exportBugsWorkbook } = require('../services/lab/excelExportService');

jest.setTimeout(60000);

const U = { inputTokens: 10, outputTokens: 20, totalTokens: 30 };
let A; let B; let project; let viewerToken;

const auth = (r, ctx = A) => r.set('Authorization', `Bearer ${ctx.token}`).set('X-Organization-ID', ctx.org._id);

const register = async (tag) => {
  const ts = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const res = await request(app).post('/api/v1/auth/register').send({
    firstName: 'Fix', lastName: tag, email: `fix_${tag}_${ts}@example.com`, password: 'Password@123', organizationName: `Fix Org ${tag} ${ts}`,
  });
  return { token: res.body.data.accessToken, user: res.body.data.user, org: res.body.data.organization };
};

const analysis = (over = {}) => ({
  rootCauseSummary: 'The login form handler throws when the API returns 500 because the response body is not checked.',
  confirmedFacts: ['POST /api/login returned HTTP 500', 'TypeError: Cannot read properties of undefined (reading \'token\')'],
  possibleCauses: [
    { cause: 'Response handler reads data.token without checking res.ok', confidence: 'medium', supportingEvidence: 'stack trace frame in src/pages/Login.jsx' },
    { cause: 'Backend /api/login fails on empty password', confidence: 'low', supportingEvidence: 'network 500' },
  ],
  evidenceGaps: ['Server logs for the 500 response'],
  suggestedSolution: 'Check the response status before reading the token and show an error message.',
  filesToInspect: [
    { path: 'src/pages/Login.jsx', reason: 'Top stack frame' },
    { path: 'src/services/authHelper.js', reason: 'Invented by the model' },
  ],
  areasToInspect: ['Login page submit handler', 'POST /api/login route'],
  requiredChanges: ['Guard against non-2xx responses in the login submit handler'],
  testCases: ['Unit test: login handler shows error on 500', 'E2E: submit login with server error'],
  acceptanceCriteria: ['A 500 from /api/login shows an error and no uncaught TypeError'],
  confidence: 'medium',
  ...over,
});

const mockGemini = (impl) => {
  jest.spyOn(gemini, 'isConfigured').mockReturnValue(true);
  return jest.spyOn(gemini, 'generateJson').mockImplementation(impl || (async () => ({
    text: JSON.stringify(analysis()), model: 'gemini-test-model', usage: { inputTokens: 100, outputTokens: 200, totalTokens: 300 },
  })));
};

const createBug = async (over = {}) => {
  const res = await auth(request(app).post('/api/v1/issues')).send({
    project: project._id, type: 'bug', title: 'Login crashes on server error', severity: 'high', priority: 'high',
    description: 'Clicking Sign in with the API down crashes the page.\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz123456\napi_key=SECRETKEY123456\n'
      + 'TypeError: Cannot read properties of undefined (reading \'token\')\n    at handleSubmit (http://localhost:5173/src/pages/Login.jsx:42:17)',
    stepsToReproduce: '1. Open /login\n2. Enter any credentials\n3. Click Sign in',
    expectedResult: 'An error message is shown', actualResult: 'Blank page, uncaught TypeError in console',
    ...over,
  });
  expect(res.status).toBe(201);
  return res.body.data.issue;
};

const getFp = async (id, ctx = A) => auth(request(app).get(`/api/v1/issues/${id}/fix-prompt`), ctx);

beforeAll(async () => {
  if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGODB_URI);
  A = await register('a');
  B = await register('b');
  const p = await auth(request(app).post('/api/v1/projects')).send({ name: 'Fix Prompt Project', key: `FP${String(Date.now()).slice(-4)}` });
  project = p.body.data.project;
  // A viewer in org A
  const viewer = await User.create({ email: `viewer_${Date.now()}@example.com`, password: 'Password@123', firstName: 'View', lastName: 'Only' });
  await Membership.create({ organization: A.org._id, user: viewer._id, role: 'viewer', status: 'active' });
  viewerToken = jwt.sign({ userId: viewer._id.toString() }, process.env.JWT_ACCESS_SECRET, { expiresIn: '15m' });
});

afterEach(async () => {
  await svc.drain();
  jest.restoreAllMocks();
});

afterAll(async () => {
  await svc.drain();
  await mongoose.connection.close();
});

describe('prompt safety helpers', () => {
  const { redact, verifyFilePaths } = svc._internal;

  test('redacts tokens, keys, passwords and connection strings', () => {
    const out = redact('Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456\n{"password":"hunter22"} ?token=abc12345&x=1 '
      + 'AIzaSyA1234567890abcdefghijklmnopqrs mongodb://admin:s3cret@db:27017/app sk_live_abcdefghijklmnop');
    expect(out).not.toMatch(/hunter22|abc12345|AIzaSyA1234567890|s3cret|sk_live_abcdefghijklmnop|abcdefghijklmnopqrstuvwxyz123456/);
    expect(redact('the password: field must not be empty')).toBe('the password: field must not be empty');
  });

  test('keeps only file paths that appear in the evidence', () => {
    const { kept, dropped } = verifyFilePaths(
      [{ path: './src/pages/Login.jsx', reason: 'frame' }, { path: 'src/utils/invented.js' }, { path: 'x' }],
      'at handleSubmit (http://localhost:5173/src/pages/Login.jsx:42:17)'
    );
    expect(kept).toEqual([{ path: 'src/pages/Login.jsx', reason: 'frame', evidenceVerified: true }]);
    expect(dropped).toEqual(['src/utils/invented.js', 'x']);
  });
});

describe('AI response parsing', () => {
  const { fixAnalysisResponse } = require('../services/lab/ai/aiService')._internal;
  test('object-shaped list items from the model are kept as text, malformed items dropped', () => {
    const r = fixAnalysisResponse.parse({
      rootCauseSummary: 'x', testCases: [{ scenario: 'Open /checkout with a 401 cart', expectedResult: 'No TypeError' }, 'Plain test', null, 7],
      possibleCauses: [{ cause: 'Missing null check', confidence: 'very high' }, { nope: true }], filesToInspect: 'not-an-array',
    });
    expect(r.testCases).toEqual(['Open /checkout with a 401 cart — Expected Result: No TypeError', 'Plain test', '7']);
    expect(r.possibleCauses).toEqual([{ cause: 'Missing null check', confidence: 'low', supportingEvidence: '' }]);
    expect(r.filesToInspect).toEqual([]);
  });
});

describe('manual bug: generate, view, edit, regenerate', () => {
  let bug;

  test('GET before generation returns no prompt; generation is queued and completes', async () => {
    mockGemini();
    bug = await createBug();
    const before = await getFp(bug._id);
    expect(before.status).toBe(200);
    expect(before.body.data.fixPrompt).toBeNull();
    expect(before.body.data.canEdit).toBe(true);

    const gen = await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`));
    expect(gen.status).toBe(202);
    expect(['queued', 'generating']).toContain(gen.body.data.fixPrompt.status);
    await svc.drain();

    const res = await getFp(bug._id);
    const fp = res.body.data.fixPrompt;
    expect(fp.status).toBe('completed');
    expect(fp.version).toBe(1);
    expect(fp.model).toBe('gemini-test-model');
    expect(fp.generatedAt).toBeTruthy();
    expect(fp.stale).toBe(false);
    expect(fp.rootCauseAnalysis.possibleCauses).toHaveLength(2);
    expect(fp.suggestedSolution).toMatch(/Check the response status/);

    const p = fp.prompt;
    // All required sections and the real bug data
    for (const h of ['## 1. Bug summary', '### Affected page / module / component / API', '## 2. Description', '## 3. Steps to reproduce',
      '## 4. Expected behavior', '## 5. Actual behavior', '### Browser console errors', '### Network / API errors', '### Stack trace and logs',
      '### Screenshots, videos, traces and attachments', '## 7. Root cause analysis', '### Confirmed facts', '### Possible causes',
      '## 8. Suggested solution', '## 9. Where to look', '## 10. Required code changes', '## 11. Tests to add or update',
      '## 12. Acceptance criteria', '## 13. Rules for this fix']) expect(p).toContain(h);
    expect(p).toContain(bug.identifier);
    expect(p).toContain('Login crashes on server error');
    expect(p).toContain('Severity: high');
    expect(p).toContain('1. Open /login');
    expect(p).toContain('Manually reported bug');
    // Verified vs invented paths
    expect(p).toContain('`src/pages/Login.jsx`');
    expect(p).not.toContain('authHelper.js');
    // Secrets never reach the prompt (nor Gemini)
    expect(p).not.toContain('abcdefghijklmnopqrstuvwxyz123456');
    expect(p).not.toContain('SECRETKEY123456');
    const sentToGemini = gemini.generateJson.mock.calls[0][0].prompt;
    expect(sentToGemini).not.toContain('SECRETKEY123456');
    expect(sentToGemini).toContain('Login crashes on server error');
    // Safety rules
    expect(p).toMatch(/Never hardcode, print, log or commit credentials/);
    expect(p).toMatch(/No destructive database operations/);
    expect(p).toMatch(/Do not claim the bug is fixed or verified unless the tests actually ran and passed/);
    expect(p).toMatch(/Source code was NOT available/);

    // Generation never changes the bug's status
    const issue = await Issue.findById(bug._id).lean();
    expect(issue.status).toBe('new');
  });

  test('developer edits are saved, conflict-checked, and revertible', async () => {
    const edited = `${(await getFp(bug._id)).body.data.fixPrompt.prompt}\n\nExtra note: also check the remember-me checkbox.`;
    const bad = await auth(request(app).patch(`/api/v1/issues/${bug._id}/fix-prompt`)).send({ editedPrompt: edited, version: 99 });
    expect(bad.status).toBe(409);
    const invalid = await auth(request(app).patch(`/api/v1/issues/${bug._id}/fix-prompt`)).send({ editedPrompt: 5 });
    expect(invalid.status).toBe(400);

    const ok = await auth(request(app).patch(`/api/v1/issues/${bug._id}/fix-prompt`)).send({ editedPrompt: edited, version: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body.data.fixPrompt.isEdited).toBe(true);
    expect(ok.body.data.fixPrompt.effectivePrompt).toBe(edited);
    expect(ok.body.data.fixPrompt.prompt).not.toBe(edited);

    const reverted = await auth(request(app).patch(`/api/v1/issues/${bug._id}/fix-prompt`)).send({ editedPrompt: null });
    expect(reverted.body.data.fixPrompt.isEdited).toBe(false);
    expect(reverted.body.data.fixPrompt.effectivePrompt).toBe(reverted.body.data.fixPrompt.prompt);

    await auth(request(app).patch(`/api/v1/issues/${bug._id}/fix-prompt`)).send({ editedPrompt: edited });
  });

  test('regenerate archives the previous version (with edits) and bumps the version', async () => {
    mockGemini(async () => ({ text: JSON.stringify(analysis({ rootCauseSummary: 'Second analysis' })), model: 'gemini-test-model', usage: U }));
    const gen = await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`));
    expect(gen.status).toBe(202);
    await svc.drain();
    const fp = (await getFp(bug._id)).body.data.fixPrompt;
    expect(fp.version).toBe(2);
    expect(fp.isEdited).toBe(false);
    expect(fp.rootCauseAnalysis.summary).toBe('Second analysis');
    expect(fp.historyCount).toBe(1);
    const doc = await BugFixPrompt.findById(fp._id).lean();
    expect(doc.history[0].version).toBe(1);
    expect(doc.history[0].editedPrompt).toMatch(/remember-me/);
    expect(doc.trigger).toBe('regenerate');
  });

  test('changing important bug details regenerates the prompt automatically', async () => {
    mockGemini();
    const upd = await auth(request(app).put(`/api/v1/issues/${bug._id}`)).send({ actualResult: 'Blank page and a 500 in the network tab' });
    expect(upd.status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    await svc.drain();
    const fp = (await getFp(bug._id)).body.data.fixPrompt;
    expect(fp.version).toBe(3);
    expect(fp.trigger).toBe('issue_updated');
    expect(fp.prompt).toContain('Blank page and a 500 in the network tab');
    expect(fp.stale).toBe(false);
  });

  test('prompt is flagged stale when details change and auto-regeneration is off', async () => {
    process.env.LAB_FIX_PROMPT_AUTO_REGENERATE = 'false';
    try {
      await auth(request(app).put(`/api/v1/issues/${bug._id}`)).send({ severity: 'critical' });
      await svc.drain();
      const fp = (await getFp(bug._id)).body.data.fixPrompt;
      expect(fp.version).toBe(3);
      expect(fp.stale).toBe(true);
    } finally {
      delete process.env.LAB_FIX_PROMPT_AUTO_REGENERATE;
    }
  });
});

describe('automatically detected (Testing Lab) bugs', () => {
  test('creating bugs from a run auto-generates one prompt per bug with the run evidence', async () => {
    mockGemini(async ({ prompt }) => {
      // Model echoes facts for whichever bug it was given, proving per-bug prompts
      const ev = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1));
      return { text: JSON.stringify(analysis({ rootCauseSummary: `Analysis for ${ev.automatedCheck.name}`, filesToInspect: [] })), model: 'gemini-test-model', usage: U };
    });
    const job = await TestingJob.create({
      organization: A.org._id, project: project._id, createdBy: A.user._id, jobType: 'website_url', targetUrl: 'https://example.com',
      status: 'completed', browser: 'chromium', targetEnvironment: 'staging',
    });
    const base = { organization: A.org._id, job: job._id, project: project._id, status: 'failed', severity: 'high' };
    await TestingCheck.create([
      { ...base, checkType: 'console_error', name: 'Console error on /checkout', url: 'https://example.com/checkout', module: 'Checkout', category: 'Runtime',
        errorMessage: 'ReferenceError: cartTotal is not defined', stackTrace: 'ReferenceError: cartTotal is not defined\n    at render (https://example.com/assets/checkout.js:10:5)',
        consoleLogs: ['[error] ReferenceError: cartTotal is not defined'], networkErrors: [] },
      { ...base, checkType: 'network_error', name: 'API /api/orders returned 500', url: 'https://example.com/orders', module: 'Orders', category: 'API',
        errorMessage: 'GET https://example.com/api/orders -> 500', consoleLogs: [], networkErrors: ['GET https://example.com/api/orders 500 Internal Server Error'] },
    ]);
    const res = await auth(request(app).post(`/api/v1/lab/jobs/${job._id}/bugs`)).send({});
    expect(res.status).toBe(201);
    expect(res.body.data.count).toBe(2);
    await new Promise((r) => setTimeout(r, 200));
    await svc.drain();

    for (const created of res.body.data.issues) {
      const fp = (await getFp(created._id)).body.data.fixPrompt;
      expect(fp.status).toBe('completed');
      expect(fp.trigger).toBe('auto_lab');
      expect(fp.prompt).toContain(created.identifier);
      expect(fp.prompt).toContain('MAAC AI Testing Lab (run');
      // Lab evidence blocks appear once (under Confirmed evidence), not duplicated from the generated description
      expect(fp.prompt).not.toContain('**Stack Trace:**');
      expect(fp.prompt).not.toContain('*Detected by MAAC AI Testing Lab');
      expect(fp.prompt).toContain('Automated testing detected a failure');
      const issue = await Issue.findById(created._id).lean();
      expect(issue.status).toBe('new'); // never auto-fixed
      if (/checkout/i.test(created.title)) {
        expect(fp.rootCauseAnalysis.summary).toBe('Analysis for Console error on /checkout');
        expect(fp.prompt).toContain('[error] ReferenceError: cartTotal is not defined');
        expect(fp.prompt).toContain('Module/page: Checkout');
        expect(fp.prompt).not.toContain('/api/orders');
      } else {
        expect(fp.rootCauseAnalysis.summary).toBe('Analysis for API /api/orders returned 500');
        expect(fp.prompt).toContain('GET https://example.com/api/orders 500 Internal Server Error');
        expect(fp.prompt).not.toContain('cartTotal');
      }
    }
    expect(await BugFixPrompt.countDocuments({ issue: { $in: res.body.data.issues.map((i) => i._id) } })).toBe(2);
  });
});

describe('Gemini failure and retry handling', () => {
  test('provider failure is recorded, previous prompt is kept, retry succeeds', async () => {
    mockGemini();
    const bug = await createBug({ title: 'Failure handling bug' });
    await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`));
    await svc.drain();
    const v1 = (await getFp(bug._id)).body.data.fixPrompt;

    jest.restoreAllMocks();
    mockGemini(async () => { throw new gemini.AIProviderError('Quota exceeded', { code: 'AI_RATE_LIMITED', status: 429 }); });
    await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`));
    await svc.drain();
    const failed = (await getFp(bug._id)).body.data.fixPrompt;
    expect(failed.status).toBe('failed');
    expect(failed.errorCode).toBe('AI_RATE_LIMITED');
    expect(failed.prompt).toBe(v1.prompt);
    expect(failed.version).toBe(1);

    jest.restoreAllMocks();
    mockGemini();
    await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`));
    await svc.drain();
    const ok = (await getFp(bug._id)).body.data.fixPrompt;
    expect(ok.status).toBe('completed');
    expect(ok.version).toBe(2);
    expect(ok.errorCode).toBeFalsy();
  });

  test('malformed model output is retried once', async () => {
    let n = 0;
    const spy = mockGemini(async () => {
      n += 1;
      return n === 1 ? { text: 'not json at all', model: 'm', usage: U } : { text: JSON.stringify(analysis()), model: 'm', usage: U };
    });
    const bug = await createBug({ title: 'Malformed output bug' });
    await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`));
    await svc.drain();
    expect(spy).toHaveBeenCalledTimes(2);
    expect((await getFp(bug._id)).body.data.fixPrompt.status).toBe('completed');
  });

  test('duplicate generate requests do not start a second generation', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const spy = mockGemini(async () => { await gate; return { text: JSON.stringify(analysis()), model: 'm', usage: U }; });
    const bug = await createBug({ title: 'Double click bug' });
    const r1 = await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`));
    const r2 = await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`));
    expect(r1.body.data.alreadyRunning).toBe(false);
    expect(r2.body.data.alreadyRunning).toBe(true);
    release();
    await svc.drain();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test('returns 503 when Gemini is not configured', async () => {
    const bug = await createBug({ title: 'No AI bug' });
    const res = await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_NOT_CONFIGURED');
    expect((await getFp(bug._id)).body.data.aiConfigured).toBe(false);
  });
});

describe('permissions and tenant isolation', () => {
  let bug;
  beforeAll(async () => { bug = await createBug({ title: 'Permission bug' }); });

  test('viewer can read but cannot generate or edit', async () => {
    mockGemini();
    const viewer = { token: viewerToken, org: A.org };
    const get = await getFp(bug._id, viewer);
    expect(get.status).toBe(200);
    expect(get.body.data.canEdit).toBe(false);
    expect((await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`), viewer)).status).toBe(403);
    expect((await auth(request(app).patch(`/api/v1/issues/${bug._id}/fix-prompt`), viewer).send({ editedPrompt: 'x' })).status).toBe(403);
  });

  test('another organization cannot read or generate', async () => {
    mockGemini();
    expect((await getFp(bug._id, B)).status).toBe(404);
    expect((await auth(request(app).post(`/api/v1/issues/${bug._id}/fix-prompt`), B)).status).toBe(404);
    // B's token with A's org header is rejected by org membership
    expect((await request(app).get(`/api/v1/issues/${bug._id}/fix-prompt`).set('Authorization', `Bearer ${B.token}`).set('X-Organization-ID', A.org._id)).status).toBe(403);
    expect(await BugFixPrompt.countDocuments({ issue: bug._id })).toBe(0);
  });

  test('unauthenticated, invalid id and non-bug issues are rejected', async () => {
    expect((await request(app).get(`/api/v1/issues/${bug._id}/fix-prompt`)).status).toBe(401);
    expect((await getFp('not-an-id')).status).toBe(404);
    const task = await createBug({ type: 'task', title: 'A task, not a bug' });
    const r = await getFp(task._id);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('NOT_A_BUG');
  });
});

describe('Excel export with AI fix prompts', () => {
  test('exports the complete prompt, RCA and solution, handles very long prompts and special characters', async () => {
    mockGemini();
    const short = await createBug({ title: 'Excel short prompt bug' });
    const long = await createBug({ title: 'Excel long prompt bug <&> "quotes" ünïcødé 🚀' });
    const none = await createBug({ title: 'Excel bug without prompt' });
    for (const b of [short, long]) await auth(request(app).post(`/api/v1/issues/${b._id}/fix-prompt`));
    await svc.drain();

    // A developer-edited, very long prompt with XML-special, unicode, emoji and control characters
    const generated = (await getFp(long._id)).body.data.fixPrompt.prompt;
    const longPrompt = `${generated}\n${Array.from({ length: 1400 }, (_, i) => `Line ${i}: <tag attr="v"> & 'quote' ünïcødé 🚀 \u001b[31mred\u001b[0m`).join('\n')}`;
    expect(longPrompt.length).toBeGreaterThan(70000);
    await auth(request(app).patch(`/api/v1/issues/${long._id}/fix-prompt`)).send({ editedPrompt: longPrompt });

    const { buffer, count } = await exportBugsWorkbook(A.org._id, { ids: [short._id, long._id, none._id] });
    expect(count).toBe(3);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer); // throws if the file is corrupt

    const ws = wb.getWorksheet('Bugs');
    const headers = ws.getRow(1).values.slice(1);
    expect(headers.slice(0, 18)).toEqual(['Bug ID', 'Bug Title', 'Description', 'Severity', 'Priority', 'Category', 'Affected Page/Module',
      'Steps to Reproduce', 'Expected Result', 'Actual Result', 'Root Cause Analysis', 'Suggested Solution', 'AI Developer Fix Prompt',
      'Assigned Developer', 'Bug Status', 'Test Run ID', 'Evidence References', 'Created Date']);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(ws.autoFilter).toBeTruthy();

    const rowOf = (id) => { let r; ws.eachRow((row, n) => { if (n > 1 && row.getCell(1).value === id) r = row; }); return r; };
    const text = (v) => (v && typeof v === 'object' ? v.text : v);

    const shortRow = rowOf(short.identifier);
    const shortPrompt = (await getFp(short._id)).body.data.fixPrompt.prompt;
    expect(text(shortRow.getCell(13).value)).toBe(shortPrompt); // complete, not a summary
    expect(shortRow.getCell(13).alignment.wrapText).toBe(true);
    expect(text(shortRow.getCell(11).value)).toMatch(/AI-assisted, unverified[\s\S]*Possible causes/);
    expect(text(shortRow.getCell(12).value)).toMatch(/Check the response status/);
    expect(shortRow.height).toBeGreaterThan(18);

    const longRow = rowOf(long.identifier);
    expect(text(longRow.getCell(2).value)).toBe('Excel long prompt bug <&> "quotes" ünïcødé 🚀');
    expect(text(longRow.getCell(13).value)).toMatch(/complete [\d,]+-character prompt is on the "AI Fix Prompts" sheet/);
    expect(longRow.getCell(13).value.hyperlink).toMatch(/^#'AI Fix Prompts'!I\d+$/);
    expect(rowOf(none.identifier).getCell(13).value || '').toBe('');

    const ps = wb.getWorksheet('AI Fix Prompts');
    expect(ps).toBeDefined();
    expect(ps.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    const parts = [];
    ps.eachRow((row, n) => { if (n > 1 && text(row.getCell(1).value) === long.identifier) parts.push(row.getCell(9).value); });
    expect(parts.length).toBeGreaterThan(1);
    parts.forEach((p) => expect(p.length).toBeLessThanOrEqual(32000));
    // eslint-disable-next-line no-control-regex
    expect(parts.join('\n')).toBe(longPrompt.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''));
    let shortFound = false;
    ps.eachRow((row, n) => {
      if (n > 1 && text(row.getCell(1).value) === short.identifier) {
        shortFound = true;
        expect(row.getCell(9).value).toBe(shortPrompt);
        expect(row.getCell(1).value.hyperlink).toMatch(/^#'Bugs'!A\d+$/);
      }
    });
    expect(shortFound).toBe(true);

    // Every exported bug is searchable on the sheet, including ones without a prompt
    let noneRow;
    ps.eachRow((row, n) => { if (n > 1 && text(row.getCell(1).value) === none.identifier) noneRow = row; });
    expect(noneRow).toBeDefined();
    expect(noneRow.getCell(3).value).toBe('Not generated');
    expect(noneRow.getCell(9).value).toMatch(/Generate Fix Prompt/);
    expect(noneRow.getCell(10).value.hyperlink).toMatch(new RegExp(`/issues/${none._id}$`));
    expect(ps.getRow(1).getCell(9).note).toBeTruthy(); // copy tip on the prompt header
  });

  test('the HTTP export endpoint still works and is org-scoped', async () => {
    const res = await auth(request(app).post('/api/v1/lab/reports/bugs.xlsx')).send({ project: project._id }).buffer(true)
      .parse((r, cb) => { const d = []; r.on('data', (c) => d.push(c)); r.on('end', () => cb(null, Buffer.concat(d))); });
    expect(res.status).toBe(200);
    expect(Number(res.headers['x-bug-count'])).toBeGreaterThan(0);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    expect(wb.getWorksheet('Bugs').getRow(1).getCell(13).value).toBe('AI Developer Fix Prompt');
    const other = await exportBugsWorkbook(B.org._id, { project: project._id });
    expect(other.count).toBe(0);
  });
});
