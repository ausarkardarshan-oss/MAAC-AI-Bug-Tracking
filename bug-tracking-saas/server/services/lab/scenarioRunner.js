/**
 * Executes AI-generated (or human-edited) test scenarios written in a small, validated step DSL.
 *
 * Security model — the scenario is UNTRUSTED data:
 *  - steps are re-validated with the same zod schema used for AI output (aiService._internal.stepSchema)
 *  - only a fixed set of actions is interpreted; nothing is ever eval'd or passed as a raw selector
 *  - goto is restricted to the job's origin and never to destructive routes (logout/delete/checkout…)
 *  - clicks on destructive-sounding controls are refused; form submission is refused unless allowed
 *  - credentials are only injected via {{TEST_USERNAME}} / {{TEST_PASSWORD}} placeholders
 *
 * Outcome semantics (never invents a pass):
 *  - action step could not run (element not found, refused)  → 'blocked'  (scenario invalid, not an app bug)
 *  - an expect* assertion failed                               → 'failed'   (or 'needs_review' if expected behaviour unknown)
 *  - all steps passed but expected behaviour was a guess       → 'needs_review'
 *  - all steps passed and expected behaviour known             → 'passed'
 */
const { _internal: { stepSchema } } = require('./ai/aiService');
const { UNSAFE_ROUTE } = require('./crawlerService');

const DESTRUCTIVE_NAME = /\b(delete|remove|destroy|erase|log ?out|sign ?out|unsubscribe|deactivate|close account|purchase|buy now|place order|checkout|pay|transfer|send money|confirm payment|cancel subscription|reset all|wipe)\b/i;
const ALLOWED_KEYS = new Set(['Enter', 'Tab', 'Escape', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Space', 'Home', 'End']);
const STEP_TIMEOUT = 8000;

const describeTarget = (t) => (t ? `${t.by}${t.role ? `:${t.role}` : ''} "${t.name || ''}"` : '');

const describeStep = (s) => {
  const t = describeTarget(s.target);
  switch (s.action) {
    case 'goto': return `Navigate to ${s.value}`;
    case 'click': return `Click ${t}`;
    case 'fill': return `Fill ${t} with ${/TEST_PASSWORD/.test(s.value || '') ? '[test password]' : `"${s.value || ''}"`}`;
    case 'press': return `Press ${s.value}`;
    case 'select': return `Select "${s.value}" in ${t}`;
    case 'check': return `Check ${t}`;
    case 'expectVisible': return `Expect ${t} to be visible`;
    case 'expectHidden': return `Expect ${t} to be hidden`;
    case 'expectUrlContains': return `Expect URL to contain "${s.value}"`;
    case 'expectTitleContains': return `Expect title to contain "${s.value}"`;
    case 'expectText': return `Expect page to show text "${s.value}"`;
    default: return s.action;
  }
};

const locate = (page, target) => {
  if (!target || !target.name) return null;
  const name = target.name;
  switch (target.by) {
    case 'role': return page.getByRole(target.role || 'button', { name, exact: false }).first();
    case 'label': return page.getByLabel(name, { exact: false }).first();
    case 'placeholder': return page.getByPlaceholder(name, { exact: false }).first();
    case 'text': return page.getByText(name, { exact: false }).first();
    default: return null;
  }
};

const poll = async (fn, timeout = 5000) => {
  const end = Date.now() + timeout;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 200));
  }
};

class StepRefused extends Error {}

/**
 * @param {import('playwright').Page} page   page already opened by the caller (evidence listeners attached)
 * @param {{steps: any[], expectedBehaviorKnown?: boolean}} scenario
 * @param {{origin: string, startUrl: string, credentials?: {username?: string, password?: string}, allowFormSubmission?: boolean}} opts
 */
