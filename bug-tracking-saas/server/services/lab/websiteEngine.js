/**
 * Deep Website Testing Engine (runs ONLY inside the lab worker process).
 *
 * Website → Pages → Sections → Elements → Test checks → Results
 *
 *  1. scanning     robots.txt + sitemap.xml (+ optional test-account login)
 *  2. discovering  same-origin BFS crawl bounded by maxPages / maxDepth; unsafe routes never visited
 *  3. per page     load/status/redirects, content, console + network evidence, assets, performance,
 *                  safe element interaction tests, form validation probes, responsive layouts,
 *                  axe-core accessibility, security headers, visual regression (if a baseline exists)
 *  4. generating   Gemini scenarios from the REAL element inventory → TestCases (pending review)
 *  5. executing    scenarios via the allow-listed scenarioRunner
 *  6. analyzing    Gemini explanations of real failures (labelled AI-assisted) + run summary
 *
 * Every TestingCheck written here is the outcome of something that actually executed. When something
 * could not be tested it is recorded as not_tested / blocked / needs_review with the reason.
 */
const crypto = require('crypto');
const { launchSession, VIEWPORTS } = require('./browserSession');
const scripts = require('./browserScripts');
const crawler = require('./crawlerService');
const ai = require('./ai/aiService');
const { runScenario, describeStep, DESTRUCTIVE_NAME } = require('./scenarioRunner');
const { saveArtifact } = require('./artifactStore');
const { decrypt } = require('./credentialVault');
const { TestingJob, TestingCheck, TestingPage } = require('../../models/TestingLab');
const { TestCase, TestResult } = require('../../models/Testing');

