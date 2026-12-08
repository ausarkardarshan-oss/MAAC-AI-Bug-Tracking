/**
 * Excel (.xlsx) export of real bug data (ExcelJS). Never writes sample rows.
 *
 * Filters: ids (selected bugs) | job (bugs created from a testing run) | project | assignee | severity | status
 * Sheets:  Bugs + AI Fix Prompts (every exported bug, searchable by Bug ID) · Summary + Findings (single testing run)
 */
const ExcelJS = require('exceljs');
const mongoose = require('mongoose');
const Issue = require('../../models/Issue');
const Attachment = require('../../models/Attachment');
const { TestingJob, TestingCheck, TestingArtifact } = require('../../models/TestingLab');

const SEV_FILL = { critical: 'FFDC2626', high: 'FFF97316', medium: 'FFFACC15', low: 'FF60A5FA', informational: 'FF9CA3AF', info: 'FF9CA3AF' };
const HEADER_FILL = 'FF4F46E5';
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v));

// Columns 1–18 are the bug-report layout; the remaining columns keep the earlier export's extra fields.
const BUG_COLUMNS = [
  { header: 'Bug ID', key: 'identifier', width: 12 },
  { header: 'Bug Title', key: 'title', width: 44 },
  { header: 'Description', key: 'description', width: 60 },
  { header: 'Severity', key: 'severity', width: 12 },
  { header: 'Priority', key: 'priority', width: 11 },
  { header: 'Category', key: 'category', width: 15 },
  { header: 'Affected Page/Module', key: 'module', width: 24 },
  { header: 'Steps to Reproduce', key: 'steps', width: 48 },
  { header: 'Expected Result', key: 'expected', width: 36 },
  { header: 'Actual Result', key: 'actual', width: 36 },
  { header: 'Root Cause Analysis', key: 'rootCause', width: 60 },
  { header: 'Suggested Solution', key: 'solution', width: 60 },
  { header: 'AI Developer Fix Prompt', key: 'fixPrompt', width: 100 },
  { header: 'Assigned Developer', key: 'assignee', width: 24 },
  { header: 'Bug Status', key: 'status', width: 14 },
  { header: 'Test Run ID', key: 'testRun', width: 26 },
  { header: 'Evidence References', key: 'evidence', width: 50 },
  { header: 'Created Date', key: 'createdAt', width: 18 },
  { header: 'Project', key: 'project', width: 20 },
  { header: 'URL', key: 'url', width: 40 },
  { header: 'Test Case ID', key: 'testCase', width: 26 },
  { header: 'Testing Job ID', key: 'job', width: 26 },
  { header: 'Source', key: 'source', width: 14 },
  { header: 'AI Fix Prompt Status', key: 'promptStatus', width: 22 },
];

