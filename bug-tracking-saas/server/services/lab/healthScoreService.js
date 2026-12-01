/**
 * Project Health Score — computed only from executed TestingChecks.
 *
 * Inputs: the latest finished website job and the latest finished ZIP job of the project
 * (completed, or cancelled/timeout with partial results). Their checks are combined.
 *
 * Category score (0–100):
 *     score = 100 × P / (P + Σ penalty)
 *     P        = number of PASSED checks in the category
 *     penalty  = severity weight of each FAILED check (critical 8, high 4, medium 2, low 1, info 0.5);
 *                WARNING checks count half
 *   blocked / needs_review / not_tested checks are excluded (they were not judged).
 *   A category with no judged checks is "Not Tested" (null) — never treated as passing.
 *
 * Test Coverage category = element coverage % of the latest website job (elements tested / discovered).
 * Overall = mean of the categories that were tested; `testedCategories` says how many that is.
 */
const mongoose = require('mongoose');
const { TestingJob, TestingCheck } = require('../../models/TestingLab');

const CATEGORIES = ['UI', 'Functional', 'API', 'Accessibility', 'Performance', 'Security', 'Code Quality', 'Test Coverage'];
const FOLD = { Build: 'Code Quality', Runtime: 'Functional' };
const WEIGHT = { critical: 8, high: 4, medium: 2, low: 1, info: 0.5 };
const FINISHED = ['completed', 'cancelled', 'timeout'];

const scoreFromRows = (rows) => {
  const acc = {};
  for (const r of rows) {
    const cat = FOLD[r._id.category] || r._id.category;
    if (!CATEGORIES.includes(cat)) continue;
    const a = (acc[cat] ||= { passed: 0, failed: 0, warning: 0, penalty: 0, critical: 0, high: 0 });
    const w = WEIGHT[r._id.severity] ?? 1;
    if (r._id.status === 'passed') a.passed += r.n;
    else if (r._id.status === 'failed') { a.failed += r.n; a.penalty += w * r.n; }
    else if (r._id.status === 'warning') { a.warning += r.n; a.penalty += 0.5 * w * r.n; }
    if (['failed', 'warning'].includes(r._id.status) && r._id.severity === 'critical') a.critical += r.n;
    if (['failed', 'warning'].includes(r._id.status) && r._id.severity === 'high') a.high += r.n;
  }
  return acc;
};

const aggregateFor = (jobIds) => TestingCheck.aggregate([
  { $match: { job: { $in: jobIds }, status: { $in: ['passed', 'failed', 'warning'] }, category: { $ne: null } } },
  { $group: { _id: { job: '$job', category: '$category', status: '$status', severity: '$severity' }, n: { $sum: 1 } } },
]);

const buildCategories = (acc, coveragePct) => CATEGORIES.map((name) => {
  if (name === 'Test Coverage') {
    return { name, score: coveragePct == null ? null : coveragePct, status: coveragePct == null ? 'not_tested' : 'tested', basis: coveragePct == null ? 'No website run with element inventory' : 'Element coverage of latest website run' };
  }
  const a = acc[name];
  const judged = a ? a.passed + a.failed + a.warning : 0;
  if (!judged) return { name, score: null, status: 'not_tested', passed: 0, failed: 0, warning: 0 };
  return { name, score: Math.round((100 * a.passed) / (a.passed + a.penalty)), status: 'tested', passed: a.passed, failed: a.failed, warning: a.warning, critical: a.critical, high: a.high, penalty: a.penalty };
});

const overallOf = (cats) => {
  const tested = cats.filter((c) => c.score != null);
  return { overall: tested.length ? Math.round(tested.reduce((s, c) => s + c.score, 0) / tested.length) : null, testedCategories: tested.length };
};

const getProjectHealth = async (orgId, projectId) => {
  const org = new mongoose.Types.ObjectId(String(orgId));
  const proj = new mongoose.Types.ObjectId(String(projectId));
  const [web, zip] = await Promise.all(['website_url', 'zip_upload'].map((t) =>
    TestingJob.findOne({ organization: org, project: proj, jobType: t, status: { $in: FINISHED }, totalTests: { $gt: 0 } }).sort({ completedAt: -1 }).lean()));
  const basis = [web, zip].filter(Boolean);
  const rows = basis.length ? await aggregateFor(basis.map((j) => j._id)) : [];
  const cats = buildCategories(scoreFromRows(rows), web ? web.coverage?.percent ?? null : null);
  const { overall, testedCategories } = overallOf(cats);

  // Trend: per finished job (last 12), same formula on that job alone
  const history = await TestingJob.find({ organization: org, project: proj, status: { $in: FINISHED }, totalTests: { $gt: 0 } }).sort({ completedAt: -1 }).limit(12)
    .select('_id jobType completedAt coverage testingProjectName websiteName projectDisplayName').lean();
  const hrows = history.length ? await aggregateFor(history.map((j) => j._id)) : [];
  const byJob = {};
  for (const r of hrows) (byJob[String(r._id.job)] ||= []).push(r);
  const trend = history.reverse().map((j) => {
    const c = buildCategories(scoreFromRows(byJob[String(j._id)] || []), j.jobType === 'website_url' ? j.coverage?.percent ?? null : null);
    return { jobId: j._id, jobType: j.jobType, at: j.completedAt, label: j.testingProjectName || j.websiteName || j.projectDisplayName, ...overallOf(c) };
  });

  const criticalFindings = cats.reduce((s, c) => s + (c.critical || 0), 0);
  const highFindings = cats.reduce((s, c) => s + (c.high || 0), 0);
  return {
    overall, testedCategories, totalCategories: CATEGORIES.length, categories: cats, criticalFindings, highFindings,
    coverage: web ? web.coverage : null,
    basedOn: basis.map((j) => ({ jobId: j._id, jobType: j.jobType, completedAt: j.completedAt })),
    trend,
    formula: 'Category = 100 × passed / (passed + Σ severity penalty of failures; warnings count half). Weights: critical 8, high 4, medium 2, low 1, info 0.5. Untested categories are excluded from the overall score.',
  };
};

module.exports = { getProjectHealth, CATEGORIES, WEIGHT, _internal: { scoreFromRows, buildCategories, overallOf } };
