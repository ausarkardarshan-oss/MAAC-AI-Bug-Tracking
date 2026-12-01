/**
 * Crawl helpers: robots.txt, sitemap.xml, URL normalisation, scope + safety filtering.
 * Only same-origin URLs are ever crawled. External links are recorded but not visited.
 */

const BOT_TOKENS = ['maac-ai-testinglab', '*'];

/** Parse robots.txt into { disallow: [], allow: [], sitemaps: [] } for our UA (or *). */
const parseRobots = (txt) => {
  const groups = [];
  let current = null;
  const sitemaps = [];
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key === 'sitemap') { sitemaps.push(val); continue; }
    if (key === 'user-agent') {
      if (!current || current.rules.length) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(val.toLowerCase());
    } else if ((key === 'disallow' || key === 'allow') && current) {
      current.rules.push({ type: key, path: val });
    }
  }
  const pick = groups.find((g) => g.agents.includes(BOT_TOKENS[0])) || groups.find((g) => g.agents.includes('*'));
  const rules = pick ? pick.rules.filter((r) => r.path) : [];
  return { rules, sitemaps };
};

const robotsPatternToRegex = (p) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));

/** Longest-match wins (Google semantics); Allow wins ties. */
const isAllowedByRobots = (robots, pathWithQuery) => {
  if (!robots || !robots.rules.length) return true;
  let best = null;
  for (const r of robots.rules) {
    if (robotsPatternToRegex(r.path).test(pathWithQuery)) {
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.type === 'allow')) best = r;
    }
  }
  return !best || best.type === 'allow';
};

const parseSitemap = (xml) => {
  const locs = [];
  const re = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let m;
  while ((m = re.exec(String(xml || ''))) && locs.length < 2000) locs.push(m[1].replace(/&amp;/g, '&'));
  const isIndex = /<sitemapindex/i.test(xml);
  return { locs, isIndex };
};

const NON_PAGE_EXT = /\.(pdf|zip|rar|7z|gz|tar|exe|dmg|msi|apk|png|jpe?g|gif|webp|svg|ico|mp4|mp3|wav|avi|mov|woff2?|ttf|eot|css|js|json|xml|txt|csv|xlsx?|docx?|pptx?)$/i;

// Routes that commonly have side effects when merely visited (GET-triggered actions)
const UNSAFE_ROUTE = /(^|\/)(log-?out|sign-?out|logoff|delete|remove|destroy|unsubscribe|deactivate|cancel-?subscription|checkout|purchase|pay)(\/|$|\?|-)|[?&](action|do)=(delete|remove|logout|destroy)/i;

/**
 * Normalise a URL for de-duplication: drop hash, default ports, trailing slash (except root),
 * sort query params, drop common tracking params.
 */
const normaliseUrl = (href, base) => {
  let u;
  try { u = new URL(href, base); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol)) return null;
  u.hash = '';
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) u.port = '';
  const params = [...u.searchParams.entries()].filter(([k]) => !/^(utm_|fbclid|gclid|mc_)/i.test(k)).sort(([a], [b]) => a.localeCompare(b));
  u.search = params.length ? '?' + new URLSearchParams(params).toString() : '';
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.replace(/\/+$/, '');
  return u.href;
};

/**
 * Classify a discovered link.
 * @returns {{action: 'crawl'|'skip'|'external'|'ignore', reason?: string, url?: string}}
 */
const classifyLink = (rawHref, base, origin, robots) => {
  const raw = String(rawHref || '').trim();
  if (!raw || raw === '#' || /^javascript:/i.test(raw)) return { action: 'ignore', reason: 'placeholder' };
  if (/^(mailto|tel|sms|ftp|data|blob|file):/i.test(raw)) return { action: 'ignore', reason: 'non-http scheme' };
  const url = normaliseUrl(raw, base);
  if (!url) return { action: 'ignore', reason: 'invalid URL' };
  const u = new URL(url);
  if (u.origin !== origin) return { action: 'external', url, reason: 'External origin — outside authorized scope' };
  if (NON_PAGE_EXT.test(u.pathname)) return { action: 'skip', url, reason: 'Non-HTML resource (link status checked only)' };
  if (UNSAFE_ROUTE.test(u.pathname + u.search)) return { action: 'skip', url, reason: 'Potentially destructive route (logout/delete/checkout) — not visited' };
  if (!isAllowedByRobots(robots, u.pathname + u.search)) return { action: 'skip', url, reason: 'Disallowed by robots.txt' };
  return { action: 'crawl', url };
};

/** Module name for grouping in coverage: first path segment, or "Home". */
const moduleOf = (url) => {
  try {
    const seg = new URL(url).pathname.split('/').filter(Boolean)[0];
    if (!seg) return 'Home';
    const name = decodeURIComponent(seg).replace(/\.(html?|php|aspx?|jsp)$/i, '').replace(/^index$/i, '');
    if (!name) return 'Home';
    return name.replace(/[-_.]+/g, ' ').trim().replace(/(^|\s)\w/g, (c) => c.toUpperCase()).slice(0, 60);
  } catch {
    return 'Other';
  }
};

module.exports = { parseRobots, isAllowedByRobots, parseSitemap, normaliseUrl, classifyLink, moduleOf, UNSAFE_ROUTE };
