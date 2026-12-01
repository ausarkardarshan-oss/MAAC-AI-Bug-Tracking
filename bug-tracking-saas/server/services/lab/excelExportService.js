/**
 * Excel (.xlsx) export of real bug data (ExcelJS). Never writes sample rows.
 *
 * Filters: ids (selected bugs) | job (bugs created from a testing run) | project | assignee | severity | status
 * Sheets:  Bugs (always) · Summary + Findings (when exporting a single testing run)
 */
const ExcelJS = require('exceljs');
const mongoose = require('mongoose');
const Issue = require('../../models/Issue');
const Attachment = require('../../models/Attachment');
const { TestingJob, TestingCheck } = require('../../models/TestingLab');

const SEV_FILL = { critical: 'FFDC2626', high: 'FFF97316', medium: 'FFFACC15', low: 'FF60A5FA', informational: 'FF9CA3AF', info: 'FF9CA3AF' };
const HEADER_FILL = 'FF4F46E5';
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v));

const BUG_COLUMNS = [
  { header: 'Bug ID', key: 'identifier', width: 12 },
  { header: 'Bug Title', key: 'title', width: 48 },
  { header: 'Description', key: 'description', width: 60 },
  { header: 'Project', key: 'project', width: 20 },
  { header: 'Page/Module', key: 'module', width: 20 },
  { header: 'URL', key: 'url', width: 40 },
  { header: 'Severity', key: 'severity', width: 12 },
  { header: 'Priority', key: 'priority', width: 11 },
  { header: 'Category', key: 'category', width: 15 },
  { header: 'Steps to Reproduce', key: 'steps', width: 50 },
  { header: 'Expected Result', key: 'expected', width: 36 },
  { header: 'Actual Result', key: 'actual', width: 36 },
  { header: 'Assigned Developer', key: 'assignee', width: 24 },
  { header: 'Status', key: 'status', width: 14 },
  { header: 'Test Case ID', key: 'testCase', width: 26 },
  { header: 'Test Run ID', key: 'testRun', width: 26 },
  { header: 'Testing Job ID', key: 'job', width: 26 },
  { header: 'Source', key: 'source', width: 14 },
  { header: 'Created Date', key: 'createdAt', width: 18 },
  { header: 'Screenshot/Attachment Reference', key: 'attachments', width: 44 },
];

