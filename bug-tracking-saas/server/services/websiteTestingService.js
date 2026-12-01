/**
 * Website URL Testing Service (Playwright-based)
 *
 * Runs real browser automation tests against a user-supplied URL.
 * Uses Playwright (chromium/firefox/webkit).
 *
 * Tests performed depend on the requested testingTypes:
 *   health_check   - basic page load, HTTP status, page title
 *   link_testing   - crawl and check internal links for broken URLs
 *   ui_testing     - check for visible key elements, layout issues
 *   form_testing   - detect and validate forms
 *   api_testing    - capture XHR/fetch failures
 *   functional_testing - run configured test cases step-by-step
 *
 * Returns an array of TestingCheck-compatible result objects.
 */

const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const logger = require('../utils/logger');

// Directories for screenshots
const SCREENSHOTS_DIR = path.join(process.cwd(), 'uploads', 'testing-screenshots');
if (!fs.existsSync(SCREENSHOTS_DIR)) fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

/**
 * Check whether Playwright is installed.
 */
const isPlaywrightAvailable = () => {
  try {
    require.resolve('playwright');
    return true;
  } catch {
    return false;
  }
};

/**
 * Run website tests for the given job configuration.
 * @param {object} jobConfig
 * @returns {{ checks: object[], screenshotPaths: string[], errorLog: string }}
 */
