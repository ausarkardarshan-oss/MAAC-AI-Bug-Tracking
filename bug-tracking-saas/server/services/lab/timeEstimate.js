/**
 * Default time limit for a website test, derived from the work actually selected.
 *
 * The previous default (120 s + 75 s per page) ignored element tests, viewports, accessibility, Gemini
 * scenarios and the k6 / ZAP / Newman tools that run after the page tests, so small runs with a full
 * scope were stopped before they finished. Budgets below are upper bounds calibrated from real run logs
 * (Gemini scenario generation + execution took 45–140 s per page; ZAP needs up to 90 s to start plus a
 * 4-minute scan). A limit is only a ceiling: a run that finishes early ends early.
 *
 * Keep in sync with client/src/pages/lab/LabUrlTestPage.jsx (estimateTimeoutSec).
 */
const AI_STEP_SEC = parseInt(process.env.LAB_AI_STEP_TIMEOUT_SEC, 10) || 90;

const estimateTimeoutSec = ({
  maxPages = 10, scope, viewports = ['desktop'], aiPageLimit = 5, maxElementTestsPerPage = 40, tools = [], performance = {}, aiConfigured = true,
} = {}) => {
  const s = new Set(scope && scope.length ? scope : ['page', 'elements', 'forms', 'responsive', 'accessibility', 'security_headers', 'ai_scenarios']);
  const pages = Math.max(1, Number(maxPages) || 1);
  const vps = Math.max(1, (viewports || []).length || 1);

  let perPage = 30; // navigation, load, network, headers, screenshot
  if (s.has('elements')) perPage += Math.ceil((Number(maxElementTestsPerPage) || 0) * 1);
  if (s.has('forms')) perPage += 15;
  if (s.has('responsive')) perPage += 10 * vps;
  if (s.has('accessibility')) perPage += 10;

  const aiPages = s.has('ai_scenarios') && aiConfigured ? Math.min(pages, Math.max(0, Number(aiPageLimit) || 0)) : 0;
  const ai = aiPages * (AI_STEP_SEC + 30); // generation (capped per step) + executing the proposed scenarios

  let toolSec = 0;
  if ((tools || []).includes('k6')) toolSec += (Number(performance?.durationSec) || 20) + 60;
  if ((tools || []).includes('zap_baseline')) toolSec += 330;
  if ((tools || []).includes('newman')) toolSec += 120;

  const base = 120; // browser launch, robots.txt, sitemap, run summary
  return Math.min(3600, Math.max(180, base + pages * perPage + ai + toolSec));
};

module.exports = { estimateTimeoutSec };
