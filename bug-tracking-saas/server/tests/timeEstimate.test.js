const { estimateTimeoutSec } = require('../services/lab/timeEstimate');

describe('website test default time limit', () => {
  const full = { maxPages: 1, viewports: ['desktop', 'tablet', 'mobile'], aiPageLimit: 5, maxElementTestsPerPage: 40 };

  test('a 1-page full-scope run with k6 + ZAP gets far more than the old 195 s', () => {
    const t = estimateTimeoutSec({ ...full, tools: ['k6', 'zap_baseline'], performance: { durationSec: 20 } });
    expect(t).toBeGreaterThanOrEqual(700);
    expect(t).toBeLessThan(900);
  });

  test('budget grows with the selected work', () => {
    const base = estimateTimeoutSec(full);
    expect(estimateTimeoutSec({ ...full, tools: ['zap_baseline'] })).toBe(base + 330);
    expect(estimateTimeoutSec({ ...full, tools: ['k6'], performance: { durationSec: 60 } })).toBe(base + 120);
    expect(estimateTimeoutSec({ ...full, aiConfigured: false })).toBeLessThan(base);
    expect(estimateTimeoutSec({ ...full, maxPages: 5 })).toBeGreaterThan(base);
  });

  test('has a 3-minute floor and the 1-hour cap', () => {
    expect(estimateTimeoutSec({ maxPages: 1, scope: ['page'], viewports: ['desktop'], aiPageLimit: 0 })).toBe(180);
    expect(estimateTimeoutSec({ ...full, maxPages: 100, aiPageLimit: 20, tools: ['k6', 'zap_baseline', 'newman'] })).toBe(3600);
  });
});