// Excel's hard limit is 32,767 characters per cell; keep a margin.
const CELL_MAX = 32000;
// Characters that are illegal in XML 1.0 (e.g. ANSI escape codes in stack traces) corrupt the .xlsx file.
// eslint-disable-next-line no-control-regex
const xmlSafe = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
const cellText = (s) => xmlSafe(s).slice(0, CELL_MAX);
const stripMd = (s) => cellText(String(s || '').replace(/<!--[\s\S]*?-->/g, '').replace(/```/g, '').replace(/\*\*/g, '').replace(/\n{3,}/g, '\n\n').trim());

/** Estimated wrapped line count of a cell (for row heights; ExcelJS has no auto-fit). */
const wrappedLines = (text, width) => String(text || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / Math.max(8, width * 1.15))), 0);
const fitRowHeight = (row, columns, maxPt) => {
  let lines = 1;
  for (const c of columns) {
    const v = row.getCell(c.key).value;
    if (typeof v === 'string') lines = Math.max(lines, wrappedLines(v, c.width));
  }
  row.height = Math.min(maxPt, Math.max(18, lines * 15));
};

/** Split a long prompt at line boundaries into parts that each fit in one Excel cell. */
const splitForCells = (text) => {
  const s = xmlSafe(text);
  if (s.length <= CELL_MAX) return [s];
  const parts = [];
  let cur = '';
  for (const line of s.split('\n')) {
    if ((cur + line).length + 1 > CELL_MAX) {
      if (cur) parts.push(cur);
      cur = '';
      let rest = line;
      while (rest.length > CELL_MAX) { parts.push(rest.slice(0, CELL_MAX)); rest = rest.slice(CELL_MAX); }
      cur = rest;
    } else cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) parts.push(cur);
  return parts;
};

const rcaText = (fp, check) => {
  if (fp?.rootCauseAnalysis?.summary || fp?.rootCauseAnalysis?.possibleCauses?.length) {
    const r = fp.rootCauseAnalysis;
    return cellText([
      '[AI-assisted, unverified]', r.summary || '',
      r.confirmedFacts?.length ? `\nConfirmed facts:\n${r.confirmedFacts.map((f) => `- ${f}`).join('\n')}` : '',
      r.possibleCauses?.length ? `\nPossible causes:\n${r.possibleCauses.map((p) => `- [${p.confidence}] ${p.cause}`).join('\n')}` : '',
    ].filter(Boolean).join('\n'));
  }
  if (check?.aiAnalysis?.rootCause) return cellText(`[AI-assisted, unverified]\n${check.aiAnalysis.rootCause}`);
  return '';
};
const solutionText = (fp, check) => {
  if (fp?.suggestedSolution) return cellText(`[AI-assisted, unverified]\n${fp.suggestedSolution}`);
  if (check?.aiAnalysis?.suggestedFix) return cellText(`[AI-assisted, unverified]\n${check.aiAnalysis.suggestedFix}`);
  return '';
};
const PROMPT_STATUS_LABEL = { queued: 'Queued', generating: 'Generating', completed: 'Generated', failed: 'Generation failed', not_configured: 'AI not configured' };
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
  const { promptsForIssues } = require('./bugFixPromptService');
  const [checks, atts, jobs, prompts] = await Promise.all([
    TestingCheck.find({ organization: orgId, linkedIssue: { $in: ids } }).select('_id linkedIssue testCase job module url category screenshotArtifact aiAnalysis').lean(),
    Attachment.find({ organization: orgId, issue: { $in: ids }, deletedAt: null }).select('issue originalName url').lean(),
    TestingJob.find({ organization: orgId, detectedBugs: { $in: ids } }).select('_id detectedBugs linkedTestRun').lean(),
    promptsForIssues(orgId, ids),
  ]);
  const checkByIssue = Object.fromEntries(checks.map((c) => [String(c.linkedIssue), c]));
  const jobByIssue = {};
  for (const j of jobs) for (const b of j.detectedBugs) jobByIssue[String(b)] = j;
  const attByIssue = {};
  for (const a of atts) (attByIssue[String(a.issue)] ||= []).push(a.url || a.originalName);
  // Lab evidence files (screenshots, traces) linked to the source check
  const arts = checks.length ? await TestingArtifact.find({
    organization: orgId, artifactType: { $in: ['screenshot', 'trace', 'visual_diff', 'log'] },
    $or: [{ checkRef: { $in: checks.map((c) => c._id) } }, { _id: { $in: checks.map((c) => c.screenshotArtifact).filter(Boolean) } }],
  }).select('_id artifactType checkRef viewport').lean() : [];
  const checkById = Object.fromEntries(checks.map((c) => [String(c._id), c]));
  const artByIssue = {};
  for (const a of arts) {
    const c = a.checkRef ? checkById[String(a.checkRef)] : checks.find((x) => String(x.screenshotArtifact) === String(a._id));
    if (c) (artByIssue[String(c.linkedIssue)] ||= new Map()).set(String(a._id), `${a.artifactType}${a.viewport ? ` (${a.viewport})` : ''}: /api/v1/lab/artifacts/${a._id}`);
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = 'MAAC AI Testing Lab';
  wb.created = new Date();
  const ws = wb.addWorksheet('Bugs');
  ws.columns = BUG_COLUMNS;
  const promptRows = []; // for the "AI Fix Prompts" sheet
  for (const i of issues) {
    const c = checkByIssue[String(i._id)];
    const j = jobByIssue[String(i._id)];
    const fp = prompts[String(i._id)];
    const fullPrompt = fp ? (fp.editedPrompt || fp.prompt || '') : '';
    const promptParts = fullPrompt ? splitForCells(fullPrompt) : [];
    promptRows.push({ issue: i, fp, parts: promptParts, bugRow: ws.rowCount + 1 });
    const evidence = [
      ...(artByIssue[String(i._id)] ? [...artByIssue[String(i._id)].values()] : []),
      ...(attByIssue[String(i._id)] || []).filter((u) => !String(u).includes('/api/v1/lab/artifacts/') || !artByIssue[String(i._id)]?.has(String(u).split('/').pop())),
      c ? `Testing Lab check: ${c._id}` : '',
    ].filter(Boolean);
    const row = ws.addRow({
      identifier: i.identifier, title: cellText(i.title), description: stripMd(i.description), project: i.project ? cellText(`${i.project.name} (${i.project.key})`) : '',
      module: cellText(c?.module || ''), url: cellText(urlOf(i, c)), severity: i.severity, priority: i.priority, category: categoryOf(i, c),
      steps: cellText(i.stepsToReproduce || ''), expected: cellText(i.expectedResult || ''), actual: cellText(i.actualResult || ''),
      rootCause: rcaText(fp, c), solution: solutionText(fp, c),
      fixPrompt: promptParts.length === 1 ? promptParts[0]
        : promptParts.length > 1 ? `${promptParts[0].slice(0, CELL_MAX - 200)}\n\n[Prompt continues: the complete ${fullPrompt.length.toLocaleString('en-US')}-character prompt is on the "AI Fix Prompts" sheet in ${promptParts.length} parts.]`
          : '',
      assignee: i.assignee ? cellText(`${i.assignee.firstName} ${i.assignee.lastName} <${i.assignee.email}>`) : 'Unassigned', status: i.status,
      testCase: c?.testCase ? String(c.testCase) : '', testRun: j?.linkedTestRun ? String(j.linkedTestRun) : '', job: j ? String(j._id) : '',
      source: j ? 'Testing Lab' : 'Manual', createdAt: i.createdAt, evidence: cellText(evidence.join('\n')),
      promptStatus: fp ? `${PROMPT_STATUS_LABEL[fp.status] || fp.status}${fp.version ? ` (v${fp.version}${fp.editedPrompt ? ', edited' : ''})` : ''}` : 'Not generated',
    });
    row.alignment = { vertical: 'top', wrapText: true };
    // Keep the Bugs table scannable: long cells stay complete but rows are capped (full prompt text is also on its own sheet).
    fitRowHeight(row, BUG_COLUMNS, 150);
  }
  ws.getColumn('createdAt').numFmt = 'yyyy-mm-dd hh:mm';
  styleHeader(ws);
  colorSeverity(ws, 'severity');

  // AI Fix Prompts: every exported bug, one row per bug (or per part when a prompt exceeds one cell), so a developer
  // can search a Bug ID and copy its complete prompt. Linked to the Bugs sheet and to the bug in the app.
  if (promptRows.length) {
    const ps = wb.addWorksheet('AI Fix Prompts');
    const PCOLS = [
      { header: 'Bug ID', key: 'identifier', width: 13 }, { header: 'Bug Title', key: 'title', width: 36 },
      { header: 'Prompt Status', key: 'status', width: 16 }, { header: 'Version', key: 'version', width: 9 },
      { header: 'Edited by Developer', key: 'edited', width: 11 }, { header: 'AI Model', key: 'model', width: 22 },
      { header: 'Generated', key: 'generatedAt', width: 18 }, { header: 'Part', key: 'part', width: 8 },
      { header: 'AI Developer Fix Prompt (complete)', key: 'prompt', width: 120 },
      { header: 'Open Bug', key: 'link', width: 12 },
    ];
    ps.columns = PCOLS;
    const appUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
    for (const { issue, fp, parts, bugRow } of promptRows) {
      const rows = parts.length ? parts : [
        fp?.status === 'failed' || fp?.status === 'not_configured'
          ? `Prompt generation failed${fp.errorCode ? ` (${fp.errorCode})` : ''}: ${cellText(fp.errorMessage || '')}\nOpen the bug → AI Fix Assistant → Regenerate Prompt.`
          : ['queued', 'generating'].includes(fp?.status)
            ? 'The prompt was still being generated when this report was exported. Open the bug → AI Fix Assistant to copy it.'
            : 'No prompt generated yet. Open the bug → AI Fix Assistant → Generate Fix Prompt.',
      ];
      rows.forEach((text, idx) => {
        const r = ps.addRow({
          identifier: issue.identifier, title: cellText(issue.title), status: fp ? (PROMPT_STATUS_LABEL[fp.status] || fp.status) : 'Not generated', version: fp?.version || '',
          edited: fp?.editedPrompt ? 'Yes' : 'No', model: fp?.model || '', generatedAt: fp?.generatedAt || '', part: parts.length ? `${idx + 1}/${parts.length}` : '',
          prompt: text,
        });
        r.getCell('identifier').value = { text: issue.identifier, hyperlink: `#'Bugs'!A${bugRow}` };
        r.getCell('identifier').font = { color: { argb: 'FF4F46E5' }, underline: true };
        r.getCell('link').value = { text: 'Open bug', hyperlink: `${appUrl}/issues/${issue._id}` };
        r.getCell('link').font = { color: { argb: 'FF4F46E5' }, underline: true };
        if (!parts.length) r.getCell('prompt').font = { italic: true, color: { argb: 'FF6B7280' } };
        r.alignment = { vertical: 'top', wrapText: true };
        fitRowHeight(r, PCOLS, 409);
      });
      // Link the Bugs row's prompt cell to its first prompt row
      const target = ps.rowCount - rows.length + 1;
      const cell = ws.getRow(bugRow).getCell('fixPrompt');
      if (parts.length > 1) cell.value = { text: String(cell.value), hyperlink: `#'AI Fix Prompts'!I${target}` };
    }
    ps.getColumn('generatedAt').numFmt = 'yyyy-mm-dd hh:mm';
    styleHeader(ps);
    ps.getRow(1).getCell('prompt').note = 'How to copy a prompt cleanly: select the cell, press F2 (or click in the formula bar), press Ctrl+A then Ctrl+C. '
      + 'Copying the cell itself makes Excel wrap multi-line text in quotes. Search a Bug ID with Ctrl+F or the Bug ID filter. '
      + 'Prompts longer than one Excel cell (32,000 characters) are split into parts 1/N, 2/N… in order.';
  }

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
      rows.forEach(([k, v]) => s.addRow({ k, v: v == null ? '' : typeof v === 'string' ? cellText(v) : v }));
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
      fc.forEach((c) => f.addRow({ id: String(c._id), status: c.status, severity: c.severity, category: c.category || '', type: c.checkType, name: cellText(c.name), module: cellText(c.module || ''), url: cellText(c.url || ''),
        vp: c.viewport || '', expected: cellText(c.expectedResult || ''), actual: cellText(c.actualResult || c.errorMessage || ''), origin: c.origin === 'ai_generated' ? 'AI scenario' : 'Rule',
        ai: c.aiAnalysis?.explanation ? cellText(`${c.aiAnalysis.explanation}\nFix: ${c.aiAnalysis.suggestedFix}`) : '', bug: c.linkedIssue ? String(c.linkedIssue) : '' }));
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
