/**
 * Guarded Playwright browser session for website testing.
 *
 * - Every browser request (documents, redirects, XHR, assets) is revalidated by ssrfGuard.checkHost
 * - Chromium: the target hostname is pinned to the IP validated at job start (DNS-rebinding mitigation)
 * - Service workers are blocked so they cannot bypass request interception
 * - safeFetch() is used for non-browser HTTP (robots, sitemap, link checks) with manual,
 *   per-hop-validated redirects
 * - Per-page evidence collector: console errors, page errors, failed / 4xx-5xx requests
 */
const { checkHost } = require('../ssrfGuard');

const USER_AGENT_SUFFIX = 'MAAC-AI-TestingLab/1.0 (+authorized automated testing)';

const VIEWPORTS = {
  desktop: { width: 1366, height: 768 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 375, height: 812 },
};

/**
 * @param {object} o
 * @param {string[]} [o.allowHostPorts]  exact "host:port" pairs exempt from the SSRF guard — used ONLY for the
 *        worker's own ephemeral static server that serves a sandbox-built ZIP frontend. Never user-supplied.
 */
const launchSession = async ({ browser = 'chromium', targetUrl, viewport = 'desktop', recordTrace = false, allowHostPorts = [] }) => {
  const allowed = new Set(allowHostPorts);
  const isAllowed = (u) => allowed.has(`${u.hostname}:${u.port || (u.protocol === 'https:' ? '443' : '80')}`);
  const guard = async (u) => (isAllowed(u) ? { ok: true } : checkHost(u.hostname));
  const pw = require('playwright');
  const engines = { chromium: pw.chromium, chrome: pw.chromium, firefox: pw.firefox, webkit: pw.webkit };
  const engine = engines[browser] || pw.chromium;
  const isChromium = engine === pw.chromium;

  const target = new URL(targetUrl);
  const hostCheck = await guard(target);
  if (!hostCheck.ok) throw new Error(`Target blocked by SSRF guard: ${hostCheck.reason}`);

  const args = ['--disable-dev-shm-usage', '--disable-gpu'];
  const pinnedIp = (hostCheck.addresses || []).find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
  if (isChromium && pinnedIp && !/^\d+\.\d+\.\d+\.\d+$/.test(target.hostname)) {
    args.push(`--host-resolver-rules=MAP ${target.hostname} ${pinnedIp}`);
  }

  const browserInstance = await engine.launch({ headless: true, timeout: 30000, args: isChromium ? args : [] });
  // Identify the bot honestly: default UA + suffix (about:blank probe makes no network requests)
  const probe = await browserInstance.newContext();
  const baseUa = await (await probe.newPage()).evaluate(() => navigator.userAgent).catch(() => '');
  await probe.close().catch(() => {});

  const context = await browserInstance.newContext({
    viewport: VIEWPORTS[viewport] || VIEWPORTS.desktop,
    ignoreHTTPSErrors: false,
    serviceWorkers: 'block',
    acceptDownloads: false,
    userAgent: `${baseUa} ${USER_AGENT_SUFFIX}`.trim(),
  });

  const blockedRequests = [];
  await context.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    let u;
    try { u = new URL(reqUrl); } catch { return route.abort('blockedbyclient'); }
    if (!['http:', 'https:'].includes(u.protocol)) return route.abort('blockedbyclient');
    const res = await guard(u);
    if (!res.ok) {
      if (blockedRequests.length < 50) blockedRequests.push(`${reqUrl.slice(0, 300)} — ${res.reason}`);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });

  if (recordTrace) {
    await context.tracing.start({ screenshots: true, snapshots: true }).catch(() => {});
  }

  /**
   * Non-browser GET/HEAD with SSRF-validated manual redirects.
   * @returns {{ok, status, finalUrl, chain, headers, body?, error?}}
   */
  const safeFetch = async (url, { method = 'GET', readBody = false, maxRedirects = 5, timeout = 15000 } = {}) => {
    const chain = [];
    let current = url;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      let u;
      try { u = new URL(current); } catch { return { ok: false, status: 0, chain, error: 'Invalid URL' }; }
      if (!['http:', 'https:'].includes(u.protocol)) return { ok: false, status: 0, chain, error: 'Blocked protocol' };
      const hc = await guard(u);
      if (!hc.ok) return { ok: false, status: 0, chain, error: `Blocked by SSRF guard: ${hc.reason}`, blocked: true };
      let resp;
      try {
        resp = await context.request.fetch(current, { method, maxRedirects: 0, timeout, failOnStatusCode: false });
      } catch (e) {
        if (method === 'HEAD') return safeFetch(url, { method: 'GET', readBody, maxRedirects, timeout });
        return { ok: false, status: 0, chain, error: e.message.split('\n')[0].slice(0, 300) };
      }
      const status = resp.status();
      if ([301, 302, 303, 307, 308].includes(status)) {
        const loc = resp.headers().location;
        await resp.dispose().catch(() => {});
        if (!loc) return { ok: false, status, chain, error: 'Redirect without Location header' };
        chain.push(current);
        current = new URL(loc, current).href;
        continue;
      }
      if (method === 'HEAD' && [405, 501].includes(status)) {
        await resp.dispose().catch(() => {});
        return safeFetch(url, { method: 'GET', readBody, maxRedirects, timeout });
      }
      const out = { ok: status >= 200 && status < 400, status, finalUrl: current, chain, headers: resp.headers() };
      if (readBody) {
        const buf = await resp.body().catch(() => Buffer.alloc(0));
        out.body = buf.slice(0, 2 * 1024 * 1024).toString('utf8');
      }
      await resp.dispose().catch(() => {});
      return out;
    }
    return { ok: false, status: 0, chain, error: `Too many redirects (>${maxRedirects})` };
  };

  /** Open a page with evidence listeners attached. */
  const openPage = async () => {
    const page = await context.newPage();
    const evidence = { consoleErrors: [], consoleWarnings: [], pageErrors: [], failedRequests: [], httpErrors: [] };
    page.on('console', (msg) => {
      const t = msg.type();
      if (t === 'error' && evidence.consoleErrors.length < 50) evidence.consoleErrors.push(msg.text().slice(0, 1500));
      if (t === 'warning' && evidence.consoleWarnings.length < 20) evidence.consoleWarnings.push(msg.text().slice(0, 500));
    });
    page.on('pageerror', (err) => {
      if (evidence.pageErrors.length < 30) evidence.pageErrors.push({ message: String(err.message).slice(0, 1500), stack: String(err.stack || '').slice(0, 4000) });
    });
    page.on('requestfailed', (req) => {
      const reason = req.failure()?.errorText || 'failed';
      if (reason.includes('ERR_BLOCKED_BY_CLIENT') || reason === 'blockedbyclient') return; // our SSRF guard; reported separately
      if (reason.includes('ERR_ABORTED') && req.resourceType() === 'document') return; // navigation superseded
      if (evidence.failedRequests.length < 50) {
        evidence.failedRequests.push({ url: req.url().slice(0, 500), method: req.method(), type: req.resourceType(), error: reason });
      }
    });
    page.on('response', (resp) => {
      const s = resp.status();
      if (s >= 400 && evidence.httpErrors.length < 50) {
        const req = resp.request();
        evidence.httpErrors.push({ url: resp.url().slice(0, 500), method: req.method(), type: req.resourceType(), status: s });
      }
    });
    page.on('dialog', (d) => d.dismiss().catch(() => {})); // alert/confirm must never block or confirm actions
    return { page, evidence };
  };

  const close = async (tracePath) => {
    if (recordTrace && tracePath) await context.tracing.stop({ path: tracePath }).catch(() => {});
    await context.close().catch(() => {});
    await browserInstance.close().catch(() => {});
  };

  return { browser: browserInstance, context, safeFetch, openPage, close, blockedRequests, pinnedIp, isChromium };
};

module.exports = { launchSession, VIEWPORTS };
