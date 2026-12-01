const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const Issue = require('../models/Issue');
const Sprint = require('../models/Sprint');
const { TestRun, TestResult } = require('../models/Testing');
const Release = require('../models/Release');
const { successResponse } = require('../utils/response');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

// GET /api/v1/reports/dashboard
router.get('/dashboard', async (req, res) => {
  const { project, days = 30 } = req.query;
  const orgId = req.orgId;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const issueQuery = { organization: orgId, deletedAt: null };
  if (project) issueQuery.project = project;

  const [
    totalIssues, openIssues, resolvedIssues, criticalIssues,
    byStatus, bySeverity, byPriority, recentIssues,
    trendData, avgResolutionTime
  ] = await Promise.all([
    Issue.countDocuments(issueQuery),
    Issue.countDocuments({ ...issueQuery, status: { $in: ['new', 'triaged', 'assigned', 'in_progress', 'in_review', 'ready_for_qa'] } }),
    Issue.countDocuments({ ...issueQuery, status: { $in: ['resolved', 'closed', 'verified'] } }),
    Issue.countDocuments({ ...issueQuery, severity: 'critical', status: { $nin: ['resolved', 'closed'] } }),

    Issue.aggregate([
      { $match: issueQuery },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),

    Issue.aggregate([
      { $match: issueQuery },
      { $group: { _id: '$severity', count: { $sum: 1 } } },
    ]),

    Issue.aggregate([
      { $match: issueQuery },
      { $group: { _id: '$priority', count: { $sum: 1 } } },
    ]),

    Issue.find({ ...issueQuery, createdAt: { $gte: since } })
      .populate('reporter', 'firstName lastName avatar')
      .populate('assignee', 'firstName lastName avatar')
      .populate('project', 'name key')
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),

    // Daily trend for last 30 days
    Issue.aggregate([
      { $match: { ...issueQuery, createdAt: { $gte: since } } },
      { $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
        created: { $sum: 1 },
        resolved: { $sum: { $cond: [{ $in: ['$status', ['resolved', 'closed']] }, 1, 0] } },
      }},
      { $sort: { _id: 1 } },
    ]),

    // Average resolution time in hours
    Issue.aggregate([
      { $match: { ...issueQuery, resolvedAt: { $ne: null } } },
      { $project: { resolutionTime: { $divide: [{ $subtract: ['$resolvedAt', '$createdAt'] }, 3600000] } } },
      { $group: { _id: null, avg: { $avg: '$resolutionTime' } } },
    ]),
  ]);

  return successResponse(res, {
    metrics: {
      totalIssues,
      openIssues,
      resolvedIssues,
      criticalIssues,
      avgResolutionTimeHours: avgResolutionTime[0]?.avg?.toFixed(1) || null,
    },
    byStatus,
    bySeverity,
    byPriority,
    recentIssues,
    trend: trendData,
  });
});

// GET /api/v1/reports/issues
router.get('/issues', async (req, res) => {
  const { project, groupBy = 'status', days = 30 } = req.query;
  const orgId = req.orgId;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const matchQuery = { organization: orgId, deletedAt: null, createdAt: { $gte: since } };
  if (project) matchQuery.project = new (require('mongoose').Types.ObjectId)(project);

  const grouped = await Issue.aggregate([
    { $match: matchQuery },
    { $group: { _id: `$${groupBy}`, count: { $sum: 1 }, issues: { $push: { _id: '$_id', title: '$title', identifier: '$identifier' } } } },
    { $sort: { count: -1 } },
  ]);

  return successResponse(res, { data: grouped, groupBy, days });
});

// GET /api/v1/reports/quality
router.get('/quality', async (req, res) => {
  const { project } = req.query;
  const orgId = req.orgId;

  const runQuery = { organization: orgId };
  if (project) runQuery.project = project;

  const [runs, resultsByStatus] = await Promise.all([
    TestRun.find({ ...runQuery, status: 'completed' }).sort({ completedAt: -1 }).limit(10).lean(),
    TestResult.aggregate([
      { $match: runQuery },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
  ]);

  const totalTests = resultsByStatus.reduce((sum, r) => sum + r.count, 0);
  const passed = resultsByStatus.find((r) => r._id === 'passed')?.count || 0;
  const passRate = totalTests > 0 ? ((passed / totalTests) * 100).toFixed(1) : null;

  return successResponse(res, {
    recentRuns: runs,
    testResults: resultsByStatus,
    totalTests,
    passRate,
  });
});

// GET /api/v1/reports/releases
router.get('/releases', async (req, res) => {
  const { project } = req.query;
  const orgId = req.orgId;
  const query = { organization: orgId };
  if (project) query.project = project;

  const releases = await Release.find(query)
    .populate('createdBy', 'firstName lastName')
    .sort({ createdAt: -1 })
    .limit(10);

  return successResponse(res, { releases });
});

// GET /api/v1/reports/issues/export (M16: CSV Export)
router.get('/issues/export', async (req, res) => {
  const { project, status, severity, priority } = req.query;
  const orgId = req.orgId;

  const query = { organization: orgId, deletedAt: null };
  if (project) query.project = project;
  if (status) query.status = { $in: status.split(',') };
  if (severity) query.severity = { $in: severity.split(',') };
  if (priority) query.priority = { $in: priority.split(',') };

  const issues = await Issue.find(query)
    .populate('project', 'key name')
    .populate('assignee', 'firstName lastName email')
    .populate('reporter', 'firstName lastName email')
    .sort({ createdAt: -1 })
    .lean();

  const escapeCsv = (val) => {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  const headers = ['Identifier', 'Title', 'Type', 'Status', 'Severity', 'Priority', 'Project', 'Assignee', 'Reporter', 'Created At', 'Resolved At'];
  const rows = issues.map((iss) => [
    escapeCsv(iss.identifier),
    escapeCsv(iss.title),
    escapeCsv(iss.type),
    escapeCsv(iss.status),
    escapeCsv(iss.severity),
    escapeCsv(iss.priority),
    escapeCsv(iss.project?.name || iss.project?.key || ''),
    escapeCsv(iss.assignee ? `${iss.assignee.firstName} ${iss.assignee.lastName}` : 'Unassigned'),
    escapeCsv(iss.reporter ? `${iss.reporter.firstName} ${iss.reporter.lastName}` : ''),
    escapeCsv(iss.createdAt ? new Date(iss.createdAt).toISOString() : ''),
    escapeCsv(iss.resolvedAt ? new Date(iss.resolvedAt).toISOString() : ''),
  ]);

  const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="issues-export-${Date.now()}.csv"`);
  return res.status(200).send(csvContent);
});

module.exports = router;