const stripMd = (s) => String(s || '').replace(/<!--[\s\S]*?-->/g, '').replace(/```/g, '').replace(/\*\*/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 32000);
const categoryOf = (issue, check) => check?.category || (String(issue.description || '').match(/\*\*Category:\*\*\s*([A-Za-z ]+)/) || [])[1]?.trim() || (issue.type === 'security' ? 'Security' : '');
const urlOf = (issue, check) => check?.url || (String(issue.environment?.additionalInfo || '').match(/Tested URL:\s*(\S+)/) || [])[1] || '';

/** Build the Mongo filter for bugs from export parameters (always org-scoped). */
const buildBugFilter = async (orgId, { ids, job, project, assignee, severity, status }) => {
  const f = { organization: orgId, deletedAt: null, type: { $in: ['bug', 'security'] } };
  if (ids && ids.length) f._id = { $in: ids.filter(isId) };
  if (job) {
    const j = await TestingJob.findOne({ _id: job, organization: orgId }).select('detectedBugs').lean();
    f._id = { $in: (j?.detectedBugs || []).filter((id) => !f._id || f._id.$in.some((x) => String(x) === String(id))) };
  }
  if (project && isId(project)) f.project = project;
  if (assignee && isId(assignee)) f.assignee = assignee;
  if (severity) f.severity = { $in: String(severity).split(',') };
  if (status) f.status = { $in: String(status).split(',') };
  return f;
};

const styleHeader = (ws) => {
  const row = ws.getRow(1);
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  row.alignment = { vertical: 'middle', wrapText: true };
  row.height = 22;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
};

const colorSeverity = (ws, key) => {
  const col = ws.getColumn(key);
  col.eachCell((cell, rowNumber) => {
    if (rowNumber === 1) return;
    const argb = SEV_FILL[String(cell.value || '').toLowerCase()];
    if (argb) { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }; cell.font = { bold: true, color: { argb: ['medium', 'informational', 'info'].includes(String(cell.value).toLowerCase()) ? 'FF111827' : 'FFFFFFFF' } }; }
  });
};

/**
 * @returns {Promise<{buffer: Buffer, count: number, fileName: string}>}
 */
const exportBugsWorkbook = async (orgId, params = {}) => {
  const filter = await buildBugFilter(orgId, params);
  const issues = await Issue.find(filter).sort({ createdAt: -1 }).limit(5000)
    .populate('project', 'name key').populate('assignee', 'firstName lastName email').lean();
  const ids = issues.map((i) => i._id);
  const [checks, atts, jobs] = await Promise.all([
    TestingCheck.find({ organization: orgId, linkedIssue: { $in: ids } }).select('linkedIssue testCase job module url category').lean(),
    Attachment.find({ organization: orgId, issue: { $in: ids }, deletedAt: null }).select('issue originalName url').lean(),
    TestingJob.find({ organization: orgId, detectedBugs: { $in: ids } }).select('_id detectedBugs linkedTestRun').lean(),
  ]);
  const checkByIssue = Object.fromEntries(checks.map((c) => [String(c.linkedIssue), c]));
  const jobByIssue = {};
  for (const j of jobs) for (const b of j.detectedBugs) jobByIssue[String(b)] = j;
  const attByIssue = {};
  for (const a of atts) (attByIssue[String(a.issue)] ||= []).push(a.url || a.originalName);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'MAAC AI Testing Lab';
  wb.created = new Date();
  const ws = wb.addWorksheet('Bugs');
  ws.columns = BUG_COLUMNS;
  for (const i of issues) {
    const c = checkByIssue[String(i._id)];
    const j = jobByIssue[String(i._id)];
    ws.addRow({
      identifier: i.identifier, title: i.title, description: stripMd(i.description), project: i.project ? `${i.project.name} (${i.project.key})` : '',
      module: c?.module || '', url: urlOf(i, c), severity: i.severity, priority: i.priority, category: categoryOf(i, c),
      steps: i.stepsToReproduce || '', expected: i.expectedResult || '', actual: i.actualResult || '',
      assignee: i.assignee ? `${i.assignee.firstName} ${i.assignee.lastName} <${i.assignee.email}>` : 'Unassigned', status: i.status,
      testCase: c?.testCase ? String(c.testCase) : '', testRun: j?.linkedTestRun ? String(j.linkedTestRun) : '', job: j ? String(j._id) : '',
      source: j ? 'Testing Lab' : 'Manual', createdAt: i.createdAt, attachments: (attByIssue[String(i._id)] || []).join('\n'),
    });
  }
  ws.getColumn('createdAt').numFmt = 'yyyy-mm-dd hh:mm';
  ws.eachRow((row, n) => { if (n > 1) row.alignment = { vertical: 'top', wrapText: true }; });
  styleHeader(ws);
  colorSeverity(ws, 'severity');

  // Single-run export: add Summary + all Findings (including ones not converted to bugs)
  if (params.job) {
    const job = await TestingJob.findOne({ _id: params.job, organization: orgId }).populate('project', 'name key').lean();
    if (job) {
      const s = wb.addWorksheet('Summary');
      s.columns = [{ header: 'Metric', key: 'k', width: 34 }, { header: 'Value', key: 'v', width: 70 }];
      const rows = [
        ['Testing Run', job.testingProjectName || job.websiteName || job.projectDisplayName || String(job._id)], ['Project', job.project ? `${job.project.name} (${job.project.key})` : ''],
        ['Type', job.jobType === 'website_url' ? 'Website URL' : 'Project ZIP'], ['Target', job.targetUrl || job.zipFileName || ''], ['Environment', job.targetEnvironment || ''],
        ['Browser', job.browser || ''], ['Status', job.status], ['Started', job.startedAt], ['Completed', job.completedAt], ['Duration (s)', job.durationMs ? Math.round(job.durationMs / 1000) : ''],
        ['Total tests', job.totalTests], ['Passed', job.passedTests], ['Failed (incl. warnings)', job.failedTests], ['Blocked', job.blockedTests], ['Not tested / skipped', job.skippedTests],
        ['Pass rate (%)', job.passRate], ['Pages discovered', job.coverage?.pages], ['Elements discovered', job.coverage?.elementsDiscovered], ['Elements tested', job.coverage?.elementsTested],
        ['Element coverage (%)', job.coverage?.percent], ['AI test cases generated', job.coverage?.testCasesGenerated], ['AI status', job.aiStatus], ['Bugs created', (job.detectedBugs || []).length],
        ['AI summary (AI-generated, unverified)', job.aiSummary?.summary || ''],
      ];
      rows.forEach(([k, v]) => s.addRow({ k, v: v == null ? '' : v }));
      s.getColumn('v').alignment = { wrapText: true, vertical: 'top' };
      styleHeader(s);

      const f = wb.addWorksheet('Findings');
      f.columns = [
        { header: 'Check ID', key: 'id', width: 26 }, { header: 'Status', key: 'status', width: 13 }, { header: 'Severity', key: 'severity', width: 11 },
        { header: 'Category', key: 'category', width: 15 }, { header: 'Type', key: 'type', width: 18 }, { header: 'Name', key: 'name', width: 50 },
        { header: 'Page/Module', key: 'module', width: 18 }, { header: 'URL', key: 'url', width: 40 }, { header: 'Viewport', key: 'vp', width: 10 },
        { header: 'Expected', key: 'expected', width: 36 }, { header: 'Actual', key: 'actual', width: 40 }, { header: 'Origin', key: 'origin', width: 13 },
        { header: 'AI explanation (unverified)', key: 'ai', width: 50 }, { header: 'Bug', key: 'bug', width: 26 },
      ];
      const fc = await TestingCheck.find({ job: job._id, organization: orgId, status: { $in: ['failed', 'warning', 'blocked', 'needs_review'] } }).sort({ createdAt: 1 }).limit(5000).lean();
      fc.forEach((c) => f.addRow({ id: String(c._id), status: c.status, severity: c.severity, category: c.category || '', type: c.checkType, name: c.name, module: c.module || '', url: c.url || '',
        vp: c.viewport || '', expected: c.expectedResult || '', actual: c.actualResult || c.errorMessage || '', origin: c.origin === 'ai_generated' ? 'AI scenario' : 'Rule',
        ai: c.aiAnalysis?.explanation ? `${c.aiAnalysis.explanation}\nFix: ${c.aiAnalysis.suggestedFix}` : '', bug: c.linkedIssue ? String(c.linkedIssue) : '' }));
      f.eachRow((row, n) => { if (n > 1) row.alignment = { vertical: 'top', wrapText: true }; });
      styleHeader(f);
      colorSeverity(f, 'severity');
    }
  }

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  return { buffer, count: issues.length, fileName: `maac-bug-report-${params.job ? `run-${String(params.job).slice(-6)}-` : ''}${stamp}.xlsx`, issues };
};

module.exports = { exportBugsWorkbook, buildBugFilter, BUG_COLUMNS };