// One AI step (including the provider's own retries) may not hold a page longer than this.
const AI_STEP_CAP_MS = (parseInt(process.env.LAB_AI_STEP_TIMEOUT_SEC, 10) || 90) * 1000;
// After Gemini is unavailable, skip AI for this long, then try again (LAB_AI_COOLDOWN_SEC).
const AI_COOLDOWN_MS = (parseInt(process.env.LAB_AI_COOLDOWN_SEC, 10) || 60) * 1000;
// Outages tolerated in one job before AI is switched off for the rest of it (LAB_AI_MAX_PAUSES).
const AI_MAX_TRIPS = parseInt(process.env.LAB_AI_MAX_PAUSES, 10) || 3;
// Errors meaning "Gemini is overloaded / out of quota / unreachable": retrying on the next page won't help.
const isAiUnavailable = (e) => {
  const s = `${e?.code || ''} ${e?.status || ''} ${e?.message || ''}`;
  return /STEP_TIMEOUT|AI_TIMEOUT|AI_RATE_LIMITED|AI_AUTH_FAILED|\b(429|500|502|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|quota|timed out|ECONNRESET|ENOTFOUND|fetch failed/i.test(s);
};

const MAX_ELEMENTS_PER_PAGE = 150;
const MAX_LINK_CHECKS_PER_JOB = 200;
const MAX_SCREENSHOTS_PER_JOB = 120;
const MAX_SKIPPED_PAGE_RECORDS = 100;
const A11Y_SEVERITY = { critical: 'high', serious: 'medium', moderate: 'low', minor: 'low' };
const PRIORITY_TO_SEVERITY = { critical: 'high', high: 'medium', medium: 'low', low: 'low' };

const LEGACY_SCOPE = {
  health_check: ['page'], ui_testing: ['page', 'elements', 'responsive'], functional_testing: ['elements', 'ai_scenarios'],
  link_testing: ['page', 'elements'], form_testing: ['forms'], api_testing: ['page'], regression_testing: ['page', 'elements'],
};
const DEFAULT_SCOPE = ['page', 'elements', 'forms', 'responsive', 'accessibility', 'security_headers', 'ai_scenarios'];

const isPlaywrightAvailable = () => { try { require.resolve('playwright'); return true; } catch { return false; } };

const firstLine = (e) => String(e?.message || e || '').split('\n')[0].slice(0, 500);
const uniq = (arr) => [...new Set(arr)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Resolve effective config for both new-style and legacy (testingTypes) jobs. */
const resolveConfig = (job) => {
  const c = job.config || {};
  let scope = (c.scope && c.scope.length) ? [...c.scope] : null;
  if (!scope) scope = (job.testingTypes && job.testingTypes.length) ? uniq(job.testingTypes.flatMap((t) => LEGACY_SCOPE[t] || [])) : DEFAULT_SCOPE;
  if (!scope.includes('page')) scope.unshift('page'); // page load is the foundation of every other test
  return {
    scope: new Set(scope),
    maxPages: Math.min(Math.max(c.maxPages || 10, 1), 100),
    maxDepth: Math.min(Math.max(c.maxDepth ?? 2, 0), 5),
    viewports: (c.viewports && c.viewports.length) ? c.viewports : ['desktop', 'tablet', 'mobile'],
    authRequired: Boolean(c.authRequired),
    loginUrl: c.loginUrl,
    allowFormSubmission: Boolean(c.allowFormSubmission),
    aiPageLimit: Math.min(Math.max(c.aiPageLimit ?? 5, 0), 20),
    mode: c.mode || 'crawl',
    caseIds: (c.caseIds || []).map(String),
    onlyUrls: c.onlyUrls || [],
    routes: c.routes || [],
    maxElementTests: Math.min(Math.max(c.maxElementTestsPerPage ?? 40, 0), 200),
    visualRegression: Boolean(c.visualRegression),
  };
};

/**
 * @param {object} job  TestingJob document (with testCredentials.password selected)
 * @param {object} ctx  from jobContext.createJobContext
 * @returns {Promise<object>} run statistics (persisted by jobRunner)
 */
const runWebsiteJob = async (job, ctx, opts = {}) => {
  const holder = {};
  try {
    return await runWebsiteJobInner(job, ctx, holder, opts);
  } finally {
    if (holder.session) await holder.session.close().catch(() => {});
  }
};

const runWebsiteJobInner = async (job, ctx, holder, opts) => {
  if (!isPlaywrightAvailable()) {
    await TestingCheck.create({
      organization: ctx.orgId, job: ctx.jobId, project: ctx.projectId, checkType: 'page_load', name: 'Playwright availability',
      status: 'blocked', severity: 'critical', category: 'Runtime',
      errorMessage: 'Playwright is not installed on the worker. Run: npm install playwright && npx playwright install chromium',
    });
    return { playwrightMissing: true };
  }

  const cfg = resolveConfig(job);
  const entry = crawler.normaliseUrl(job.targetUrl);
  const origin = new URL(entry).origin;
  const creds = {
    username: job.testCredentials?.username || '',
    password: job.testCredentials?.password ? decrypt(job.testCredentials.password) : '',
  };
  if (creds.password) ctx.secrets.push(creds.password);
  const scrub = ctx.scrub;

  const stats = {
    pagesDiscovered: 0, pagesTested: 0, elementsDiscovered: 0, elementsTested: 0,
    testCasesGenerated: 0, testCasesExecuted: 0, screenshots: 0, linkChecks: 0,
  };
  const aiUsage = { requests: 0, failures: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const aiState = { configured: ai.isConfigured(), enabled: cfg.scope.has('ai_scenarios'), errors: [], pagesWithAi: 0, paused: false, pausedUntil: 0, trips: 0, skippedPages: 0 };
  // Circuit breaker with cool-down: when Gemini (every model in the fallback chain) is unavailable, skip AI for
  // AI_COOLDOWN_MS so rule-based tests keep moving, then try again on a later page. Demand spikes are usually
  // short. AI stops for the rest of the job only after AI_MAX_TRIPS outages, or at once for auth/key errors.
  const pauseAi = async (e) => {
    aiState.trips++;
    const auth = /AI_AUTH_FAILED|\b(401|403)\b|API key/i.test(`${e?.code || ''} ${e?.message || ''}`);
    if (auth || aiState.trips >= AI_MAX_TRIPS) {
      if (aiState.paused) return;
      aiState.paused = true;
      await ctx.log('warn', `Gemini is unavailable (${firstLine(e).slice(0, 140)}). ${auth ? 'The API key was rejected' : `This was outage ${aiState.trips} in this run`}, so AI steps are skipped for the rest of this job; rule-based tests continue.`);
      return;
    }
    aiState.pausedUntil = Date.now() + AI_COOLDOWN_MS;
    await ctx.log('warn', `Gemini is busy right now (${firstLine(e).slice(0, 140)}). Pausing AI for ${Math.round(AI_COOLDOWN_MS / 1000)}s, then retrying on a later page; rule-based tests continue.`);
  };
  const aiAvailable = () => !aiState.paused && Date.now() >= aiState.pausedUntil;
  const linkCache = new Map(); // url -> {status, ok, error}
  const pageStatusByUrl = new Map();
  let securityChecked = false;

  const session = await launchSession({ browser: job.browser || 'chromium', targetUrl: entry, viewport: 'desktop', allowHostPorts: opts.allowHostPorts || [] });
  holder.session = session;
  // Cancel/timeout closes the browser at once, so an in-flight navigation or interaction stops immediately.
  ctx.onAbort?.(() => session.close());
  await ctx.log('info', `Browser launched (${job.browser}${session.pinnedIp ? `, host pinned to ${session.pinnedIp}` : ''})`);

  // ─── helpers ───────────────────────────────────────────────────────────────
  const addCheck = async (c) => {
    const doc = {
      organization: ctx.orgId, job: ctx.jobId, project: ctx.projectId, origin: 'rule', ...c,
      name: scrub(c.name).slice(0, 500),
      description: c.description ? scrub(c.description).slice(0, 2000) : undefined,
      errorMessage: c.errorMessage ? scrub(c.errorMessage).slice(0, 5000) : undefined,
      actualResult: c.actualResult ? scrub(c.actualResult).slice(0, 2000) : undefined,
      expectedResult: c.expectedResult ? String(c.expectedResult).slice(0, 2000) : undefined,
      stackTrace: c.stackTrace ? scrub(c.stackTrace).slice(0, 10000) : undefined,
      consoleLogs: (c.consoleLogs || []).slice(0, 20).map((l) => scrub(l).slice(0, 2000)),
      networkErrors: (c.networkErrors || []).slice(0, 20).map((l) => scrub(l).slice(0, 2000)),
      steps: (c.steps || []).slice(0, 20).map((s) => scrub(s).slice(0, 1000)),
    };
    return TestingCheck.create(doc);
  };

  const shot = async (page, description, opts = {}) => {
    if (stats.screenshots >= MAX_SCREENSHOTS_PER_JOB) return null;
    try {
      const mask = opts.maskPasswords ? [page.locator('input[type=password]')] : [];
      const buffer = await page.screenshot({ fullPage: false, timeout: 10000, mask, animations: 'disabled' });
      stats.screenshots++;
      const art = await saveArtifact({ orgId: ctx.orgId, jobId: ctx.jobId, projectId: ctx.projectId, type: 'screenshot', ext: 'png', buffer, description, viewport: opts.viewport, pageUrl: opts.pageUrl });
      return { id: art._id, buffer };
    } catch { return null; }
  };

  const gotoPage = async (page, url) => {
    let response = null;
    let navError = null;
    const t0 = Date.now();
    try {
      response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForLoadState('load', { timeout: 15000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    } catch (e) { navError = firstLine(e); }
    const wallMs = Date.now() - t0;
    const timing = await page.evaluate(() => {
      const n = performance.getEntriesByType('navigation')[0];
      return n ? { ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) } : null;
    }).catch(() => null);
    const chain = [];
    if (response) {
      let r = response.request().redirectedFrom();
      while (r) { chain.unshift(r.url()); r = r.redirectedFrom(); }
    }
    return { response, navError, wallMs, timing, chain };
  };

  const inventory = async (page) => {
    let inv = await page.evaluate(scripts.inventoryPage, MAX_ELEMENTS_PER_PAGE);
    if (inv.textLength < 30 && inv.elements.length < 3) { // SPA may still be hydrating
      await sleep(1500);
      inv = await page.evaluate(scripts.inventoryPage, MAX_ELEMENTS_PER_PAGE);
    }
    return inv;
  };

  const linkStatus = async (url) => {
    if (pageStatusByUrl.has(url)) return pageStatusByUrl.get(url);
    if (linkCache.has(url)) return linkCache.get(url);
    if (stats.linkChecks >= MAX_LINK_CHECKS_PER_JOB) return { limited: true };
    stats.linkChecks++;
    const r = await session.safeFetch(url, { method: 'HEAD', timeout: 12000 });
    const out = { status: r.status, ok: r.ok, error: r.error, blocked: r.blocked };
    linkCache.set(url, out);
    return out;
  };

  // ─── 1. scanning: robots + sitemap ─────────────────────────────────────────
  await ctx.setStatus('running', 'Scanning website (robots.txt, sitemap.xml)…');
  await ctx.progress({ phase: 'scanning', currentPage: entry });
  let robots = { rules: [], sitemaps: [] };
  const robotsRes = await session.safeFetch(`${origin}/robots.txt`, { readBody: true });
  if (robotsRes.ok && robotsRes.body && !/<html/i.test(robotsRes.body.slice(0, 500))) {
    robots = crawler.parseRobots(robotsRes.body);
    await ctx.log('info', `robots.txt: ${robots.rules.length} rule(s), ${robots.sitemaps.length} sitemap(s)`);
  } else {
    await ctx.log('info', 'No robots.txt found (crawling with default safety rules)');
  }
  const sitemapUrls = [];
  if (cfg.mode === 'crawl') {
    const smCandidates = uniq([...robots.sitemaps, `${origin}/sitemap.xml`]).slice(0, 3);
    for (const sm of smCandidates) {
      try { if (new URL(sm).origin !== origin) continue; } catch { continue; }
      const r = await session.safeFetch(sm, { readBody: true });
      if (!r.ok || !r.body) continue;
      const parsed = crawler.parseSitemap(r.body);
      const locs = parsed.isIndex ? [] : parsed.locs;
      if (parsed.isIndex) {
        for (const child of parsed.locs.slice(0, 3)) {
          try { if (new URL(child).origin !== origin) continue; } catch { continue; }
          const cr = await session.safeFetch(child, { readBody: true });
          if (cr.ok && cr.body) locs.push(...crawler.parseSitemap(cr.body).locs);
        }
      }
      for (const l of locs) {
        const c = crawler.classifyLink(l, origin, origin, robots);
        if (c.action === 'crawl') sitemapUrls.push(c.url);
      }
      await ctx.log('info', `Sitemap ${sm}: ${locs.length} URL(s)`);
      if (sitemapUrls.length) break;
    }
  }

  // ─── optional login with test account ──────────────────────────────────────
  if (cfg.authRequired && creds.username && cfg.loginUrl) {
    await ctx.checkpoint();
    await loginWithTestAccount();
  } else if (cfg.authRequired) {
    await addCheck({
      checkType: 'auth_login', name: 'Login with test account', status: 'blocked', severity: 'medium', category: 'Functional',
      url: cfg.loginUrl || entry, errorMessage: 'Authentication was marked as required but no login URL / test credentials were provided. Authenticated pages were not tested.',
    });
  }

  async function loginWithTestAccount() {
    const { page, evidence } = await session.openPage();
    const loginUrl = crawler.normaliseUrl(cfg.loginUrl, entry);
    const steps = [`Open ${loginUrl}`, 'Enter the configured test username', 'Enter the configured test password', 'Submit the login form'];
    try {
      if (!loginUrl || new URL(loginUrl).origin !== origin) throw new Error('Login URL must be on the same site as the target URL');
      await gotoPage(page, loginUrl);
      const pw = page.locator('input[type=password]').first();
      if (!(await pw.count())) throw new Error('No password field found on the login page');
      const user = page.locator('input[type=email], input[autocomplete=username], input[name*=user i], input[name*=email i], input[id*=user i], input[id*=email i], input[name*=login i], input[type=text]').first();
      if (!(await user.count())) throw new Error('No username/email field found on the login page');
      await user.fill(creds.username, { timeout: 8000 });
      await pw.fill(creds.password, { timeout: 8000 });
      const before = page.url();
      await pw.press('Enter');
      await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      const stillOnForm = await page.locator('input[type=password]').first().isVisible().catch(() => false);
      const moved = page.url() !== before;
      const s = await shot(page, 'After login attempt', { maskPasswords: true });
      if (!stillOnForm || moved) {
        await addCheck({ checkType: 'auth_login', name: 'Login with test account', status: 'passed', severity: 'info', category: 'Functional', url: loginUrl, steps,
          expectedResult: 'User is signed in and leaves the login form', actualResult: `Login form submitted; now at ${page.url()}`, screenshotArtifact: s?.id });
        await ctx.log('info', 'Test-account login succeeded; authenticated pages will be crawled with this session');
      } else {
        await addCheck({ checkType: 'auth_login', name: 'Login with test account', status: 'failed', severity: 'high', category: 'Functional', url: loginUrl, steps,
          expectedResult: 'User is signed in and leaves the login form', actualResult: 'The login form is still displayed after submitting the configured test credentials',
          consoleLogs: evidence.consoleErrors, screenshotArtifact: s?.id });
        await ctx.log('warn', 'Test-account login did not succeed; continuing unauthenticated');
      }
    } catch (e) {
      await addCheck({ checkType: 'auth_login', name: 'Login with test account', status: 'blocked', severity: 'medium', category: 'Functional', url: cfg.loginUrl, steps, errorMessage: firstLine(e) });
      await ctx.log('warn', `Login step blocked: ${firstLine(e)}`);
    } finally {
      await page.close().catch(() => {});
    }
  }

  // ─── 2. discovery + per-page testing ───────────────────────────────────────
  const visited = new Set();
  const queued = new Set();
  const queue = [];
  const enqueue = (url, depth, source) => {
    if (!url || queued.has(url) || visited.has(url)) return;
    queued.add(url);
    queue.push({ url, depth, source });
  };

  if (cfg.mode === 'crawl') {
    enqueue(entry, 0, 'entry');
    for (const r of cfg.routes) {
      const c = crawler.classifyLink(r, entry, origin, robots);
      if (c.action === 'crawl') enqueue(c.url, 1, 'link');
    }
    sitemapUrls.slice(0, 500).forEach((u) => enqueue(u, 1, 'sitemap'));
  } else if (cfg.mode === 'rerun') {
    for (const u of cfg.onlyUrls) {
      const c = crawler.classifyLink(u, entry, origin, robots);
      if (c.action === 'crawl') enqueue(c.url, cfg.maxDepth, 'link'); // depth = max → no further crawling
    }
  }

  await ctx.progress({ phase: 'discovering', pagesDiscovered: queue.length });

  while (queue.length && stats.pagesTested < cfg.maxPages) {
    await ctx.checkpoint();
    const item = queue.shift();
    if (visited.has(item.url)) continue;
    visited.add(item.url);
    // A link that already answered 4xx/5xx was recorded as a broken_link failure on the page that links to it;
    // opening it as a page would only duplicate that finding.
    const known = item.source === 'link' ? linkCache.get(item.url) : null;
    if (known && known.status >= 400) {
      await ctx.log('info', `Not crawling ${item.url}: already reported as a broken link (HTTP ${known.status})`);
      continue;
    }
    stats.pagesDiscovered = visited.size + queue.length;
    const pct = 10 + Math.round((stats.pagesTested / cfg.maxPages) * 70);
    await ctx.progress({ phase: 'executing', percent: pct, currentPage: item.url, pagesDiscovered: stats.pagesDiscovered, pagesTested: stats.pagesTested });
    await ctx.setStatus('running', `Testing page ${stats.pagesTested + 1}/${Math.min(cfg.maxPages, stats.pagesDiscovered)}: ${item.url}`);
    const pageStarted = Date.now();
    await ctx.log('info', `Testing page ${stats.pagesTested + 1}/${Math.min(cfg.maxPages, stats.pagesDiscovered)}: ${item.url} (${Math.round(ctx.remainingMs() / 1000)}s of the time limit left)`);
    try {
      await testPage(item);
      await ctx.log('info', `Finished ${item.url} in ${Math.round((Date.now() - pageStarted) / 1000)}s`);
    } catch (e) {
      if (e && e.reason) throw e; // JobStopped → bubble up (partial results already saved)
      if (ctx.stopReason) await ctx.checkpoint(); // browser was closed by an abort → stop, don't log a page error
      await ctx.log('error', `Page ${item.url} errored: ${firstLine(e)}`);
      await TestingPage.updateOne({ job: ctx.jobId, url: item.url }, { $set: { status: 'error', skipReason: firstLine(e) } }).catch(() => {});
    }
    stats.pagesTested++;
  }

  // Pages found but not tested because of the page limit — recorded, never counted as passed
  if (queue.length) {
    const leftovers = queue.filter((q) => !visited.has(q.url)).slice(0, MAX_SKIPPED_PAGE_RECORDS);
    for (const q of leftovers) {
      await TestingPage.updateOne(
        { job: ctx.jobId, url: q.url },
        { $setOnInsert: { organization: ctx.orgId, project: ctx.projectId, job: ctx.jobId, url: q.url, path: new URL(q.url).pathname, module: crawler.moduleOf(q.url), depth: q.depth, source: q.source, status: 'skipped', skipReason: `Not tested: page limit (${cfg.maxPages}) reached` } },
        { upsert: true }
      ).catch(() => {});
    }
    await ctx.log('info', `${queue.length} discovered page(s) not tested because the page limit (${cfg.maxPages}) was reached`);
  }

  async function testPage(item) {
    const pageDoc = await TestingPage.findOneAndUpdate(
      { job: ctx.jobId, url: item.url },
      { $setOnInsert: { organization: ctx.orgId, project: ctx.projectId, job: ctx.jobId, url: item.url, path: new URL(item.url).pathname, module: crawler.moduleOf(item.url), depth: item.depth, source: item.source }, $set: { status: 'testing' } },
      { upsert: true, new: true }
    );
    const base = { page: pageDoc._id, url: item.url, module: pageDoc.module, viewport: 'desktop' };
    const isEntry = item.source === 'entry';
    const { page, evidence } = await session.openPage();
    const counts = { checks: 0, passed: 0, failed: 0, blocked: 0, needsReview: 0 };
    const record = async (c) => {
      const d = await addCheck({ ...base, ...c });
      counts.checks++;
      if (c.status === 'passed') counts.passed++;
      else if (['failed', 'warning'].includes(c.status)) counts.failed++;
      else if (c.status === 'blocked') counts.blocked++;
      else if (c.status === 'needs_review') counts.needsReview++;
      return d;
    };

    try {
      // ── load ──
      const nav = await gotoPage(page, item.url);
      const status = nav.response ? nav.response.status() : 0;
      const finalUrl = crawler.normaliseUrl(page.url()) || page.url();
      pageStatusByUrl.set(item.url, { status, ok: status > 0 && status < 400 });
      const loadSteps = [`Open ${job.browser} at ${VIEWPORTS.desktop.width}x${VIEWPORTS.desktop.height}`, `Navigate to ${item.url}`];

      if (nav.navError && !nav.response) {
        const s = await shot(page, 'Navigation error');
        await record({ checkType: 'page_load', name: `Page failed to load: ${pageDoc.path}`, status: 'failed', severity: isEntry ? 'critical' : 'high', category: 'Functional',
          steps: loadSteps, expectedResult: 'Page loads successfully', actualResult: 'Navigation failed', errorMessage: nav.navError, screenshotArtifact: s?.id,
          networkErrors: evidence.failedRequests.map((r) => `${r.method} ${r.url} — ${r.error}`) });
        await finishPage(pageDoc, { status: 'failed', httpStatus: 0, loadMs: nav.wallMs, counts, elements: [], sections: [], title: '' });
        return;
      }

      // redirects
      let finalOrigin = origin;
      try { finalOrigin = new URL(finalUrl).origin; } catch { /* keep */ }
      if (finalOrigin !== origin) {
        await record({ checkType: 'redirect', name: `Redirects off-site: ${pageDoc.path}`, status: 'warning', severity: 'medium', category: 'Security', steps: loadSteps,
          expectedResult: 'Internal page stays on the authorized site', actualResult: `Redirected to ${finalUrl}`, rawData: { chain: nav.chain } });
        await finishPage(pageDoc, { status: 'skipped', skipReason: `Redirects outside the authorized site (${finalOrigin}) — not tested`, httpStatus: status, redirectChain: nav.chain, counts });
        return;
      }
      if (finalUrl !== item.url) {
        if (visited.has(finalUrl) && finalUrl !== entry) {
          await record({ checkType: 'redirect', name: `Duplicate route: ${pageDoc.path} → ${new URL(finalUrl).pathname}`, status: 'passed', severity: 'info', category: 'Functional',
            actualResult: `Redirects to an already-tested page (${finalUrl})`, rawData: { chain: nav.chain } });
          await finishPage(pageDoc, { status: 'skipped', skipReason: `Duplicate of ${finalUrl}`, httpStatus: status, redirectChain: nav.chain, counts });
          return;
        }
        visited.add(finalUrl);
        const hops = nav.chain.length;
        await record({ checkType: 'redirect', name: `Redirect: ${pageDoc.path} → ${new URL(finalUrl).pathname}`, status: hops > 3 ? 'warning' : 'passed', severity: hops > 3 ? 'low' : 'info', category: 'Performance',
          expectedResult: 'At most 3 redirect hops', actualResult: `${hops} redirect hop(s) to ${finalUrl}`, rawData: { chain: nav.chain } });
      }

      // HTTP status
      if (status >= 400) {
        const s = await shot(page, `HTTP ${status}`);
        await record({ checkType: 'http_status', name: `HTTP ${status} on ${pageDoc.path}`, status: 'failed', severity: isEntry || status >= 500 ? 'critical' : 'high', category: status >= 500 ? 'Runtime' : 'Functional',
          steps: loadSteps, expectedResult: 'HTTP 2xx/3xx response', actualResult: `HTTP ${status}`, screenshotArtifact: s?.id });
      } else {
        await record({ checkType: 'http_status', name: `Page responds (HTTP ${status})`, status: 'passed', severity: 'info', category: 'Functional', steps: loadSteps, expectedResult: 'HTTP 2xx/3xx response', actualResult: `HTTP ${status}` });
      }

      const inv = await inventory(page);
      const desktopShot = await shot(page, `Page: ${pageDoc.path}`, { viewport: 'desktop', pageUrl: item.url });

      // content
      if (inv.textLength < 30 && !inv.hasMedia && inv.elements.length < 3) {
        await record({ checkType: 'page_content', name: `Blank page: ${pageDoc.path}`, status: 'failed', severity: 'high', category: 'UI', steps: loadSteps,
          expectedResult: 'Page renders visible content', actualResult: `Only ${inv.textLength} characters of text and no media/controls rendered`, screenshotArtifact: desktopShot?.id,
          consoleLogs: evidence.consoleErrors });
      } else {
        await record({ checkType: 'page_content', name: 'Page renders visible content', status: 'passed', severity: 'info', category: 'UI', actualResult: `${inv.textLength} characters, ${inv.elements.length} interactive elements` });
      }
      await record(inv.title.trim()
        ? { checkType: 'page_content', name: 'Page title present', status: 'passed', severity: 'info', category: 'UI', actualResult: `"${inv.title.slice(0, 120)}"` }
        : { checkType: 'page_content', name: `Missing page title: ${pageDoc.path}`, status: 'warning', severity: 'low', category: 'UI', expectedResult: 'Non-empty <title>', actualResult: 'document.title is empty' });
      const h1 = inv.headings.filter((h) => h.level === 1);
      await record(h1.length
        ? { checkType: 'page_content', name: 'Main heading (h1) present', status: 'passed', severity: 'info', category: 'UI', actualResult: `"${h1[0].text}"` }
        : { checkType: 'page_content', name: `No main heading (h1): ${pageDoc.path}`, status: 'warning', severity: 'low', category: 'Accessibility', expectedResult: 'Exactly one <h1> describing the page', actualResult: 'No <h1> found' });

      // performance
      const loadMs = nav.timing?.load > 0 ? nav.timing.load : nav.wallMs;
      const perfStatus = loadMs > 8000 ? 'failed' : loadMs > 4000 ? 'warning' : 'passed';
      await record({ checkType: 'performance', name: perfStatus === 'passed' ? `Page load time ${loadMs} ms` : `Slow page load (${loadMs} ms): ${pageDoc.path}`, status: perfStatus,
        severity: perfStatus === 'failed' ? 'medium' : perfStatus === 'warning' ? 'low' : 'info', category: 'Performance', durationMs: loadMs,
        expectedResult: 'Load event within 4000 ms', actualResult: `load=${loadMs} ms${nav.timing ? `, TTFB=${nav.timing.ttfb} ms, DOMContentLoaded=${nav.timing.dcl} ms` : ''}`, rawData: nav.timing });

      // console + JS errors observed during load
      for (const pe of dedupeBy(evidence.pageErrors, (e) => e.message).slice(0, 5)) {
        await record({ checkType: 'js_error', name: `Uncaught JavaScript error on ${pageDoc.path}`, status: 'failed', severity: 'high', category: 'Runtime', steps: [...loadSteps, 'Open DevTools → Console'],
          expectedResult: 'No uncaught exceptions', actualResult: pe.message, errorMessage: pe.message, stackTrace: pe.stack, screenshotArtifact: desktopShot?.id });
      }
      const consoleOnly = evidence.consoleErrors.filter((m) => !/^Failed to load resource/i.test(m));
      if (consoleOnly.length) {
        await record({ checkType: 'console_error', name: `${consoleOnly.length} console error(s) on ${pageDoc.path}`, status: 'failed', severity: 'medium', category: 'Runtime', steps: [...loadSteps, 'Open DevTools → Console'],
          expectedResult: 'No console errors', actualResult: consoleOnly[0], errorMessage: consoleOnly.slice(0, 3).join('\n'), consoleLogs: consoleOnly });
      } else if (!evidence.pageErrors.length) {
        await record({ checkType: 'console_error', name: 'No console / JavaScript errors during load', status: 'passed', severity: 'info', category: 'Runtime' });
      }

      // network + assets
      await networkChecks(page, evidence, inv, record, loadSteps, item.url, desktopShot);

      // security headers (entry document, once per job)
      if (cfg.scope.has('security_headers') && !securityChecked && nav.response) {
        securityChecked = true;
        await securityHeaderChecks(nav.response, record);
      }

      // discovered links → crawl queue
      const elements = inv.elements.map((e) => ({ kind: e.kind, role: e.role, name: e.name, selector: e.selector, section: e.section, href: e.href, interactive: true, testStatus: 'not_tested', _raw: e }));
      for (const el of elements) {
        if (el.kind !== 'link') continue;
        const c = crawler.classifyLink(el._raw.rawHref, page.url(), origin, robots);
        el._link = c;
        if (c.action === 'crawl' && cfg.mode === 'crawl' && item.depth + 1 <= cfg.maxDepth) enqueue(c.url, item.depth + 1, 'link');
      }
      stats.pagesDiscovered = visited.size + queue.length;
      await ctx.progress({ pagesDiscovered: stats.pagesDiscovered });

      // element-level tests
      if (cfg.scope.has('elements')) await elementTests(page, evidence, inv, elements, record, item.url);
      else elements.forEach((e) => { e.skipReason = 'Element testing not in scope for this run'; });

      // forms
      if (cfg.scope.has('forms') && inv.forms.length) await formTests(page, evidence, inv, record, item.url);

      // responsive
      if (cfg.scope.has('responsive') || cfg.visualRegression) await responsiveTests(page, record, inv, item.url);

      // accessibility
      if (cfg.scope.has('accessibility')) await accessibilityTests(page, record);

      // visual regression against an approved baseline
      if (cfg.visualRegression && desktopShot?.buffer) await visualCheck(desktopShot, record, item.url);

      // AI scenarios from the real inventory
      if (aiState.enabled && aiState.configured && !aiState.paused && aiState.pagesWithAi < cfg.aiPageLimit && cfg.mode === 'crawl') {
        if (!aiAvailable()) {
          aiState.skippedPages++;
          await ctx.log('info', `AI scenarios skipped for ${item.url}: Gemini is cooling down for ${Math.ceil((aiState.pausedUntil - Date.now()) / 1000)}s more`);
        } else {
          aiState.pagesWithAi++;
          // An outage does not use up the "pages sent to Gemini" budget, so a later page can still get AI scenarios.
          if ((await aiScenarios(pageDoc, inv, item.url, record)) === false) aiState.pagesWithAi--;
        }
      }

      await finishPage(pageDoc, {
        status: counts.failed ? 'failed' : 'tested', httpStatus: status, loadMs, title: inv.title.slice(0, 500), redirectChain: nav.chain,
        sections: inv.sections, elements, counts, screenshotArtifact: desktopShot?.id,
      });
    } finally {
      await page.close().catch(() => {});
    }
  }

  async function finishPage(pageDoc, { status, skipReason, httpStatus, loadMs, title, redirectChain, sections, elements = [], counts, screenshotArtifact }) {
    const clean = elements.map(({ _raw, _link, ...e }) => ({ ...e, name: scrub(e.name || '').slice(0, 300), skipReason: e.skipReason ? String(e.skipReason).slice(0, 500) : undefined }));
    const tested = clean.filter((e) => e.testStatus !== 'not_tested').length;
    stats.elementsDiscovered += clean.length;
    stats.elementsTested += tested;
    await TestingPage.updateOne({ _id: pageDoc._id }, {
      $set: {
        status, skipReason, httpStatus, loadMs, title, redirectChain, sections: sections || [], elements: clean, screenshotArtifact,
        counts: {
          elements: clean.length, testCases: counts.checks, executed: counts.checks - counts.blocked, passed: counts.passed, failed: counts.failed,
          blocked: counts.blocked, needsReview: counts.needsReview, notTested: clean.length - tested, elementsTested: tested,
        },
      },
    });
  }

  async function networkChecks(page, evidence, inv, record, loadSteps, pageUrl, s) {
    const http = evidence.httpErrors.filter((h) => !(h.type === 'document' && crawler.normaliseUrl(h.url) === pageUrl));
    const groups = {
      critical: http.filter((h) => ['script', 'stylesheet'].includes(h.type)),
      api: http.filter((h) => ['xhr', 'fetch'].includes(h.type)),
      media: http.filter((h) => ['image', 'font', 'media'].includes(h.type) && !/favicon\.ico/i.test(h.url)),
    };
    const fmt = (h) => `${h.method} ${h.url} → HTTP ${h.status}${h.error ? ` (${h.error})` : ''}`;
    if (groups.critical.length) {
      await record({ checkType: 'asset_load', name: `${groups.critical.length} script/stylesheet asset(s) failed to load`, status: 'failed', severity: 'high', category: 'UI', steps: [...loadSteps, 'Open DevTools → Network'],
        expectedResult: 'All JS/CSS assets load (HTTP 200)', actualResult: fmt(groups.critical[0]), networkErrors: groups.critical.map(fmt), screenshotArtifact: s?.id });
    }
    if (groups.api.length) {
      const has5xx = groups.api.some((h) => h.status >= 500);
      const authOnly = groups.api.every((h) => [401, 403].includes(h.status));
      await record({ checkType: 'network_error', name: `${groups.api.length} API request(s) failed on page load`, status: authOnly ? 'warning' : 'failed', severity: has5xx ? 'high' : authOnly ? 'low' : 'medium', category: 'API',
        steps: [...loadSteps, 'Open DevTools → Network → Fetch/XHR'], expectedResult: 'API calls made during page load succeed', actualResult: fmt(groups.api[0]), networkErrors: groups.api.map(fmt) });
    }
    if (groups.media.length || inv.brokenImages.length) {
      const items = uniq([...groups.media.map(fmt), ...inv.brokenImages.map((u) => `Broken image (naturalWidth=0): ${u}`)]);
      await record({ checkType: 'asset_load', name: `${items.length} image/font/media asset(s) failed`, status: 'failed', severity: 'low', category: 'UI',
        expectedResult: 'All images and fonts load', actualResult: items[0], networkErrors: items, screenshotArtifact: s?.id });
    }
    const netFails = evidence.failedRequests.filter((r) => r.type !== 'document');
    if (netFails.length) {
      const items = netFails.map((r) => `${r.method} ${r.url} [${r.type}] — ${r.error}`);
      await record({ checkType: 'network_error', name: `${netFails.length} request(s) failed at network level`, status: 'failed', severity: netFails.some((r) => ['script', 'stylesheet', 'fetch', 'xhr'].includes(r.type)) ? 'medium' : 'low',
        category: 'Runtime', expectedResult: 'All requests complete', actualResult: items[0], networkErrors: items });
    }
    if (!http.length && !netFails.length && !inv.brokenImages.length) {
      await record({ checkType: 'asset_load', name: 'All assets and API calls loaded', status: 'passed', severity: 'info', category: 'UI', actualResult: `${inv.imageCount} image(s); no failed requests` });
    }
    if (session.blockedRequests.length) {
      await ctx.log('warn', `${session.blockedRequests.length} request(s) to private/internal addresses were blocked by the SSRF guard`);
    }
  }

  async function securityHeaderChecks(response, record) {
    const h = response.headers();
    const isHttps = response.url().startsWith('https:');
    const missing = (name, sev, why, expected) => record({ checkType: 'security_header', name: `Missing security header: ${name}`, status: 'warning', severity: sev, category: 'Security',
      expectedResult: expected, actualResult: `${name} header not present on ${response.url()}`, description: why });
    if (!isHttps) await record({ checkType: 'security_header', name: 'Site served over plain HTTP', status: 'warning', severity: 'medium', category: 'Security', expectedResult: 'HTTPS', actualResult: response.url() });
    else if (!h['strict-transport-security']) await missing('Strict-Transport-Security', 'low', 'Without HSTS, browsers may connect over HTTP first (downgrade risk).', 'Strict-Transport-Security: max-age=31536000');
    if (!h['content-security-policy']) await missing('Content-Security-Policy', 'medium', 'A CSP reduces the impact of XSS by restricting script sources.', 'A restrictive Content-Security-Policy');
    if ((h['x-content-type-options'] || '').toLowerCase() !== 'nosniff') await missing('X-Content-Type-Options', 'low', 'Prevents MIME-type sniffing.', 'X-Content-Type-Options: nosniff');
    if (!h['x-frame-options'] && !/frame-ancestors/i.test(h['content-security-policy'] || '')) await missing('X-Frame-Options / frame-ancestors', 'low', 'Protects against clickjacking.', 'X-Frame-Options: DENY or CSP frame-ancestors');
    if (!h['referrer-policy']) await missing('Referrer-Policy', 'low', 'Controls how much referrer information is leaked.', 'Referrer-Policy: strict-origin-when-cross-origin');
    const disclosed = ['server', 'x-powered-by', 'x-aspnet-version'].filter((k) => h[k] && /\d/.test(h[k]));
    if (disclosed.length) {
      await record({ checkType: 'security_header', name: 'Server version disclosed in headers', status: 'warning', severity: 'low', category: 'Security',
        expectedResult: 'No version numbers in response headers', actualResult: disclosed.map((k) => `${k}: ${h[k]}`).join('; ') });
    }
    const cookies = await session.context.cookies(origin).catch(() => []);
    const weak = cookies.filter((c) => (isHttps && !c.secure) || (/sess|auth|token|sid/i.test(c.name) && !c.httpOnly));
    if (weak.length) {
      await record({ checkType: 'security_header', name: `${weak.length} cookie(s) missing Secure/HttpOnly flags`, status: 'warning', severity: 'medium', category: 'Security',
        expectedResult: 'Session cookies set with Secure and HttpOnly', actualResult: weak.map((c) => `${c.name} (secure=${c.secure}, httpOnly=${c.httpOnly}, sameSite=${c.sameSite})`).join('; ') });
    }
    const ok = ['content-security-policy', 'x-content-type-options', 'referrer-policy', 'strict-transport-security'].filter((k) => h[k]);
    if (ok.length) await record({ checkType: 'security_header', name: `Security headers present: ${ok.join(', ')}`, status: 'passed', severity: 'info', category: 'Security' });
  }

  async function elementTests(page, evidence, inv, elements, record, pageUrl) {
    const passedByKind = {};
    let interactionBudget = cfg.maxElementTests;
    let tagsValid = true; // data-maac-el tags are lost if the page navigates/reloads

    const retag = async () => {
      await gotoPage(page, pageUrl);
      await page.evaluate(scripts.inventoryPage, MAX_ELEMENTS_PER_PAGE).catch(() => null);
      tagsValid = true;
    };
    const pass = (el, detail) => { el.testStatus = 'passed'; passedByKind[el.kind] = (passedByKind[el.kind] || 0) + 1; if (detail) el.skipReason = detail; };

    for (const el of elements) {
      await ctx.checkpoint();
      const raw = el._raw;
      const elSteps = [`Navigate to ${pageUrl}`, `Locate ${el.kind} "${el.name || el.selector}" (${el.section})`];
      const elInfo = { kind: el.kind, role: el.role, name: el.name, selector: el.selector };

      // ── links: verify target status without clicking ──
      if (el.kind === 'link') {
        const c = el._link || { action: 'ignore', reason: 'no href' };
        if (c.action === 'ignore') { el.skipReason = `Not a navigational link (${c.reason})`; continue; }
        if (c.action === 'external') { el.skipReason = 'External link — outside the authorized scope, not requested'; continue; }
        if (c.action === 'skip' && /destructive|robots/i.test(c.reason)) { el.skipReason = c.reason; continue; }
        const st = await linkStatus(c.url);
        if (st.limited) { el.skipReason = `Link-check limit (${MAX_LINK_CHECKS_PER_JOB}) reached`; continue; }
        if (st.blocked) { el.skipReason = 'Blocked by SSRF guard'; continue; }
        if (st.ok) { pass(el); continue; }
        el.testStatus = 'failed';
        await record({ checkType: 'broken_link', name: `Broken link "${(el.name || c.url).slice(0, 80)}" → ${st.status ? `HTTP ${st.status}` : 'unreachable'}`, status: 'failed',
          severity: st.status >= 500 ? 'high' : 'medium', category: 'Functional', section: el.section, element: elInfo, url: pageUrl, steps: [...elSteps, `Follow the link to ${c.url}`],
          expectedResult: 'Link target responds with HTTP 2xx/3xx', actualResult: st.status ? `HTTP ${st.status}` : st.error, errorMessage: `${c.url} → ${st.status ? `HTTP ${st.status}` : st.error}` });
        continue;
      }

      if (!raw.visible) { el.skipReason = 'Not visible at desktop viewport (may live in a collapsed menu)'; continue; }
      if (raw.disabled) { el.skipReason = 'Disabled'; continue; }
      if (interactionBudget <= 0) { el.skipReason = `Per-page interaction limit (${cfg.maxElementTests}) reached`; continue; }
      if (!tagsValid) await retag();
      const loc = page.locator(`[data-maac-el="${raw.idx}"]`);
      if (!(await loc.count().catch(() => 0))) { el.skipReason = 'Element no longer present (dynamic DOM)'; continue; }
      interactionBudget--;
      const errsBefore = evidence.pageErrors.length;

      try {
        // ── disclosure widgets: click and verify an observable state change ──
        if (['accordion', 'tab', 'menu', 'dialog-trigger'].includes(el.kind)) {
          if (DESTRUCTIVE_NAME.test(el.name || '')) { el.skipReason = 'Potentially destructive control — not clicked'; interactionBudget++; continue; }
          const before = await page.evaluate(scripts.elementState, raw.idx);
          const urlBefore = page.url();
          await loc.click({ timeout: 5000 });
          await sleep(350);
          const after = await page.evaluate(scripts.elementState, raw.idx).catch(() => null);
          const newErrors = evidence.pageErrors.slice(errsBefore);
          if (page.url() !== urlBefore) { tagsValid = false; }
          if (newErrors.length) {
            el.testStatus = 'failed';
            const s = await shot(page, `JS error after clicking ${el.name}`);
            await record({ checkType: 'element_interaction', name: `JavaScript error when using ${el.kind} "${(el.name || '').slice(0, 60)}"`, status: 'failed', severity: 'high', category: 'Functional',
              section: el.section, element: elInfo, steps: [...elSteps, 'Click it'], expectedResult: 'Control toggles without errors', actualResult: newErrors[0].message,
              errorMessage: newErrors[0].message, stackTrace: newErrors[0].stack, screenshotArtifact: s?.id });
          } else if (page.url() !== urlBefore) {
            pass(el, `Navigated to ${page.url()}`);
          } else if (after && stateChanged(before, after)) {
            pass(el);
          } else {
            el.testStatus = 'needs_review';
            await record({ checkType: 'element_interaction', name: `No observable change after clicking ${el.kind} "${(el.name || '').slice(0, 60)}"`, status: 'needs_review', severity: 'low', category: 'Functional',
              section: el.section, element: elInfo, steps: [...elSteps, 'Click it'], expectedResult: 'Expected behaviour unknown — control declares aria-expanded/haspopup but nothing observable changed',
              actualResult: 'aria-expanded / aria-selected / controlled region / dialogs unchanged' });
          }
          if (after && before && after.dialogs > before.dialogs) await page.keyboard.press('Escape').catch(() => {});
          continue;
        }

        // ── text-like inputs: fill a probe value, verify, restore ──
        if (['input', 'email', 'password', 'search', 'number', 'url', 'tel', 'textarea', 'date'].includes(el.kind)) {
          if (raw.readOnly) { el.skipReason = 'Read-only'; continue; }
          const probe = { email: 'qa.probe@example.com', number: '42', url: 'https://example.com', tel: '5550100', date: '2025-01-15', password: 'Probe#12345' }[el.kind] || 'MAAC test input';
          const original = await loc.inputValue({ timeout: 3000 }).catch(() => '');
          await loc.fill(probe, { timeout: 5000 });
          const got = await loc.inputValue({ timeout: 3000 }).catch(() => null);
          await loc.fill(original, { timeout: 5000 }).catch(() => {});
          if (got === probe) pass(el);
          else {
            el.testStatus = 'needs_review';
            await record({ checkType: 'element_interaction', name: `Input "${(el.name || el.selector).slice(0, 60)}" did not keep the typed value`, status: 'needs_review', severity: 'low', category: 'Functional',
              section: el.section, element: elInfo, steps: [...elSteps, `Type "${el.kind === 'password' ? '[probe]' : probe}"`], expectedResult: 'Field shows the typed value (may be intentionally masked/formatted)', actualResult: `Field value: "${el.kind === 'password' ? '[hidden]' : String(got).slice(0, 80)}"` });
          }
          continue;
        }
        if (el.kind === 'select') {
          const opts = await loc.evaluate((s) => ({ n: s.options.length, v: s.value })).catch(() => ({ n: 0 }));
          if (opts.n < 2) { el.skipReason = 'Dropdown has fewer than 2 options'; continue; }
          await loc.selectOption({ index: 1 }, { timeout: 5000 });
          const changed = await loc.evaluate((s, v) => s.value !== v, opts.v).catch(() => false);
          await loc.selectOption(opts.v, { timeout: 5000 }).catch(() => {});
          if (changed) pass(el); else { el.testStatus = 'needs_review'; el.skipReason = 'Value did not change after selecting a different option'; }
          continue;
        }
        if (el.kind === 'checkbox') {
          const was = await loc.isChecked();
          await loc.setChecked(!was, { timeout: 5000 });
          const now = await loc.isChecked();
          await loc.setChecked(was, { timeout: 5000 }).catch(() => {});
          if (now !== was) pass(el); else { el.testStatus = 'failed'; await record({ checkType: 'element_interaction', name: `Checkbox "${(el.name || '').slice(0, 60)}" does not toggle`, status: 'failed', severity: 'medium', category: 'Functional', section: el.section, element: elInfo, steps: [...elSteps, 'Click it'], expectedResult: 'Checked state toggles', actualResult: `Still ${was ? 'checked' : 'unchecked'}` }); }
          continue;
        }
        if (el.kind === 'radio') {
          await loc.check({ timeout: 5000 });
          if (await loc.isChecked()) pass(el); else { el.testStatus = 'needs_review'; el.skipReason = 'Radio did not become checked'; }
          continue;
        }
        if (el.kind === 'file') { el.skipReason = 'File upload not exercised (no test file configured)'; interactionBudget++; continue; }

        // ── buttons: actionability only (trial click never fires the action) ──
        if (el.kind === 'button') {
          await loc.click({ trial: true, timeout: 3000 });
          pass(el, 'Actionability verified (visible, enabled, receives pointer events); not activated to avoid side effects');
          continue;
        }
        el.skipReason = 'No safe automated test for this element type';
      } catch (e) {
        const msg = firstLine(e);
        if (/intercepts pointer events|obscured|not receiving pointer/i.test(msg)) {
          el.testStatus = 'failed';
          const s = await shot(page, `Obscured ${el.kind}`);
          await record({ checkType: 'element_interaction', name: `${el.kind} "${(el.name || el.selector).slice(0, 60)}" is covered by another element`, status: 'failed', severity: 'medium', category: 'UI',
            section: el.section, element: elInfo, steps: [...elSteps, 'Try to click it'], expectedResult: 'Element is clickable', actualResult: msg.slice(0, 300), screenshotArtifact: s?.id });
        } else {
          el.skipReason = `Could not interact: ${msg.slice(0, 200)}`;
        }
      }
    }
    const total = Object.values(passedByKind).reduce((a, b) => a + b, 0);
    if (total) {
      await record({ checkType: 'element_interaction', name: `${total} interactive element(s) verified`, status: 'passed', severity: 'info', category: 'Functional',
        actualResult: Object.entries(passedByKind).map(([k, n]) => `${n} ${k}`).join(', '), rawData: passedByKind,
        description: 'Links: target HTTP status checked. Toggles: clicked and state change verified. Inputs: value round-trip verified. Buttons: actionability verified without activating them.' });
    }
  }

  async function formTests(page, evidence, inv, record, pageUrl) {
    for (const f of inv.forms.slice(0, 5)) {
      await ctx.checkpoint();
      if (!f.fields.length) continue;
      const fSteps = [`Navigate to ${pageUrl}`, `Locate form "${f.name}"`];
      const run = (mode) => page.evaluate(`(${scripts.probeForm.toString()})(${Number(f.index)}, ${JSON.stringify(mode)})`).catch(() => null);
      const required = f.fields.filter((x) => x.required);
      const empty = await run('empty');
      if (!empty) continue;
      if (required.length) {
        if (empty.formValid === false && empty.invalid.length) {
          await record({ checkType: 'form_validation', name: `Form "${f.name}": empty submission blocked`, status: 'passed', severity: 'info', category: 'Functional', steps: [...fSteps, 'Clear all fields', 'Run constraint validation'],
            expectedResult: 'Required fields are reported invalid', actualResult: `Invalid: ${empty.invalid.slice(0, 5).join('; ')}` });
        } else if (f.noValidate || required.some((x) => !x.nativeRequired)) {
          await record({ checkType: 'form_validation', name: `Form "${f.name}": validation handled by JavaScript`, status: 'needs_review', severity: 'low', category: 'Functional', steps: fSteps,
            expectedResult: 'Expected behaviour unknown — form uses novalidate or aria-required; client validation cannot be verified without submitting',
            actualResult: `Required fields: ${required.map((x) => x.name || x.label).join(', ')}` });
        } else {
          await record({ checkType: 'form_validation', name: `Form "${f.name}": required fields accept empty values`, status: 'failed', severity: 'medium', category: 'Functional', steps: [...fSteps, 'Clear all fields', 'Run constraint validation'],
            expectedResult: 'Form is invalid when required fields are empty', actualResult: 'checkValidity() returned true with empty required fields' });
        }
      } else {
        await record({ checkType: 'form_validation', name: `Form "${f.name}": no required fields declared`, status: 'needs_review', severity: 'info', category: 'Functional', steps: fSteps,
          expectedResult: 'Expected behaviour unknown — no field is marked required', actualResult: `${f.fields.length} field(s), none required` });
      }
      const email = await run('email');
      for (const d of (email?.details || [])) {
        await record(d.rejects
          ? { checkType: 'form_validation', name: `Form "${f.name}": ${d.field} rejects invalid email`, status: 'passed', severity: 'info', category: 'Functional', actualResult: d.message || 'Rejected' }
          : { checkType: 'form_validation', name: `Form "${f.name}": "${d.field}" accepts an invalid email`, status: 'warning', severity: 'medium', category: 'Functional', steps: [...fSteps, `Type "not-an-email" into ${d.field}`, 'Run constraint validation'],
            expectedResult: 'Invalid email format is rejected client-side', actualResult: `Accepted (type="${d.type}"${d.hasPattern ? ', has pattern' : ', no pattern'})` });
      }
      const range = await run('range');
      for (const d of (range?.details || [])) {
        await record({ checkType: 'form_validation', name: `Form "${f.name}": "${d.field}" ${d.rejects ? 'rejects' : 'accepts'} out-of-range value ${d.value}`, status: d.rejects ? 'passed' : 'failed', severity: d.rejects ? 'info' : 'low', category: 'Functional',
          expectedResult: 'Values outside min/max are rejected', actualResult: d.rejects ? d.message : 'Accepted' });
      }

      if (cfg.allowFormSubmission && !f.hasPassword && !DESTRUCTIVE_NAME.test(f.submitName || '') && f.hasSubmit) {
        await submitFormWithTestData(page, evidence, f, record, pageUrl, fSteps);
      } else if (!cfg.allowFormSubmission) {
        await record({ checkType: 'form_validation', name: `Form "${f.name}": submission not tested`, status: 'not_tested', severity: 'info', category: 'Functional',
          actualResult: 'Form submission is disabled for this run (enable "Allow form submission" in a controlled, non-production environment)' });
      }
    }
  }

  async function submitFormWithTestData(page, evidence, f, record, pageUrl, fSteps) {
    const errsBefore = evidence.pageErrors.length;
    const httpBefore = evidence.httpErrors.length;
    const form = page.locator(`[data-maac-form="${f.index}"]`);
    try {
      await form.evaluate((el) => {
        const fake = { email: 'qa.test@example.com', number: '1', tel: '5550100', url: 'https://example.com', date: '2025-01-15', password: 'Test#12345' };
        for (const e of el.elements) {
          if (e.tagName === 'SELECT') { if (e.options.length > 1) e.selectedIndex = 1; continue; }
          if (e.type === 'checkbox' && e.required) { e.checked = true; continue; }
          if (['hidden', 'submit', 'button', 'reset', 'image', 'file', 'radio', 'checkbox'].includes(e.type)) continue;
          e.value = fake[e.type] || (e.minLength > 0 ? 'x'.repeat(e.minLength) : 'MAAC QA test');
          e.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
      const submit = form.locator('button:not([type]),button[type=submit],input[type=submit]').first();
      await submit.click({ timeout: 5000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      const newErr = evidence.pageErrors.slice(errsBefore);
      const new5xx = evidence.httpErrors.slice(httpBefore).filter((h) => h.status >= 500);
      const s = await shot(page, `After submitting ${f.name}`);
      if (newErr.length || new5xx.length) {
        await record({ checkType: 'form_validation', name: `Form "${f.name}": error after valid submission`, status: 'failed', severity: 'high', category: new5xx.length ? 'API' : 'Runtime', steps: [...fSteps, 'Fill all fields with valid test data', 'Submit'],
          expectedResult: 'Submission succeeds without server or script errors', actualResult: new5xx.length ? `HTTP ${new5xx[0].status} from ${new5xx[0].url}` : newErr[0].message,
          errorMessage: newErr[0]?.message, stackTrace: newErr[0]?.stack, networkErrors: new5xx.map((h) => `${h.method} ${h.url} → HTTP ${h.status}`), screenshotArtifact: s?.id });
      } else {
        await record({ checkType: 'form_validation', name: `Form "${f.name}": submitted with test data`, status: 'passed', severity: 'info', category: 'Functional', steps: [...fSteps, 'Fill all fields with valid test data', 'Submit'],
          expectedResult: 'No server (5xx) or JavaScript errors after submission', actualResult: `Submitted; now at ${page.url()}`, screenshotArtifact: s?.id });
      }
    } catch (e) {
      await record({ checkType: 'form_validation', name: `Form "${f.name}": submission could not be executed`, status: 'blocked', severity: 'low', category: 'Functional', errorMessage: firstLine(e) });
    }
    await gotoPage(page, pageUrl);
    await page.evaluate(scripts.inventoryPage, MAX_ELEMENTS_PER_PAGE).catch(() => null);
  }

  async function responsiveTests(page, record, inv, pageUrl) {
    const desktopText = inv.textLength;
    const layoutChecks = cfg.scope.has('responsive');
    for (const vp of cfg.viewports) {
      await ctx.checkpoint();
      const size = VIEWPORTS[vp];
      if (!size) continue;
      await page.setViewportSize(size);
      await sleep(500);
      // Visual regression for tablet/mobile (desktop is compared from the page screenshot taken earlier)
      if (cfg.visualRegression && vp !== 'desktop') {
        const vrShot = await shot(page, `Page ${vp}: ${pageUrl}`, { viewport: vp, pageUrl });
        if (vrShot?.buffer) await visualCheck(vrShot, record, pageUrl, vp);
      }
      if (!layoutChecks) continue;
      const m = await page.evaluate(scripts.responsiveMetrics).catch(() => null);
      if (!m) continue;
      const issues = [];
      if (m.docOverflow) issues.push({ name: `Horizontal overflow at ${vp} (${size.width}px)`, sev: 'medium', status: 'failed', actual: `Page is ${m.scrollWidth}px wide; offenders: ${m.offenders.join(', ') || 'n/a'}` });
      if (m.outside.length) issues.push({ name: `Controls outside the viewport at ${vp}`, sev: 'medium', status: 'failed', actual: m.outside.join('; ') });
      if (vp === 'mobile' && m.hasNav && !m.navVisible && !m.menuToggle) issues.push({ name: 'Navigation hidden on mobile with no menu toggle', sev: 'medium', status: 'failed', actual: 'nav element not visible and no menu/aria-expanded button found' });
      if (m.overlaps.length) issues.push({ name: `Overlapping interactive elements at ${vp}`, sev: 'low', status: 'warning', actual: m.overlaps.join('; ') });
      if (vp !== 'desktop' && m.smallText > 3) issues.push({ name: `Small text (<12px) at ${vp}`, sev: 'low', status: 'warning', actual: `${m.smallText} element(s), e.g. ${m.smallSamples.join(', ')}` });
      if (vp !== 'desktop' && desktopText > 200 && m.textLength < desktopText * 0.3) issues.push({ name: `Most content hidden at ${vp}`, sev: 'medium', status: 'warning', actual: `${m.textLength} chars visible vs ${desktopText} on desktop` });
      if (!inv.hasViewportMeta && vp === 'mobile') issues.push({ name: 'Missing <meta name="viewport">', sev: 'medium', status: 'failed', actual: 'Mobile browsers will render a zoomed-out desktop layout' });
      const s = issues.some((i) => i.status === 'failed') ? await shot(page, `Responsive ${vp}`) : null;
      for (const i of issues) {
        await record({ checkType: 'responsive', name: i.name, status: i.status, severity: i.sev, category: 'UI', viewport: vp, steps: [`Open the page at ${size.width}x${size.height}`],
          expectedResult: 'Layout fits the viewport; content and navigation remain usable', actualResult: i.actual, screenshotArtifact: s?.id, rawData: m });
      }
      if (!issues.length) await record({ checkType: 'responsive', name: `Layout OK at ${vp} (${size.width}px)`, status: 'passed', severity: 'info', category: 'UI', viewport: vp });
    }
    await page.setViewportSize(VIEWPORTS.desktop);
    await sleep(200);
  }

  async function accessibilityTests(page, record) {
    try {
      const { AxeBuilder } = require('@axe-core/playwright');
      const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze();
      for (const v of res.violations.slice(0, 25)) {
        const sev = A11Y_SEVERITY[v.impact] || 'low';
        const nodes = v.nodes.slice(0, 5);
        await record({ checkType: 'accessibility', name: `A11y: ${v.help}`, status: ['critical', 'serious'].includes(v.impact) ? 'failed' : 'warning', severity: sev, category: 'Accessibility',
          description: `${v.description} (rule ${v.id}, impact ${v.impact}). ${v.helpUrl}`,
          element: nodes[0] ? { selector: String(nodes[0].target?.[0] || '').slice(0, 1000), name: '' } : undefined,
          expectedResult: v.help, actualResult: `${v.nodes.length} element(s) affected. ${nodes[0]?.failureSummary || ''}`.slice(0, 2000),
          rawData: { ruleId: v.id, impact: v.impact, tags: v.tags, nodes: nodes.map((n) => ({ target: n.target, html: String(n.html).slice(0, 300) })) } });
      }
      await record({ checkType: 'accessibility', name: `axe-core: ${res.passes.length} rule(s) passed, ${res.violations.length} violated`, status: res.violations.length ? 'warning' : 'passed', severity: 'info', category: 'Accessibility',
        actualResult: `${res.incomplete.length} rule(s) need manual review`, rawData: { passes: res.passes.length, incomplete: res.incomplete.map((i) => i.id).slice(0, 30) } });
      // keyboard: can focus move through the page?
      const focusTrail = [];
      await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur()).catch(() => {});
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab');
        focusTrail.push(await page.evaluate(() => { const a = document.activeElement; return a && a !== document.body ? a.tagName + (a.id ? '#' + a.id : '') : null; }).catch(() => null));
      }
      const reached = focusTrail.filter(Boolean).length;
      await record(reached
        ? { checkType: 'accessibility', name: 'Keyboard focus moves with Tab', status: 'passed', severity: 'info', category: 'Accessibility', actualResult: focusTrail.filter(Boolean).join(' → ') }
        : { checkType: 'accessibility', name: 'Keyboard: Tab does not reach any element', status: 'failed', severity: 'medium', category: 'Accessibility', steps: ['Open the page', 'Press Tab 6 times'], expectedResult: 'Focus moves through interactive elements', actualResult: 'Focus stayed on <body>' });
    } catch (e) {
      await record({ checkType: 'accessibility', name: 'Accessibility scan could not run', status: 'blocked', severity: 'info', category: 'Accessibility', errorMessage: firstLine(e) });
    }
  }

  async function visualCheck(desktopShot, record, pageUrl, viewport = 'desktop') {
    try {
      const { compareWithBaseline, THRESHOLD_PCT } = require('./visualRegression');
      const r = await compareWithBaseline({ orgId: ctx.orgId, projectId: ctx.projectId, jobId: ctx.jobId, urlKey: pageUrl, viewport, currentBuffer: desktopShot.buffer });
      if (!r) {
        await record({ checkType: 'visual_regression', name: `Visual regression (${viewport}): no approved baseline`, status: 'not_tested', severity: 'info', category: 'UI', viewport, screenshotArtifact: desktopShot.id,
          actualResult: `Approve this run's ${viewport} screenshot as the baseline to enable comparison on future runs` });
      } else {
        const changed = r.sizeChanged || r.diffPct >= THRESHOLD_PCT;
        await record({ checkType: 'visual_regression', name: changed ? `Visual change vs ${viewport} baseline (${r.sizeChanged ? 'size changed' : `${r.diffPct}% pixels`})` : `Matches ${viewport} visual baseline (${r.diffPct}% diff)`,
          status: changed ? 'warning' : 'passed', severity: changed ? 'medium' : 'info', category: 'UI', viewport, screenshotArtifact: r.diffArtifact?._id || desktopShot.id,
          expectedResult: `< ${THRESHOLD_PCT}% pixel difference from the approved baseline`, actualResult: r.sizeChanged ? `${r.baselineSize} → ${r.currentSize}` : `${r.diffPixels} px differ (${r.diffPct}%)`,
          rawData: { baseline: r.baselineId, current: desktopShot.id, diff: r.diffArtifact?._id } });
      }
    } catch (e) {
      await ctx.log('warn', `Visual comparison failed: ${firstLine(e)}`);
    }
  }

  async function aiScenarios(pageDoc, inv, pageUrl, record) {
    await ctx.checkpoint();
    await ctx.progress({ phase: 'generating', currentPage: pageUrl });
    let gen;
    try {
      gen = await ctx.race(ai.generateScenarios(
        {
          url: pageUrl, title: inv.title, headings: inv.headings.map((h) => h.text), sections: inv.sections,
          elements: inv.elements.filter((e) => e.visible && !e.disabled).map((e) => ({ kind: e.kind, role: e.role, name: e.name, href: e.href, section: e.section })),
          forms: inv.forms.map((f) => ({ name: f.name, method: f.method, fields: f.fields.map((x) => ({ name: x.name, type: x.type, label: x.label, required: x.required })) })),
        },
        { hasTestAccount: Boolean(creds.username), allowFormSubmission: cfg.allowFormSubmission, environment: job.targetEnvironment },
        aiUsage
      ), AI_STEP_CAP_MS);
    } catch (e) {
      if (e && e.reason) throw e; // JobStopped (cancel / time limit) → end the job normally
      aiState.errors.push(firstLine(e));
      await ctx.log('warn', `AI scenario generation failed for ${pageUrl}: ${firstLine(e)}`);
      if (isAiUnavailable(e)) { await pauseAi(e); return false; }
      return true;
    }
    await ctx.log('info', `Gemini proposed ${gen.scenarios.length} scenario(s) for ${pageDoc.path}${gen.rejected ? ` (${gen.rejected} rejected by validation)` : ''}`);
    for (const sc of gen.scenarios) {
      await ctx.checkpoint();
      const tc = await TestCase.create({
        organization: ctx.orgId, project: ctx.projectId, title: sc.title.slice(0, 500), description: sc.description, preconditions: sc.preconditions,
        priority: sc.priority, type: sc.type, automationStatus: 'automated', status: 'draft',
        steps: sc.steps.map((s, i) => ({ order: i + 1, action: describeStep(s), expectedResult: i === sc.steps.length - 1 ? sc.expectedResult : undefined })),
        tags: ['testing-lab', 'ai-generated'], generatedBy: 'ai', reviewStatus: 'pending_review', labJob: ctx.jobId, sourcePage: pageDoc._id,
        sourceUrl: pageUrl, sourceModule: pageDoc.module, expectedBehaviorKnown: sc.expectedBehaviorKnown, automationSteps: sc.steps, createdBy: job.createdBy,
      });
      stats.testCasesGenerated++;
      await executeCase(tc, record, { model: gen.model, promptVersion: gen.promptVersion });
    }
    await ctx.progress({ phase: 'executing' });
  }

  /** Execute one stored TestCase (AI or human-edited) and record a check + TestResult. */
  async function executeCase(tc, record, meta = {}) {
    const { page, evidence } = await session.openPage();
    try {
      let startUrl = tc.sourceUrl || entry;
      try { if (new URL(startUrl).origin !== origin) startUrl = null; } catch { startUrl = null; }
      const res = startUrl
        ? await runScenario(page, { steps: tc.automationSteps || [], expectedBehaviorKnown: tc.expectedBehaviorKnown }, { origin, startUrl, credentials: creds, allowFormSubmission: cfg.allowFormSubmission })
        : { status: 'blocked', stepResults: [], error: 'Test case start URL is not on this job\'s site' };
      stats.testCasesExecuted++;
      const s = ['failed', 'needs_review'].includes(res.status) ? await shot(page, `Scenario: ${tc.title}`, { maskPasswords: true }) : null;
      const newErrors = evidence.pageErrors.slice(0, 3);
      const check = await record({
        checkType: 'ai_scenario', origin: tc.generatedBy === 'ai' ? 'ai_generated' : 'rule', name: `${tc.generatedBy === 'ai' ? 'AI scenario' : 'Test case'}: ${tc.title}`.slice(0, 500), status: res.status,
        severity: res.status === 'failed' ? (PRIORITY_TO_SEVERITY[tc.priority] || 'low') : 'info', category: 'Functional', testCase: tc._id, url: startUrl || tc.sourceUrl,
        page: tc.sourcePage, module: tc.sourceModule,
        steps: res.stepResults.map((r) => `${r.order}. ${r.action} — ${r.status}${r.detail ? ` (${r.detail})` : ''}`),
        expectedResult: (tc.steps || []).map((x) => x.expectedResult).filter(Boolean).join(' ') || 'All assertions pass',
        actualResult: res.error || `All ${res.stepResults.length} step(s) passed${res.status === 'needs_review' ? ' — expected behaviour was not known, needs human review' : ''}`,
        errorMessage: res.status === 'failed' ? res.error : undefined, durationMs: res.durationMs, screenshotArtifact: s?.id,
        consoleLogs: evidence.consoleErrors, stackTrace: newErrors[0]?.stack,
        rawData: { stepResults: res.stepResults, model: meta.model, promptVersion: meta.promptVersion, finalUrl: res.finalUrl },
      });
      if (job.linkedTestRun) {
        await TestResult.create({
          organization: ctx.orgId, testRun: job.linkedTestRun, testCase: tc._id, testCaseVersion: tc.currentVersion || 1,
          status: { passed: 'passed', failed: 'failed', blocked: 'blocked', needs_review: 'not_tested' }[res.status] || 'not_tested',
          executedAt: new Date(), duration: Math.round((res.durationMs || 0) / 1000),
          notes: `${res.status === 'needs_review' ? 'Needs human review (expected behaviour unknown). ' : ''}${res.error || ''} [Testing Lab check ${check._id}]`.slice(0, 5000),
          stepResults: res.stepResults.filter((r) => r.status !== 'skipped').map((r) => ({ stepOrder: r.order, status: r.status === 'passed' ? 'passed' : r.status === 'failed' ? 'failed' : 'blocked', actualResult: r.detail || r.status })),
          idempotencyKey: `lab:${ctx.jobId}:${tc._id}`,
        }).catch(() => {});
      }
    } finally {
      await page.close().catch(() => {});
    }
  }

  // ─── cases / rerun: execute stored test cases ──────────────────────────────
  if (cfg.caseIds.length && (cfg.mode === 'cases' || cfg.mode === 'rerun')) {
    const cases = await TestCase.find({ _id: { $in: cfg.caseIds }, organization: ctx.orgId, project: ctx.projectId, deletedAt: null, reviewStatus: { $ne: 'rejected' } });
    await ctx.log('info', `Executing ${cases.length} stored test case(s)`);
    await ctx.progress({ phase: 'executing', percent: 60 });
    for (const tc of cases) {
      await ctx.checkpoint();
      await executeCase(tc, addCheck);
    }
  }

  // ─── 6. AI analysis of real failures + summary ─────────────────────────────
  await ctx.progress({ phase: 'analyzing', currentPage: '' });
  await ctx.setStatus('analyzing', 'Analysing results…');
  // Failure analysis runs once at the end: if Gemini is only cooling down and the time limit allows, wait for it.
  if (aiState.configured && aiState.enabled && !aiState.paused && !aiAvailable()) {
    const waitMs = aiState.pausedUntil - Date.now();
    if (ctx.remainingMs() > waitMs + AI_STEP_CAP_MS + 30000) {
      await ctx.log('info', `Waiting ${Math.ceil(waitMs / 1000)}s for Gemini before AI failure analysis`);
      await ctx.race(new Promise((r) => setTimeout(r, waitMs)), waitMs + 1000).catch((e) => { if (e && e.reason) throw e; });
    }
  }
  if (aiState.configured && aiState.enabled && aiAvailable()) {
    const failed = await TestingCheck.find({ job: ctx.jobId, status: { $in: ['failed', 'warning'] }, severity: { $in: ['critical', 'high', 'medium'] } })
      .sort({ severity: 1, createdAt: 1 }).limit(20).lean();
    for (let i = 0; i < failed.length; i += 10) {
      await ctx.checkpoint();
      const batch = failed.slice(i, i + 10);
      try {
        const res = await ctx.race(ai.analyzeFailures(batch.map((f) => ({ id: f._id.toString(), ...f })), aiUsage), AI_STEP_CAP_MS);
        for (const a of res.analyses) {
          await TestingCheck.updateOne({ _id: a.id, job: ctx.jobId }, { $set: { aiAnalysis: {
            label: 'AI-assisted suggestion (unverified)', explanation: a.explanation, rootCause: a.rootCause, suggestedFix: a.suggestedFix,
            confidence: a.confidence, model: res.model, promptVersion: res.promptVersion, generatedAt: new Date() } } });
        }
      } catch (e) {
        if (e && e.reason) throw e;
        aiState.errors.push(firstLine(e));
        await ctx.log('warn', `AI failure analysis failed: ${firstLine(e)}`);
        if (isAiUnavailable(e)) { await pauseAi(e); if (!aiAvailable()) break; }
      }
    }
  }

  return { stats, aiUsage, aiState, cfg: { ...cfg, scope: [...cfg.scope] } };
};

function dedupeBy(arr, key) {
  const seen = new Set();
  return arr.filter((x) => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; });
}

function stateChanged(a, b) {
  if (!a || !b) return false;
  return ['expanded', 'selected', 'pressed', 'checked', 'detailsOpen', 'controlledVisible', 'dialogs'].some((k) => a[k] !== b[k]) || Math.abs((b.domSize || 0) - (a.domSize || 0)) > 3;
}

module.exports = { runWebsiteJob, resolveConfig, isPlaywrightAvailable, _internal: { stateChanged } };