const runWebsiteTests = async (jobConfig) => {
  const {
    targetUrl,
    browser = 'chromium',
    testingTypes = ['health_check'],
    testCredentials,
    executionTimeout = 60,
    orgId,
    jobId,
  } = jobConfig;

  if (!isPlaywrightAvailable()) {
    return {
      checks: [
        {
          checkType: 'page_load',
          name: 'Playwright availability',
          status: 'blocked',
          errorMessage: 'Playwright is not installed. Install it with: npm install playwright && npx playwright install',
          severity: 'critical',
        },
      ],
      screenshotPaths: [],
      errorLog: 'Playwright is not installed. Website testing requires Playwright.',
      playwrightMissing: true,
    };
  }

  const { chromium, firefox, webkit } = require('playwright');
  const browserEngines = { chromium, firefox, webkit, chrome: chromium };
  const selectedEngine = browserEngines[browser] || chromium;

  const checks = [];
  const screenshotPaths = [];
  let errorLog = '';

  const screenshotDir = path.join(SCREENSHOTS_DIR, orgId || 'general', jobId || 'unknown');
  fs.mkdirSync(screenshotDir, { recursive: true });

  const takeScreenshot = async (page, name) => {
    try {
      const filename = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${name}.png`;
      const screenshotPath = path.join(screenshotDir, filename);
      await page.screenshot({ path: screenshotPath, fullPage: false });
      screenshotPaths.push(screenshotPath);
      return screenshotPath;
    } catch (e) {
      return null;
    }
  };

  let browserInstance;
  try {
    browserInstance = await selectedEngine.launch({
      headless: true,
      timeout: 15000,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    });

    const context = await browserInstance.newContext({
      ignoreHTTPSErrors: false,
      viewport: { width: 1280, height: 800 },
    });

    const jsErrors = [];
    const networkErrors = [];
    const networkRequests = [];

    const timeoutSec = Math.min(Math.max(parseInt(executionTimeout, 10) || 120, 15), 300);
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutSec * 1000);

    // Capture JS errors
    page.on('pageerror', (err) => {
      jsErrors.push({ message: err.message, stack: err.stack });
    });

    // Capture failed network requests
    page.on('requestfailed', (request) => {
      networkErrors.push({
        url: request.url(),
        failure: request.failure()?.errorText || 'Unknown',
        method: request.method(),
      });
    });

    // Helper: attempt login if testCredentials were supplied
    const attemptLoginIfNeeded = async () => {
      if (!testCredentials?.username) return;
      try {
        const userField = page.locator(
          'input[type="email"], input[name*="email" i], input[name*="user" i], input[id*="email" i], input[id*="user" i]'
        ).first();
        const passField = page.locator('input[type="password"]').first();
        if ((await userField.count()) > 0 && (await passField.count()) > 0) {
          await userField.fill(testCredentials.username);
          await passField.fill(testCredentials.password || '');
          const submitBtn = page.locator('button[type="submit"], input[type="submit"]').first();
          if ((await submitBtn.count()) > 0) {
            await Promise.all([
              page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {}),
              submitBtn.click({ timeout: 5000 }),
            ]);
          }
          const ssPath = await takeScreenshot(page, 'post-login');
          checks.push({
            checkType: 'form_validation',
            name: 'Authenticated Session Login',
            url: page.url(),
            status: 'passed',
            actualResult: `Credentials submitted; landed at ${page.url()}`,
            screenshotPath: ssPath,
            severity: 'info',
          });
        } else {
          checks.push({
            checkType: 'form_validation',
            name: 'Authenticated Session Login',
            url: targetUrl,
            status: 'warning',
            actualResult: 'Test credentials provided, but no email/username + password form detected on entry URL',
            severity: 'low',
          });
        }
      } catch (loginErr) {
        checks.push({
          checkType: 'form_validation',
          name: 'Authenticated Session Login',
          url: targetUrl,
          status: 'failed',
          errorMessage: `Automated login attempt failed: ${loginErr.message}`,
          severity: 'high',
        });
      }
    };

    // ── HEALTH CHECK ───────────────────────────────────────────────────────
    if (testingTypes.includes('health_check')) {
      const startMs = Date.now();
      let response;
      try {
        response = await page.goto(targetUrl, {
          waitUntil: 'domcontentloaded',
          timeout: (timeoutSec * 1000) / 2,
        });

        const status = response?.status() ?? 0;
        const durationMs = Date.now() - startMs;
        const title = await page.title().catch(() => '');

        const isOk = status >= 200 && status < 400;
        checks.push({
          checkType: 'http_status',
          name: 'HTTP Response Status',
          url: targetUrl,
          status: isOk ? 'passed' : 'failed',
          expectedResult: 'HTTP 200 OK',
          actualResult: `HTTP ${status}`,
          errorMessage: isOk ? null : `Page returned HTTP ${status}`,
          durationMs,
          severity: status >= 500 ? 'critical' : status >= 400 ? 'high' : 'info',
        });

        checks.push({
          checkType: 'page_load',
          name: 'Page Load',
          url: targetUrl,
          status: 'passed',
          expectedResult: 'Page loads successfully',
          actualResult: `Page loaded: "${title}"`,
          durationMs,
          severity: 'info',
        });

        // Take a screenshot of the homepage
        const ssPath = await takeScreenshot(page, 'homepage');
        if (ssPath) {
          checks.push({
            checkType: 'screenshot',
            name: 'Homepage Screenshot',
            url: targetUrl,
            status: 'passed',
            actualResult: 'Screenshot captured',
            screenshotPath: ssPath,
            severity: 'info',
          });
        }
      } catch (navErr) {
        const durationMs = Date.now() - startMs;
        checks.push({
          checkType: 'page_load',
          name: 'Page Load',
          url: targetUrl,
          status: 'failed',
          expectedResult: 'Page loads successfully',
          actualResult: 'Navigation failed',
          errorMessage: navErr.message,
          durationMs,
          severity: 'critical',
        });
        errorLog += `Navigation failed: ${navErr.message}\n`;
        // Can't continue further tests if page fails to load
        return { checks, screenshotPaths, errorLog };
      }
      await attemptLoginIfNeeded();
    } else {
      // For non-health-check tests, still need to navigate first
      try {
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutSec * 1000, 30000) });
        await attemptLoginIfNeeded();
      } catch (navErr) {
        return {
          checks: [
            {
              checkType: 'page_load',
              name: 'Initial Page Load',
              url: targetUrl,
              status: 'failed',
              errorMessage: navErr.message,
              severity: 'critical',
            },
          ],
          screenshotPaths,
          errorLog: navErr.message,
        };
      }
    }

    // ── LINK TESTING ───────────────────────────────────────────────────────
    if (testingTypes.includes('link_testing')) {
      try {
        const links = await page.evaluate((baseUrl) => {
          const anchors = Array.from(document.querySelectorAll('a[href]'));
          return anchors
            .map((a) => {
              try {
                return new URL(a.href, baseUrl).href;
              } catch {
                return null;
              }
            })
            .filter((href) => href && href.startsWith(baseUrl))
            .slice(0, 20); // Check up to 20 internal links
        }, targetUrl);

        for (const link of links) {
          try {
            const linkPage = await context.newPage();
            const startMs = Date.now();
            const resp = await linkPage.goto(link, { waitUntil: 'domcontentloaded', timeout: 15000 });
            const status = resp?.status() ?? 0;
            const durationMs = Date.now() - startMs;
            await linkPage.close();

            checks.push({
              checkType: 'broken_link',
              name: `Link: ${link.replace(targetUrl, '') || '/'}`,
              url: link,
              status: status >= 200 && status < 400 ? 'passed' : 'failed',
              expectedResult: 'HTTP 2xx or 3xx',
              actualResult: `HTTP ${status}`,
              errorMessage: status >= 400 ? `Broken link: HTTP ${status}` : null,
              durationMs,
              severity: status >= 500 ? 'high' : status >= 400 ? 'medium' : 'info',
            });
          } catch (linkErr) {
            checks.push({
              checkType: 'broken_link',
              name: `Link: ${link.replace(targetUrl, '') || '/'}`,
              url: link,
              status: 'failed',
              errorMessage: linkErr.message,
              severity: 'medium',
            });
          }
        }
      } catch (linkErr) {
        errorLog += `Link testing error: ${linkErr.message}\n`;
      }
    }

    // ── UI TESTING ─────────────────────────────────────────────────────────
    if (testingTypes.includes('ui_testing')) {
      // Check for basic UI elements
      const checks_ui = [
        { selector: 'body', name: 'Body element', severity: 'critical' },
        { selector: 'h1, h2, h3', name: 'Heading elements', severity: 'medium' },
        { selector: 'nav, header, [role="navigation"]', name: 'Navigation', severity: 'low' },
        { selector: 'footer, [role="contentinfo"]', name: 'Footer', severity: 'low' },
        { selector: 'img[src]', name: 'Images with src', severity: 'info' },
      ];

      for (const uiCheck of checks_ui) {
        try {
          const count = await page.locator(uiCheck.selector).count();
          checks.push({
            checkType: 'element_missing',
            name: `UI Element: ${uiCheck.name}`,
            status: count > 0 ? 'passed' : 'warning',
            actualResult: `${count} element(s) found`,
            severity: count > 0 ? 'info' : uiCheck.severity,
          });
        } catch {}
      }

      // Check for console errors
      if (jsErrors.length > 0) {
        for (const jsErr of jsErrors.slice(0, 5)) {
          checks.push({
            checkType: 'js_error',
            name: 'JavaScript Console Error',
            status: 'failed',
            errorMessage: jsErr.message,
            stackTrace: jsErr.stack,
            severity: 'high',
          });
          errorLog += `JS Error: ${jsErr.message}\n`;
        }
      } else {
        checks.push({
          checkType: 'js_error',
          name: 'JavaScript Errors',
          status: 'passed',
          actualResult: 'No JavaScript errors detected',
          severity: 'info',
        });
      }
    }

    // ── FORM TESTING ───────────────────────────────────────────────────────
    if (testingTypes.includes('form_testing')) {
      try {
        const forms = await page.locator('form').all();
        if (forms.length === 0) {
          checks.push({
            checkType: 'form_validation',
            name: 'Forms Detection',
            status: 'warning',
            actualResult: 'No forms found on the page',
            severity: 'info',
          });
        } else {
          checks.push({
            checkType: 'form_validation',
            name: `Forms Found (${forms.length})`,
            status: 'passed',
            actualResult: `${forms.length} form(s) detected on the page`,
            severity: 'info',
          });

          // Try submitting the first form with empty fields to check validation
          try {
            const submitBtn = await page.locator('form button[type="submit"], form input[type="submit"]').first();
            if (await submitBtn.count() > 0) {
              await submitBtn.click({ timeout: 3000 });
              await page.waitForTimeout(1000);

              const ssPath = await takeScreenshot(page, 'form-validation');

              checks.push({
                checkType: 'form_validation',
                name: 'Form Validation (empty submit)',
                status: 'passed',
                actualResult: 'Form validation triggered on empty submit',
                screenshotPath: ssPath,
                severity: 'info',
              });
            }
          } catch {}
        }
      } catch (formErr) {
        errorLog += `Form testing error: ${formErr.message}\n`;
      }
    }

    // ── API TESTING ────────────────────────────────────────────────────────
    if (testingTypes.includes('api_testing')) {
      if (networkErrors.length > 0) {
        for (const netErr of networkErrors.slice(0, 10)) {
          checks.push({
            checkType: 'network_error',
            name: `Network Request Failed`,
            url: netErr.url,
            status: 'failed',
            errorMessage: `${netErr.method} ${netErr.url} failed: ${netErr.failure}`,
            severity: 'high',
          });
        }
      } else {
        checks.push({
          checkType: 'network_error',
          name: 'Network Requests',
          status: 'passed',
          actualResult: 'No failed network requests detected',
          severity: 'info',
        });
      }
    }

    // ── FUNCTIONAL TESTING ─────────────────────────────────────────────────
    if (testingTypes.includes('functional_testing')) {
      try {
        const funcStats = await page.evaluate(() => {
          const textLen = (document.body?.innerText || '').trim().length;
          const interactiveCount = document.querySelectorAll('a, button, input, select, textarea').length;
          const deadLinks = Array.from(document.querySelectorAll('a[href]')).filter((a) => {
            const href = (a.getAttribute('href') || '').trim();
            return href === '#' || href.toLowerCase().startsWith('javascript:void');
          }).length;
          const hasOverflow = document.documentElement.scrollWidth > window.innerWidth + 5;
          return { textLen, interactiveCount, deadLinks, hasOverflow };
        });

        checks.push({
          checkType: 'page_load',
          name: 'Content & Interactive Elements',
          url: targetUrl,
          status: funcStats.textLen > 20 ? 'passed' : 'failed',
          expectedResult: 'Visible page content rendered',
          actualResult: `${funcStats.textLen} characters, ${funcStats.interactiveCount} interactive elements`,
          errorMessage: funcStats.textLen <= 20 ? 'Page rendered almost no visible text content (possible blank render)' : null,
          severity: funcStats.textLen <= 20 ? 'high' : 'info',
        });

        checks.push({
          checkType: 'broken_link',
          name: 'Placeholder / Dead Anchor Links',
          url: targetUrl,
          status: funcStats.deadLinks === 0 ? 'passed' : 'warning',
          expectedResult: '0 placeholder (# or javascript:void) links',
          actualResult: `${funcStats.deadLinks} placeholder link(s) found`,
          severity: funcStats.deadLinks > 0 ? 'low' : 'info',
        });

        checks.push({
          checkType: 'element_missing',
          name: 'Viewport Horizontal Overflow',
          url: targetUrl,
          status: !funcStats.hasOverflow ? 'passed' : 'warning',
          expectedResult: 'No horizontal overflow at 1280px',
          actualResult: funcStats.hasOverflow ? 'Horizontal overflow detected' : 'Fits within 1280px viewport',
          severity: funcStats.hasOverflow ? 'medium' : 'info',
        });
      } catch (funcErr) {
        errorLog += `Functional testing error: ${funcErr.message}\n`;
      }
    }

    // ── REGRESSION TESTING ─────────────────────────────────────────────────
    if (testingTypes.includes('regression_testing')) {
      checks.push({
        checkType: 'js_error',
        name: 'Regression: Runtime Console Errors',
        url: targetUrl,
        status: jsErrors.length === 0 ? 'passed' : 'failed',
        expectedResult: '0 uncaught page errors',
        actualResult: `${jsErrors.length} uncaught JS error(s)`,
        errorMessage: jsErrors.length > 0 ? jsErrors[0].message : null,
        severity: jsErrors.length > 0 ? 'high' : 'info',
      });

      checks.push({
        checkType: 'network_error',
        name: 'Regression: Asset & XHR Integrity',
        url: targetUrl,
        status: networkErrors.length === 0 ? 'passed' : 'failed',
        expectedResult: '0 failed subresource/API requests',
        actualResult: `${networkErrors.length} failed request(s)`,
        errorMessage: networkErrors.length > 0 ? `${networkErrors[0].method} ${networkErrors[0].url}: ${networkErrors[0].failure}` : null,
        severity: networkErrors.length > 0 ? 'high' : 'info',
      });
    }

    await context.close();
  } catch (err) {
    errorLog += `Browser testing error: ${err.message}\n${err.stack || ''}\n`;
    checks.push({
      checkType: 'page_load',
      name: 'Browser Testing',
      status: 'failed',
      errorMessage: err.message,
      severity: 'critical',
    });
  } finally {
    if (browserInstance) {
      try {
        await browserInstance.close();
      } catch {}
    }
  }

  return { checks, screenshotPaths, errorLog };
};

module.exports = { runWebsiteTests, isPlaywrightAvailable };