const runScenario = async (page, scenario, opts) => {
  const { origin, startUrl, credentials = {}, allowFormSubmission = false } = opts;
  const results = [];
  const started = Date.now();
  let outcome = 'passed';
  let error = null;

  const steps = Array.isArray(scenario.steps) ? scenario.steps.slice(0, 12) : [];
  if (!steps.length) return { status: 'blocked', stepResults: [], error: 'Scenario has no steps', durationMs: 0 };

  try {
    await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  } catch (e) {
    return { status: 'blocked', stepResults: [], error: `Could not open start page: ${e.message.split('\n')[0]}`, durationMs: Date.now() - started };
  }

  for (let i = 0; i < steps.length; i++) {
    const parsed = stepSchema.safeParse(steps[i]);
    const order = i + 1;
    if (!parsed.success) {
      results.push({ order, action: 'invalid', status: 'blocked', detail: 'Step failed validation and was not executed' });
      outcome = 'blocked'; error = `Step ${order} is not a valid step`; break;
    }
    const s = parsed.data;
    const text = describeStep(s);
    const isExpect = s.action.startsWith('expect');
    try {
      const loc = s.target ? locate(page, s.target) : null;
      if (s.target && !loc) throw new StepRefused('Target has no name');

      switch (s.action) {
        case 'goto': {
          let u;
          try { u = new URL(s.value || '/', startUrl); } catch { throw new StepRefused('Invalid URL'); }
          if (u.origin !== origin) throw new StepRefused('Navigation outside the authorized site was refused');
          if (UNSAFE_ROUTE.test(u.pathname + u.search)) throw new StepRefused('Potentially destructive route was refused');
          await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
          break;
        }
        case 'click': {
          if (DESTRUCTIVE_NAME.test(s.target.name || '')) throw new StepRefused(`Refused to click potentially destructive control "${s.target.name}"`);
          await loc.waitFor({ state: 'visible', timeout: STEP_TIMEOUT });
          const isSubmit = await loc.evaluate((el) =>
            (el.tagName === 'INPUT' && ['submit', 'image'].includes(el.type)) ||
            (el.tagName === 'BUTTON' && (el.getAttribute('type') || 'submit') === 'submit' && !!el.form)).catch(() => false);
          if (isSubmit && !allowFormSubmission) throw new StepRefused('Form submission is disabled for this run');
          const href = await loc.evaluate((el) => (el.closest('a') ? el.closest('a').href : null)).catch(() => null);
          if (href) {
            try {
              const hu = new URL(href);
              if (hu.origin !== origin) throw new StepRefused('Link leads outside the authorized site');
              if (UNSAFE_ROUTE.test(hu.pathname + hu.search)) throw new StepRefused('Link leads to a potentially destructive route');
            } catch (e) { if (e instanceof StepRefused) throw e; }
          }
          await loc.click({ timeout: STEP_TIMEOUT });
          await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
          break;
        }
        case 'fill': {
          let value = s.value || '';
          if (/\{\{TEST_(USERNAME|PASSWORD)\}\}/.test(value)) {
            if (!credentials.username) throw new StepRefused('Scenario needs a test account but none was configured');
            value = value.replace(/\{\{TEST_USERNAME\}\}/g, credentials.username).replace(/\{\{TEST_PASSWORD\}\}/g, credentials.password || '');
          }
          await loc.fill(value, { timeout: STEP_TIMEOUT });
          break;
        }
        case 'press': {
          const key = s.value === ' ' ? 'Space' : s.value;
          if (!ALLOWED_KEYS.has(key)) throw new StepRefused(`Key "${s.value}" is not allowed`);
          if (key === 'Enter' && !allowFormSubmission) {
            const inForm = await page.evaluate(() => Boolean(document.activeElement && document.activeElement.form)).catch(() => false);
            if (inForm) throw new StepRefused('Pressing Enter inside a form would submit it; submission is disabled');
          }
          await page.keyboard.press(key);
          break;
        }
        case 'select':
          await loc.selectOption({ label: s.value }, { timeout: STEP_TIMEOUT }).catch(() => loc.selectOption(s.value, { timeout: STEP_TIMEOUT }));
          break;
        case 'check':
          await loc.check({ timeout: STEP_TIMEOUT });
          break;
        case 'expectVisible':
          await loc.waitFor({ state: 'visible', timeout: 5000 });
          break;
        case 'expectHidden':
          await loc.waitFor({ state: 'hidden', timeout: 5000 });
          break;
        case 'expectUrlContains':
          if (!(await poll(() => page.url().includes(s.value || '')))) throw new Error(`URL was "${page.url()}"`);
          break;
        case 'expectTitleContains':
          if (!(await poll(async () => (await page.title()).toLowerCase().includes((s.value || '').toLowerCase())))) throw new Error(`Title was "${await page.title()}"`);
          break;
        case 'expectText':
          await page.getByText(s.value || '', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 });
          break;
        default:
          throw new StepRefused('Unsupported action');
      }
      results.push({ order, action: text, status: 'passed' });
    } catch (e) {
      const msg = String(e.message || e).split('\n')[0].slice(0, 400);
      if (e instanceof StepRefused || !isExpect) {
        results.push({ order, action: text, status: 'blocked', detail: msg });
        outcome = 'blocked';
        error = `Step ${order} could not be executed: ${msg}`;
      } else {
        results.push({ order, action: text, status: 'failed', detail: msg });
        outcome = 'failed';
        error = `Assertion failed at step ${order} (${text}): ${msg}`;
      }
      break;
    }
  }
  for (let i = results.length; i < steps.length; i++) {
    const p = stepSchema.safeParse(steps[i]);
    results.push({ order: i + 1, action: p.success ? describeStep(p.data) : 'invalid', status: 'skipped' });
  }

  if (scenario.expectedBehaviorKnown === false && outcome !== 'blocked') outcome = 'needs_review';
  return { status: outcome, stepResults: results, error, durationMs: Date.now() - started, finalUrl: page.url() };
};

module.exports = { runScenario, describeStep, DESTRUCTIVE_NAME };
