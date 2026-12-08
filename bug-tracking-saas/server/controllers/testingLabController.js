/**
 * Testing Lab Controller — job lifecycle, results, coverage, test cases, artifacts.
 *
 * The API process never executes tests: it validates, authorizes and QUEUES jobs.
 * workers/labWorker.js claims and runs them (see services/lab/jobQueue.js).
 *
 * Every query is scoped by req.orgId; permissions are enforced in routes/testingLab.js.
 */
const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const crypto = require('crypto');
const { z } = require('zod');

const { TestingJob, TestingCheck, TestingArtifact, TestingPage, VisualBaseline } = require('../models/TestingLab');
const { TestCase } = require('../models/Testing');
const TestPlan = require('../models/TestPlan');
const Project = require('../models/Project');
const Issue = require('../models/Issue');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse, paginationMeta } = require('../utils/response');

const { validateUrl } = require('../services/ssrfGuard');
const { validateZipFile } = require('../services/zipAnalysisService');
const { isDockerAvailable, resetDockerCache } = require('../services/dockerSandboxService');
const { detectBugsFromChecks, findDuplicateCandidates, createBugIssues } = require('../services/bugDetectionService');
const { validateAssignee } = require('../services/lab/bugAssignmentService');
const { requestCancel, ACTIVE } = require('../services/lab/jobQueue');
const { encrypt } = require('../services/lab/credentialVault');
const { saveArtifact, artifactPath } = require('../services/lab/artifactStore');
const { normaliseUrl, UNSAFE_ROUTE } = require('../services/lab/crawlerService');
const ai = require('../services/lab/ai/aiService');
const { isPlaywrightAvailable } = require('../services/lab/websiteEngine');
const { emitToOrg } = require('../sockets/socketService');
const { can } = require('../middleware/labPermissions');

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const kick = (req) => { try { req.app.locals.kickLabWorker?.(); } catch { /* ignore */ } };
const audit = (req, type, aggregateId, metadata = {}) => AuditEvent.create({
  eventId: uuidv4(), organization: req.orgId, actor: req.userId, actorRole: req.orgRole, type, aggregateType: 'TestingJob',
  aggregateId: String(aggregateId), action: type.split('.').pop(), metadata, ipAddress: req.ip, requestId: req.id,
}).catch(() => { });

const loadProject = async (req, projectId) => {
  if (!isId(projectId)) throw new AppError('Project is required', 400, 'VALIDATION_ERROR');
  const project = await Project.findOne({ _id: projectId, organization: req.orgId, status: 'active' });
  if (!project) throw new AppError('Project not found', 404, 'NOT_FOUND');
  return project;
};

const loadJob = async (req, select) => {
  if (!isId(req.params.jobId)) throw new AppError('Testing job not found', 404, 'NOT_FOUND');
  const q = TestingJob.findOne({ _id: req.params.jobId, organization: req.orgId });
  if (select) q.select(select);
  const job = await q;
  if (!job) throw new AppError('Testing job not found', 404, 'NOT_FOUND');
  return job;
};

// ─── ZIP upload multer config ────────────────────────────────────────────────
const ZIP_UPLOAD_DIR = path.join(process.cwd(), 'uploads', 'testing-zips');
fs.mkdirSync(ZIP_UPLOAD_DIR, { recursive: true });
const zipUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(ZIP_UPLOAD_DIR, String(req.orgId || 'general').replace(/[^a-f0-9]/gi, ''));
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.zip`),
  }),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (path.extname(file.originalname).toLowerCase() === '.zip'
    ? cb(null, true) : cb(new AppError('Only .zip files are accepted', 400, 'INVALID_FILE_TYPE'))),
});

// ─── Validation schemas ──────────────────────────────────────────────────────
const SCOPES = ['page', 'elements', 'forms', 'responsive', 'accessibility', 'security_headers', 'ai_scenarios'];
const LEGACY_TYPES = ['health_check', 'ui_testing', 'functional_testing', 'link_testing', 'form_testing', 'api_testing', 'regression_testing'];
const urlJobSchema = z.object({
  project: z.string(),
  testingProjectName: z.string().trim().max(300).optional(),
  websiteName: z.string().trim().max(300).optional(),
  targetUrl: z.string().trim().max(2000),
  targetEnvironment: z.enum(['production', 'staging', 'development', 'testing', 'qa']).catch('production'),
  browser: z.enum(['chromium', 'firefox', 'webkit', 'chrome']).catch('chromium'),
  testPlan: z.string().optional().nullable(),
  authRequired: z.boolean().optional().default(false),
  loginUrl: z.string().trim().max(2000).optional().nullable(),
  testCredentials: z.object({ username: z.string().max(300).optional().default(''), password: z.string().max(500).optional().default('') }).optional(),
  scope: z.array(z.enum(SCOPES)).max(SCOPES.length).optional(),
  testingTypes: z.array(z.enum(LEGACY_TYPES)).optional(),
  maxPages: z.coerce.number().int().min(1).max(100).optional().default(10),
  maxDepth: z.coerce.number().int().min(0).max(5).optional().default(2),
  viewports: z.array(z.enum(['desktop', 'tablet', 'mobile'])).min(1).max(3).optional().default(['desktop', 'tablet', 'mobile']),
  viewport: z.enum(['desktop', 'tablet', 'mobile']).optional(),
  allowFormSubmission: z.boolean().optional().default(false),
  aiPageLimit: z.coerce.number().int().min(0).max(20).optional().default(5),
  maxElementTestsPerPage: z.coerce.number().int().min(0).max(200).optional().default(40),
  executionTimeout: z.coerce.number().int().min(60).max(3600).optional(),
  routes: z.array(z.string().trim().max(500)).max(50).optional().default([]),
  visualRegression: z.boolean().optional().default(false),
  tools: z.array(z.enum(['k6', 'zap_baseline', 'newman'])).max(3).optional().default([]),
  performance: z.object({ vus: z.coerce.number().int().min(1).max(50), durationSec: z.coerce.number().int().min(5).max(120) }).partial().optional(),
  postmanCollectionId: z.string().optional().nullable(),
  postmanEnvironmentId: z.string().optional().nullable(),
  authorizationConfirmed: z.boolean().optional(),
  loadTestAuthorized: z.boolean().optional(),
});

// ─── POST /lab/jobs/url ──────────────────────────────────────────────────────
exports.startUrlTest = async (req, res) => {
  const parsed = urlJobSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError('Invalid testing configuration', 400, 'VALIDATION_ERROR', parsed.error.issues.slice(0, 10).map((i) => ({ field: i.path.join('.'), message: i.message })));
  const b = parsed.data;

  // SSRF guard first (also rejects non-http(s), credentials in URL, private/metadata hosts)
  const target = await validateUrl(b.targetUrl);
  const project = await loadProject(req, b.project);
  if (b.authorizationConfirmed !== true) {
    throw new AppError('You must confirm that you own or are authorized to test this website', 400, 'AUTHORIZATION_REQUIRED');
  }
  if (b.allowFormSubmission && b.targetEnvironment === 'production') {
    throw new AppError('Form submission can only be enabled for non-production environments', 400, 'UNSAFE_CONFIGURATION');
  }
  if (b.tools.some((t) => ['k6', 'zap_baseline'].includes(t)) && b.loadTestAuthorized !== true) {
    throw new AppError('Load testing and security scanning require explicit authorization for this target', 400, 'AUTHORIZATION_REQUIRED');
  }
  if (b.testPlan) {
    if (!isId(b.testPlan) || !(await TestPlan.exists({ _id: b.testPlan, organization: req.orgId, project: project._id, deletedAt: null }))) {
      throw new AppError('Test plan not found in this project', 400, 'VALIDATION_ERROR');
    }
  }
  let loginUrl;
  if (b.authRequired) {
    if (!b.loginUrl || !b.testCredentials?.username || !b.testCredentials?.password) {
      throw new AppError('Login URL, test username and test password are required when authentication is enabled', 400, 'VALIDATION_ERROR');
    }
    const lu = await validateUrl(new URL(b.loginUrl, target).href);
    if (lu.origin !== target.origin) throw new AppError('Login URL must be on the same site as the website URL', 400, 'VALIDATION_ERROR');
    loginUrl = lu.href;
  }
  const routes = b.routes.filter((r) => r.startsWith('/') && !UNSAFE_ROUTE.test(r));
  let collectionId;
  let environmentId;
  if (b.tools.includes('newman')) {
    if (!isId(b.postmanCollectionId) || !(await TestingArtifact.exists({ _id: b.postmanCollectionId, organization: req.orgId, artifactType: 'api_collection' }))) {
      throw new AppError('Upload a Postman collection to use Newman', 400, 'VALIDATION_ERROR');
    }
    collectionId = b.postmanCollectionId;
    if (b.postmanEnvironmentId) {
      if (!isId(b.postmanEnvironmentId) || !(await TestingArtifact.exists({ _id: b.postmanEnvironmentId, organization: req.orgId, artifactType: 'api_environment' }))) {
        throw new AppError('Postman environment file not found', 400, 'VALIDATION_ERROR');
      }
      environmentId = b.postmanEnvironmentId;
    }
  }

  const scope = b.scope && b.scope.length ? b.scope : null;
  const job = await TestingJob.create({
    organization: req.orgId, project: project._id, createdBy: req.userId, jobType: 'website_url',
    targetUrl: normaliseUrl(target.href), websiteName: b.websiteName || b.testingProjectName || target.hostname,
    testingProjectName: b.testingProjectName || b.websiteName || target.hostname, targetEnvironment: b.targetEnvironment,
    browser: b.browser, testingTypes: scope ? [] : (b.testingTypes || []), testPlan: b.testPlan || undefined,
    testCredentials: b.authRequired ? { username: b.testCredentials.username, password: encrypt(b.testCredentials.password) } : undefined,
    config: {
      maxPages: b.maxPages, maxDepth: b.maxDepth, viewports: b.viewport ? [...new Set([b.viewport, ...b.viewports])] : b.viewports,
      scope: scope || (b.testingTypes && b.testingTypes.length ? undefined : SCOPES), authRequired: b.authRequired, loginUrl,
      allowFormSubmission: b.allowFormSubmission, aiPageLimit: b.aiPageLimit, maxElementTestsPerPage: b.maxElementTestsPerPage,
      mode: 'crawl', routes, visualRegression: b.visualRegression, tools: b.tools, performance: b.performance,
      postmanCollectionPath: collectionId, postmanEnvironmentPath: environmentId,
    },
    authorization: { confirmed: true, confirmedBy: req.userId, confirmedAt: new Date() },
    executionTimeout: b.executionTimeout || Math.min(3600, 120 + b.maxPages * 75),
    aiStatus: ai.isConfigured() ? 'pending' : 'not_configured',
    status: 'queued', queuedAt: new Date(),
  });
  await audit(req, 'testing_lab.job.created', job._id, { jobType: 'website_url', targetUrl: job.targetUrl, projectId: String(project._id), scope: job.config.scope, tools: b.tools, authorizationConfirmed: true });
  kick(req);
  const out = job.toObject();
  delete out.testCredentials;
  return successResponse(res, { job: out }, 202);
};

// ZIP stage selection arrives as multipart text: a JSON array or a comma-separated list. Empty = all stages.
const ZIP_STAGE_NAMES = ['install', 'audit', 'lint', 'typecheck', 'build', 'test', 'semgrep', 'browser', 'server'];
const parseZipStages = (raw) => {
  if (raw == null || raw === '') return [];
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { list = raw.split(','); }
  }
  if (!Array.isArray(list)) list = [list];
  const clean = [...new Set(list.map((s) => String(s).trim().toLowerCase()).filter(Boolean))];
  const bad = clean.filter((s) => !ZIP_STAGE_NAMES.includes(s));
  if (bad.length) throw new AppError(`Unknown ZIP testing stage(s): ${bad.join(', ')}`, 400, 'VALIDATION_ERROR');
  return clean.length === ZIP_STAGE_NAMES.length ? [] : clean;
};
exports._parseZipStages = parseZipStages;

// ─── POST /lab/jobs/zip ──────────────────────────────────────────────────────
exports.uploadZipTest = [
  (req, res, next) => zipUpload.single('zipFile')(req, res, (err) => {
    if (err instanceof multer.MulterError) return next(new AppError(err.code === 'LIMIT_FILE_SIZE' ? 'ZIP exceeds the 50 MB limit' : err.message, 400, 'INVALID_UPLOAD'));
    return next(err);
  }),
  async (req, res) => {
    const removeUpload = () => { if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => { }); };
    try {
      if (!req.file) throw new AppError('ZIP file is required', 400, 'MISSING_FILE');
      const project = await loadProject(req, req.body.project);
      validateZipFile(req.file);
      const fd = await fs.promises.open(req.file.path, 'r');
      const magic = Buffer.alloc(4);
      await fd.read(magic, 0, 4, 0);
      await fd.close();
      if (magic.readUInt32LE(0) !== 0x04034b50 && magic.readUInt32LE(0) !== 0x06054b50) throw new AppError('File is not a valid ZIP archive', 400, 'INVALID_ZIP');

      const displayName = String(req.body.testingProjectName || req.body.projectDisplayName || req.file.originalname.replace(/\.zip$/i, '')).slice(0, 300);
      const stages = parseZipStages(req.body.stages);
      const timeout = Math.min(Math.max(parseInt(req.body.executionTimeout, 10) || 1200, 120), 3600);
      const job = await TestingJob.create({
        organization: req.orgId, project: project._id, createdBy: req.userId, jobType: 'zip_upload',
        zipFileName: String(req.file.originalname).slice(0, 500), zipFilePath: req.file.path, projectDisplayName: displayName, testingProjectName: displayName,
        projectTechnology: ['react', 'vite', 'nodejs', 'express', 'javascript', 'typescript', 'other'].includes(req.body.projectTechnology) ? req.body.projectTechnology : 'other',
        targetEnvironment: String(req.body.targetEnvironment || 'development').slice(0, 200),
        testPlan: isId(req.body.testPlan) ? req.body.testPlan : undefined,
        config: { stages },
        executionTimeout: timeout, aiStatus: ai.isConfigured() ? 'pending' : 'not_configured', status: 'queued', queuedAt: new Date(),
      });
      await audit(req, 'testing_lab.job.created', job._id, { jobType: 'zip_upload', fileName: job.zipFileName, size: req.file.size, projectId: String(project._id), stages: stages.length ? stages : 'all' });
      kick(req);
      return successResponse(res, { job }, 202);
    } catch (e) {
      removeUpload();
      throw e;
    }
  },
];

// ─── GET /lab/jobs ───────────────────────────────────────────────────────────
exports.listJobs = async (req, res) => {
  const { project, status, jobType, q } = req.query;
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
  const filter = { organization: req.orgId };
  if (project && isId(project)) filter.project = project;
  if (status) filter.status = { $in: String(status).split(',') };
  if (jobType) filter.jobType = jobType;
  if (q) filter.$or = [{ testingProjectName: { $regex: String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 100), $options: 'i' } }, { targetUrl: { $regex: String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 100), $options: 'i' } }];
  const [jobs, total] = await Promise.all([
    TestingJob.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      .select('-executionLog -errorLog').populate('project', 'name key').populate('createdBy', 'firstName lastName email').lean(),
    TestingJob.countDocuments(filter),
  ]);
  return successResponse(res, { jobs }, 200, paginationMeta(total, page, limit));
};

// ─── GET /lab/jobs/:jobId ────────────────────────────────────────────────────
exports.getJob = async (req, res) => {
  if (!isId(req.params.jobId)) throw new AppError('Testing job not found', 404, 'NOT_FOUND');
  const job = await TestingJob.findOne({ _id: req.params.jobId, organization: req.orgId })
    .select('-executionLog')
    .populate('project', 'name key').populate('createdBy', 'firstName lastName email')
    .populate({ path: 'detectedBugs', select: 'identifier title status severity priority assignee', populate: { path: 'assignee', select: 'firstName lastName email' } })
    .lean();
  if (!job) throw new AppError('Testing job not found', 404, 'NOT_FOUND');
  if (!can(req.orgRole, 'lab:run')) delete job.errorLog; // internal logs only for testers
  const checks = await TestingCheck.find({ job: job._id, organization: req.orgId }).select('-rawData').sort({ createdAt: 1 }).limit(2000).lean();
  return successResponse(res, { job, checks, canCancel: ['queued', ...ACTIVE].includes(job.status) });
};

// ─── GET /lab/jobs/:jobId/checks (paginated + filters) ───────────────────────
exports.getChecks = async (req, res) => {
  const job = await loadJob(req, '_id');
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  const f = { job: job._id, organization: req.orgId };
  if (req.query.status) f.status = { $in: String(req.query.status).split(',') };
  if (req.query.category) f.category = { $in: String(req.query.category).split(',') };
  if (req.query.severity) f.severity = { $in: String(req.query.severity).split(',') };
  if (req.query.page_id && isId(req.query.page_id)) f.page = req.query.page_id;
  if (req.query.origin) f.origin = req.query.origin;
  const [checks, total] = await Promise.all([
    TestingCheck.find(f).sort({ createdAt: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    TestingCheck.countDocuments(f),
  ]);
  return successResponse(res, { checks }, 200, paginationMeta(total, page, limit));
};

// ─── GET /lab/jobs/:jobId/coverage — Website → Modules → Pages tree ──────────
exports.getCoverage = async (req, res) => {
  const job = await loadJob(req, '_id targetUrl coverage progress status');
  const pages = await TestingPage.find({ job: job._id, organization: req.orgId }).select('-elements').sort({ depth: 1, createdAt: 1 }).lean();
  const modules = {};
  for (const p of pages) {
    const m = (modules[p.module || 'Other'] ||= { name: p.module || 'Other', pages: [], totals: { pages: 0, elements: 0, elementsTested: 0, testCases: 0, executed: 0, passed: 0, failed: 0, blocked: 0, needsReview: 0, notTested: 0 } });
    m.pages.push({ ...p, coveragePercent: p.counts?.elements ? Math.round((p.counts.elementsTested / p.counts.elements) * 100) : null });
    m.totals.pages++;
    for (const k of ['elements', 'elementsTested', 'testCases', 'executed', 'passed', 'failed', 'blocked', 'needsReview', 'notTested']) m.totals[k] += p.counts?.[k] || 0;
  }
  const tree = Object.values(modules).map((m) => ({ ...m, coveragePercent: m.totals.elements ? Math.round((m.totals.elementsTested / m.totals.elements) * 100) : null }));
  return successResponse(res, { website: job.targetUrl, coverage: job.coverage, status: job.status, modules: tree });
};

// ─── GET /lab/jobs/:jobId/pages/:pageId (with element inventory) ─────────────
exports.getPage = async (req, res) => {
  const job = await loadJob(req, '_id');
  if (!isId(req.params.pageId)) throw new AppError('Page not found', 404, 'NOT_FOUND');
  const page = await TestingPage.findOne({ _id: req.params.pageId, job: job._id, organization: req.orgId }).lean();
  if (!page) throw new AppError('Page not found', 404, 'NOT_FOUND');
  const checks = await TestingCheck.find({ page: page._id, organization: req.orgId }).select('-rawData').sort({ createdAt: 1 }).limit(1000).lean();
  // One screenshot per viewport (desktop/tablet/mobile) for visual-baseline approval
  const shots = await TestingArtifact.find({ organization: req.orgId, job: job._id, artifactType: 'screenshot', pageUrl: page.url, viewport: { $exists: true } })
    .select('_id viewport createdAt').sort({ createdAt: 1 }).lean();
  const viewportShots = {};
  for (const s of shots) if (!viewportShots[s.viewport]) viewportShots[s.viewport] = String(s._id);
  if (!viewportShots.desktop && page.screenshotArtifact) viewportShots.desktop = String(page.screenshotArtifact);
  const baselines = await VisualBaseline.find({ organization: req.orgId, project: page.project, urlKey: page.url }).select('viewport artifact approvedAt').lean();
  return successResponse(res, { page, checks, viewportShots, baselines: baselines.map((b) => ({ viewport: b.viewport, artifact: String(b.artifact), approvedAt: b.approvedAt })) });
};

// ─── GET /lab/jobs/:jobId/logs ───────────────────────────────────────────────
exports.getLogs = async (req, res) => {
  const job = await loadJob(req, 'executionLog status progress');
  return successResponse(res, { logs: job.executionLog || [], status: job.status, progress: job.progress });
};

// ─── GET /lab/jobs/:jobId/test-cases ─────────────────────────────────────────
exports.getJobTestCases = async (req, res) => {
  const job = await loadJob(req, '_id');
  const cases = await TestCase.find({ labJob: job._id, organization: req.orgId, deletedAt: null }).sort({ createdAt: 1 }).lean();
  const lastChecks = await TestingCheck.find({ testCase: { $in: cases.map((c) => c._id) }, organization: req.orgId }).sort({ createdAt: -1 }).select('testCase status job createdAt actualResult').lean();
  const latest = {};
  for (const c of lastChecks) if (!latest[String(c.testCase)]) latest[String(c.testCase)] = c;
  return successResponse(res, { testCases: cases.map((c) => ({ ...c, lastExecution: latest[String(c._id)] || null })) });
};

// ─── PATCH /lab/test-cases/:id  (edit / approve / reject) ────────────────────
const stepSchema = ai._internal.stepSchema;
exports.updateTestCase = async (req, res) => {
  if (!isId(req.params.id)) throw new AppError('Test case not found', 404, 'NOT_FOUND');
  const tc = await TestCase.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null });
  if (!tc) throw new AppError('Test case not found', 404, 'NOT_FOUND');
  const { title, description, preconditions, priority, expectedResult, automationSteps, reviewStatus, expectedBehaviorKnown } = req.body;
  if (reviewStatus !== undefined) {
    if (!can(req.orgRole, 'lab:review')) throw new AppError('Only QA leads, project managers and admins can approve or reject test cases', 403, 'FORBIDDEN');
    if (!['approved', 'rejected', 'pending_review'].includes(reviewStatus)) throw new AppError('Invalid review status', 400, 'VALIDATION_ERROR');
    tc.reviewStatus = reviewStatus;
    tc.status = reviewStatus === 'approved' ? 'active' : reviewStatus === 'rejected' ? 'deprecated' : 'draft';
  }
  if (title !== undefined) tc.title = String(title).trim().slice(0, 500);
  if (description !== undefined) tc.description = String(description).slice(0, 5000);
  if (preconditions !== undefined) tc.preconditions = String(preconditions).slice(0, 2000);
  if (priority !== undefined && ['critical', 'high', 'medium', 'low'].includes(priority)) tc.priority = priority;
  if (expectedBehaviorKnown !== undefined) tc.expectedBehaviorKnown = Boolean(expectedBehaviorKnown);
  if (automationSteps !== undefined) {
    if (!Array.isArray(automationSteps) || !automationSteps.length || automationSteps.length > 12) throw new AppError('Provide 1–12 steps', 400, 'VALIDATION_ERROR');
    const parsed = automationSteps.map((s) => stepSchema.safeParse(s));
    const bad = parsed.findIndex((p) => !p.success);
    if (bad !== -1) throw new AppError(`Step ${bad + 1} is invalid`, 400, 'VALIDATION_ERROR');
    const { describeStep } = require('../services/lab/scenarioRunner');
    tc.automationSteps = parsed.map((p) => p.data);
    tc.steps = tc.automationSteps.map((s, i) => ({ order: i + 1, action: describeStep(s), expectedResult: i === tc.automationSteps.length - 1 ? (expectedResult ?? tc.steps?.slice(-1)[0]?.expectedResult) : undefined }));
    tc.currentVersion = (tc.currentVersion || 1) + 1;
  } else if (expectedResult !== undefined && tc.steps?.length) {
    tc.steps[tc.steps.length - 1].expectedResult = String(expectedResult).slice(0, 2000);
    tc.markModified('steps');
  }
  await tc.save();
  await audit(req, 'testing_lab.test_case.updated', tc._id, { reviewStatus: tc.reviewStatus, stepsChanged: automationSteps !== undefined });
  return successResponse(res, { testCase: tc });
};

/** Copy target + encrypted credentials from a source job for follow-up runs. */
const followUpJob = async (req, src, config) => {
  const full = await TestingJob.findById(src._id).select('+testCredentials.password').lean();
  await validateUrl(full.targetUrl);
  const mergedConfig = { ...(full.config || {}), ...config };
  const estimated = require('../services/lab/timeEstimate').estimateTimeoutSec({
    maxPages: mergedConfig.maxPages,
    scope: mergedConfig.scope,
    viewports: mergedConfig.viewports,
    aiPageLimit: mergedConfig.aiPageLimit,
    maxElementTestsPerPage: mergedConfig.maxElementTestsPerPage,
    tools: mergedConfig.tools,
    performance: mergedConfig.performance,
    aiConfigured: ai.isConfigured(),
  });
  return TestingJob.create({
    organization: req.orgId, project: full.project, createdBy: req.userId, jobType: 'website_url', parentJob: full._id,
    targetUrl: full.targetUrl, websiteName: full.websiteName, testingProjectName: full.testingProjectName, targetEnvironment: full.targetEnvironment,
    browser: full.browser, testingTypes: full.testingTypes, testPlan: full.testPlan, testCredentials: full.testCredentials,
    config: mergedConfig, authorization: { confirmed: true, confirmedBy: req.userId, confirmedAt: new Date() },
    executionTimeout: Math.max(full.executionTimeout || 0, estimated), aiStatus: ai.isConfigured() ? 'pending' : 'not_configured', status: 'queued', queuedAt: new Date(),
  });
};

// ─── POST /lab/test-cases/execute ────────────────────────────────────────────
exports.executeTestCases = async (req, res) => {
  const { caseIds, authorizationConfirmed } = req.body;
  if (!Array.isArray(caseIds) || !caseIds.length || caseIds.length > 100 || !caseIds.every(isId)) throw new AppError('Select 1–100 test cases', 400, 'VALIDATION_ERROR');
  if (authorizationConfirmed !== true) throw new AppError('You must confirm that you are authorized to test this website', 400, 'AUTHORIZATION_REQUIRED');
  const cases = await TestCase.find({ _id: { $in: caseIds }, organization: req.orgId, deletedAt: null }).select('labJob project automationSteps reviewStatus').lean();
  if (cases.length !== caseIds.length) throw new AppError('Some test cases were not found', 404, 'NOT_FOUND');
  if (cases.some((c) => !c.automationSteps || !c.labJob)) throw new AppError('Only automated Testing Lab test cases can be executed', 400, 'VALIDATION_ERROR');
  if (cases.some((c) => c.reviewStatus === 'rejected')) throw new AppError('Rejected test cases cannot be executed', 400, 'VALIDATION_ERROR');
  const jobs = await TestingJob.find({ _id: { $in: [...new Set(cases.map((c) => String(c.labJob)))] }, organization: req.orgId, jobType: 'website_url' }).select('targetUrl project').lean();
  const origins = new Set(jobs.map((j) => new URL(j.targetUrl).origin));
  const projects = new Set(cases.map((c) => String(c.project)));
  if (!jobs.length || origins.size !== 1 || projects.size !== 1) throw new AppError('Selected test cases must belong to the same project and website', 400, 'VALIDATION_ERROR');
  const job = await followUpJob(req, jobs[0], { mode: 'cases', caseIds, onlyUrls: [], tools: [], aiPageLimit: 0 });
  await audit(req, 'testing_lab.test_cases.executed', job._id, { caseCount: caseIds.length });
  kick(req);
  return successResponse(res, { job: { _id: job._id, status: job.status } }, 202);
};

// ─── POST /lab/jobs/:jobId/rerun  { onlyFailed?: boolean } ───────────────────
exports.rerunJob = async (req, res) => {
  const prev = await loadJob(req);
  const onlyFailed = req.body?.onlyFailed === true;
  if (prev.jobType === 'website_url') {
    let config = {
      mode: 'crawl', caseIds: [], onlyUrls: [],
      ...(prev.config?.mode !== 'crawl' && !(prev.config?.aiPageLimit > 0) && (prev.config?.scope || []).includes('ai_scenarios') ? { aiPageLimit: 5 } : {}),
    };
    if (onlyFailed) {
      const failed = await TestingCheck.find({ job: prev._id, status: { $in: ['failed', 'warning'] } }).select('url testCase checkType').lean();
      const caseIds = [...new Set(failed.filter((c) => c.testCase).map((c) => String(c.testCase)))];
      const onlyUrls = [...new Set(failed.filter((c) => c.url && c.checkType !== 'ai_scenario').map((c) => c.url))].slice(0, 100);
      if (!caseIds.length && !onlyUrls.length) throw new AppError('This run has no failed tests to rerun', 400, 'NOTHING_TO_RERUN');
      config = { mode: 'rerun', caseIds, onlyUrls, maxPages: Math.max(onlyUrls.length, 1), aiPageLimit: 0 };
    }
    const job = await followUpJob(req, prev, config);
    await audit(req, 'testing_lab.job.rerun', job._id, { parentJob: String(prev._id), onlyFailed });
    kick(req);
    return successResponse(res, { job }, 202);
  }
  if (!prev.zipFilePath || !fs.existsSync(prev.zipFilePath)) {
    throw new AppError('Original ZIP archive is no longer on disk. Please upload the ZIP again.', 400, 'ZIP_NOT_FOUND');
  }
  const job = await TestingJob.create({
    organization: req.orgId, project: prev.project, createdBy: req.userId, jobType: 'zip_upload', parentJob: prev._id,
    zipFileName: prev.zipFileName, zipFilePath: prev.zipFilePath, projectDisplayName: prev.projectDisplayName, testingProjectName: prev.testingProjectName,
    projectTechnology: prev.projectTechnology, targetEnvironment: prev.targetEnvironment, testPlan: prev.testPlan, executionTimeout: prev.executionTimeout,
    config: { stages: prev.config?.stages || [] },
    aiStatus: ai.isConfigured() ? 'pending' : 'not_configured', status: 'queued', queuedAt: new Date(),
  });
  await audit(req, 'testing_lab.job.rerun', job._id, { parentJob: String(prev._id) });
  kick(req);
  return successResponse(res, { job }, 202);
};

// ─── DELETE /lab/jobs/:jobId  and  POST /lab/jobs/:jobId/cancel ──────────────
exports.cancelJob = async (req, res) => {
  if (!isId(req.params.jobId)) throw new AppError('Testing job not found', 404, 'NOT_FOUND');
  const r = await requestCancel(req.params.jobId, req.orgId, req.userId);
  if (!r) throw new AppError('Job not found or already finished', 404, 'NOT_FOUND');
  await audit(req, 'testing_lab.job.cancel_requested', req.params.jobId, { immediate: r.immediate });
  emitToOrg(req.orgId, 'lab:job:status', { jobId: req.params.jobId, status: r.job.status, message: r.job.statusMessage });
  return successResponse(res, { job: { _id: r.job._id, status: r.job.status, statusMessage: r.job.statusMessage, cancelRequested: true }, immediate: r.immediate });
};

// ─── Bugs from a job ─────────────────────────────────────────────────────────
const jobMeta = (job) => ({
  jobType: job.jobType, jobId: job._id.toString(), targetUrl: job.targetUrl, websiteName: job.websiteName,
  projectDisplayName: job.projectDisplayName, browser: job.browser, targetEnvironment: job.targetEnvironment,
});
const BUGGABLE_END = ['completed', 'cancelled', 'timeout', 'failed'];

exports.getPotentialBugs = async (req, res) => {
  const job = await loadJob(req);
  const failedChecks = await TestingCheck.find({ job: job._id, organization: req.orgId, status: { $in: ['failed', 'warning'] }, bugCreated: false }).sort({ createdAt: 1 }).limit(500).lean();
  const potentialBugs = detectBugsFromChecks(failedChecks, jobMeta(job));
  const enriched = await Promise.all(potentialBugs.slice(0, 100).map(async (bug, i) => {
    const duplicates = i < 40 ? await findDuplicateCandidates(bug, null, job.project, req.orgId) : [];
    const { _sourceCheck, ...rest } = bug;
    return { ...rest, duplicateCandidates: duplicates, duplicateCheckSkipped: i >= 40 };
  }));
  return successResponse(res, { potentialBugs: enriched, totalFailed: failedChecks.length });
};

exports.createBugReports = async (req, res) => {
  const job = await loadJob(req);
  if (!BUGGABLE_END.includes(job.status)) throw new AppError('Wait for the testing run to finish before creating bugs', 400, 'JOB_NOT_FINISHED');
  const { selectedBugIndexes, selectedCheckIds, assignee } = req.body;
  if (assignee) await validateAssignee(req.orgId, assignee);
  const failedChecks = await TestingCheck.find({ job: job._id, organization: req.orgId, status: { $in: ['failed', 'warning'] }, bugCreated: false }).sort({ createdAt: 1 }).lean();
  if (!failedChecks.length) return successResponse(res, { issues: [], count: 0, message: 'No new failed checks to convert' });
  const potential = detectBugsFromChecks(failedChecks, jobMeta(job));
  let toCreate = potential;
  if (Array.isArray(selectedCheckIds) && selectedCheckIds.length) toCreate = potential.filter((b) => selectedCheckIds.includes(b.checkId));
  else if (Array.isArray(selectedBugIndexes)) toCreate = potential.filter((_, i) => selectedBugIndexes.includes(i));
  if (!toCreate.length) return successResponse(res, { issues: [], count: 0, message: 'No bugs selected' });

  // Atomically claim each check; only the request that flips bugCreated false→true may create that issue,
  // so a double-click or two concurrent users can never create duplicate issues.
  const claims = await Promise.all(toCreate.map((b) => TestingCheck.updateOne({ _id: b._sourceCheck._id, bugCreated: false }, { $set: { bugCreated: true } })));
  toCreate = toCreate.filter((_, i) => claims[i].modifiedCount === 1);
  if (!toCreate.length) return successResponse(res, { issues: [], count: 0, message: 'These failures were already converted to bugs' });
  const claimIds = toCreate.map((b) => b._sourceCheck._id);
  let issues;
  try {
    issues = await createBugIssues({ selectedBugs: toCreate, projectId: job.project.toString(), orgId: req.orgId, reporterId: req.userId, assigneeId: assignee, linkedTestRunId: job.linkedTestRun, jobId: job._id.toString() });
  } catch (e) {
    await TestingCheck.updateMany({ _id: { $in: claimIds } }, { $set: { bugCreated: false } });
    throw e;
  }
  await Promise.all(toCreate.map((b, i) => (issues[i] ? TestingCheck.updateOne({ _id: b._sourceCheck._id }, { $set: { linkedIssue: issues[i]._id } }) : null)));
  await TestingJob.updateOne({ _id: job._id }, { $push: { detectedBugs: { $each: issues.map((i) => i._id) } }, $inc: { potentialBugCount: issues.length } });
  emitToOrg(req.orgId, 'lab:bugs:created', { jobId: String(job._id), count: issues.length });
  // AI Fix Assistant: queue a developer-ready fix prompt per bug (background; never blocks or changes bug status)
  require('../services/lab/bugFixPromptService').autoGenerateForIssues(req.orgId, issues, req.userId);
  require('../services/integrations/slackService').notifyEvent(req.orgId, 'lab_bugs_created', {
    count: issues.length, label: job.testingProjectName || job.websiteName || job.targetUrl || job.projectDisplayName || 'Testing Lab run',
    url: `${(process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '')}/lab/jobs/${job._id}`,
    issues: issues.map((i) => ({ _id: i._id, identifier: i.identifier, title: i.title, severity: i.severity })),
  });
  return successResponse(res, {
    issues: issues.map((i) => ({ _id: i._id, identifier: i.identifier, title: i.title, severity: i.severity, status: i.status, assignee: i.assignee })),
    count: issues.length,
  }, 201);
};

// ─── Artifacts (private evidence) ────────────────────────────────────────────
exports.getArtifact = async (req, res) => {
  if (!isId(req.params.id)) throw new AppError('Artifact not found', 404, 'NOT_FOUND');
  const art = await TestingArtifact.findOne({ _id: req.params.id, organization: req.orgId }).lean();
  if (!art || !art.storageKey) throw new AppError('Artifact not found', 404, 'NOT_FOUND');
  if (art.artifactType === 'api_environment') throw new AppError('Environment secret artifacts cannot be downloaded', 403, 'FORBIDDEN');
  const file = artifactPath(art);
  if (!fs.existsSync(file)) throw new AppError('Artifact file is no longer available', 404, 'NOT_FOUND');
  res.setHeader('Content-Type', art.mimeType || 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${art.mimeType?.startsWith('image/') ? 'inline' : 'attachment'}; filename="${art.fileName}"`);
  fs.createReadStream(file).pipe(res);
};

// ─── Allure HTML report ──────────────────────────────────────────────────────
const ACTIVE_JOB_STATUSES = ['queued', 'preparing', 'running', 'analyzing'];
const allureMeta = (job) => ({
  available: Boolean(job.allureReport?.artifact), generatedAt: job.allureReport?.generatedAt || null,
  error: job.allureReport?.error || null,
});

/** GET: stream the cached report (?meta=1 returns status only). 404 ALLURE_NOT_GENERATED when there is none yet. */
exports.getAllureReport = async (req, res) => {
  const { isStale } = require('../services/lab/allureReportService');
  const job = await loadJob(req, 'allureReport completedAt status');
  if (req.query.meta) return successResponse(res, { ...allureMeta(job), stale: isStale(job), jobActive: ACTIVE_JOB_STATUSES.includes(job.status) });
  if (!job.allureReport?.artifact) throw new AppError('No Allure report has been generated for this run yet', 404, 'ALLURE_NOT_GENERATED');
  const art = await TestingArtifact.findOne({ _id: job.allureReport.artifact, organization: req.orgId, artifactType: 'allure_report' }).lean();
  const file = art && artifactPath(art);
  if (!file || !fs.existsSync(file)) throw new AppError('No Allure report has been generated for this run yet', 404, 'ALLURE_NOT_GENERATED');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="allure-report-${job._id}.html"`);
  fs.createReadStream(file).pipe(res);
};

/** POST: generate (or regenerate when stale / ?force=1). Synchronous: typically 5–30 s. */
exports.generateAllureReport = async (req, res) => {
  const { generateAllureReport, isStale } = require('../services/lab/allureReportService');
  const job = await loadJob(req, 'allureReport completedAt status');
  if (ACTIVE_JOB_STATUSES.includes(job.status)) throw new AppError('The run is still in progress. Generate the Allure report when it has finished.', 409, 'JOB_ACTIVE');
  if (!isStale(job) && !req.query.force) return successResponse(res, allureMeta(job));
  try {
    await generateAllureReport(job._id, req.orgId);
  } catch (e) {
    throw new AppError(e.message, e.code === 'ALLURE_UNAVAILABLE' ? 503 : 500, e.code || 'ALLURE_FAILED');
  }
  const fresh = await loadJob(req, 'allureReport completedAt status');
  return successResponse(res, allureMeta(fresh), 201);
};

exports.approveBaseline = async (req, res) => {
  if (!isId(req.params.id)) throw new AppError('Screenshot not found', 404, 'NOT_FOUND');
  const art = await TestingArtifact.findOne({ _id: req.params.id, organization: req.orgId, artifactType: 'screenshot' }).lean();
  if (!art) throw new AppError('Screenshot not found', 404, 'NOT_FOUND');
  // New screenshots carry their page URL + viewport (desktop, tablet or mobile). Older runs only have the
  // desktop page screenshot linked from TestingPage, which still works as before.
  let target = null;
  if (art.pageUrl && art.viewport && art.project) {
    target = { project: art.project, url: art.pageUrl, viewport: art.viewport, job: art.job };
  } else {
    const page = await TestingPage.findOne({ organization: req.orgId, screenshotArtifact: art._id }).lean();
    if (page) target = { project: page.project, url: page.url, viewport: 'desktop', job: page.job };
  }
  if (!target) throw new AppError('Only page screenshots (desktop, tablet or mobile) can become visual baselines', 400, 'VALIDATION_ERROR');
  const baseline = await VisualBaseline.findOneAndUpdate(
    { organization: req.orgId, project: target.project, urlKey: target.url, viewport: target.viewport },
    { $set: { artifact: art._id, sourceJob: target.job, approvedBy: req.userId, approvedAt: new Date() } },
    { upsert: true, new: true }
  );
  await audit(req, 'testing_lab.visual_baseline.approved', target.job, { url: target.url, viewport: target.viewport, artifact: String(art._id) });
  return successResponse(res, { baseline });
};

const collectionUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
exports.uploadCollection = [
  collectionUpload.single('collection'),
  async (req, res) => {
    if (!req.file) throw new AppError('Postman collection JSON file is required', 400, 'MISSING_FILE');
    let json;
    try { json = JSON.parse(req.file.buffer.toString('utf8')); } catch { throw new AppError('Collection is not valid JSON', 400, 'INVALID_FILE'); }
    if (!json || !Array.isArray(json.item) || !json.info) throw new AppError('Not a Postman v2 collection (missing info/item)', 400, 'INVALID_FILE');
    const art = await saveArtifact({ orgId: req.orgId, jobId: 'collections', type: 'api_collection', ext: 'json', buffer: Buffer.from(JSON.stringify(json)), description: String(json.info.name || req.file.originalname).slice(0, 200) });
    return successResponse(res, { collection: { _id: art._id, name: art.description, size: art.sizeBytes } }, 201);
  },
];

exports.uploadEnvironment = [
  collectionUpload.single('environment'),
  async (req, res) => {
    if (!req.file) throw new AppError('Postman environment JSON file is required', 400, 'MISSING_FILE');
    let json;
    try { json = JSON.parse(req.file.buffer.toString('utf8')); } catch { throw new AppError('Environment file is not valid JSON', 400, 'INVALID_FILE'); }
    if (!json || !Array.isArray(json.values)) throw new AppError('Not a valid Postman environment JSON (missing values array)', 400, 'INVALID_FILE');
    const vars = json.values.filter((v) => v && v.key && v.enabled !== false);
    const secretCount = vars.filter((v) => v.type === 'secret' || /(secret|token|key|password|passwd|auth|bearer)/i.test(String(v.key))).length;
    const encryptedPayload = encrypt(JSON.stringify(json));
    const name = String(json.name || req.file.originalname).slice(0, 200);
    const art = await saveArtifact({
      orgId: req.orgId,
      jobId: 'environments',
      type: 'api_environment',
      ext: 'json',
      buffer: Buffer.from(encryptedPayload, 'utf8'),
      description: name,
    });
    return successResponse(res, {
      environment: { _id: art._id, name: art.description, variableCount: vars.length, secretCount, size: req.file.size },
    }, 201);
  },
];

// ─── Runtime capabilities & tool detection ───────────────────────────────────
const buildCapabilities = async (refresh = false) => {
  const { getFullCapabilitiesReport } = require('../services/lab/tools');
  const { resetToolCache } = require('../services/lab/toolDetector');
  const { isEmailConfigured } = require('../services/emailService');
  const { allureStatus } = require('../services/lab/allureReportService');
  if (refresh) {
    resetDockerCache();
    resetToolCache();
  }
  const [toolReport, allure] = await Promise.all([getFullCapabilitiesReport({ refresh }), allureStatus()]);
  return {
    playwright: isPlaywrightAvailable(),
    docker: toolReport.docker,
    allure,
    ai: { configured: ai.isConfigured(), provider: ai.providerName(), model: ai.isConfigured() ? ai.getModel() : null },
    smtp: isEmailConfigured(),
    workerMode: (process.env.LAB_WORKER_MODE || 'fork').toLowerCase(),
    os: toolReport.os,
    arch: toolReport.arch,
    preferDocker: toolReport.preferDocker,
    runtimes: toolReport.runtimes,
    lastCheckedAt: toolReport.lastCheckedAt,
    tools: toolReport.tools,
    axe: (() => { try { require.resolve('@axe-core/playwright'); return true; } catch { return false; } })(),
  };
};

exports.getCapabilities = async (req, res) => {
  const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
  return successResponse(res, await buildCapabilities(refresh));
};

exports.checkTools = async (req, res) => {
  return successResponse(res, await buildCapabilities(true));
};

// ─── GET /lab/stats (overview) ───────────────────────────────────────────────
exports.getStats = async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
  const since = new Date(Date.now() - days * 86400000);
  const org = oid(req.orgId);
  const filter = { organization: org, createdAt: { $gte: since } };
  if (req.query.project && isId(req.query.project)) filter.project = oid(req.query.project);

  const jobIds = (await TestingJob.find(filter).select('_id detectedBugs').lean());
  const ids = jobIds.map((j) => j._id);
  const bugIds = jobIds.flatMap((j) => j.detectedBugs || []);
  const checkMatch = { organization: org, job: { $in: ids } };

  const [statusBreakdown, jobTypeBreakdown, checkStatus, pagesCount, testCases, bugsSev, bugsByModule, history, coverageAgg, projectsTested, sandboxAvailable, recentJobs] = await Promise.all([
    TestingJob.aggregate([{ $match: filter }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    TestingJob.aggregate([{ $match: filter }, { $group: { _id: '$jobType', count: { $sum: 1 } } }]),
    TestingCheck.aggregate([{ $match: checkMatch }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    TestingPage.countDocuments({ organization: org, job: { $in: ids } }),
    TestCase.countDocuments({ organization: org, labJob: { $in: ids }, deletedAt: null }),
    Issue.aggregate([{ $match: { _id: { $in: bugIds }, organization: org, deletedAt: null } }, { $group: { _id: '$severity', count: { $sum: 1 } } }]),
    TestingCheck.aggregate([{ $match: { ...checkMatch, status: { $in: ['failed', 'warning'] } } }, { $group: { _id: { $ifNull: ['$module', '$category'] }, count: { $sum: 1 }, bugs: { $sum: { $cond: ['$bugCreated', 1, 0] } } } }, { $sort: { count: -1 } }, { $limit: 12 }]),
    TestingJob.aggregate([{ $match: { ...filter, status: { $in: ['completed', 'cancelled', 'timeout', 'failed'] } } }, {
      $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, runs: { $sum: 1 }, passed: { $sum: '$passedTests' }, failed: { $sum: '$failedTests' }, blocked: { $sum: '$blockedTests' }, passRate: { $avg: '$passRate' } },
    }, { $sort: { _id: 1 } }]),
    TestingJob.aggregate([{ $match: { ...filter, jobType: 'website_url', status: { $in: ['completed', 'cancelled', 'timeout'] }, 'coverage.elementsDiscovered': { $gt: 0 } } },
    { $group: { _id: null, discovered: { $sum: '$coverage.elementsDiscovered' }, tested: { $sum: '$coverage.elementsTested' } } }]),
    TestingJob.distinct('project', filter),
    isDockerAvailable(),
    TestingJob.find(filter).sort({ createdAt: -1 }).limit(10).select('-executionLog -errorLog').populate('project', 'name key').populate('createdBy', 'firstName lastName').lean(),
  ]);
  const cs = Object.fromEntries(checkStatus.map((c) => [c._id, c.count]));
  const tc = Object.fromEntries(jobTypeBreakdown.map((c) => [c._id, c.count]));
  const sc = Object.fromEntries(statusBreakdown.map((c) => [c._id, c.count]));
  const bugsBySeverity = Object.fromEntries(bugsSev.map((c) => [c._id, c.count]));
  const judged = (cs.passed || 0) + (cs.failed || 0) + (cs.warning || 0);
  const cov = coverageAgg[0];
  return successResponse(res, {
    summary: {
      totalTestingProjects: projectsTested.length,
      totalJobs: ids.length, completedJobs: sc.completed || 0, failedJobs: sc.failed || 0, cancelledJobs: (sc.cancelled || 0) + (sc.timeout || 0),
      runningJobs: (sc.queued || 0) + (sc.preparing || 0) + (sc.running || 0) + (sc.analyzing || 0),
      totalPages: pagesCount, totalTestCases: testCases,
      totalChecks: Object.values(cs).reduce((a, b) => a + b, 0),
      checksPassed: cs.passed || 0, checksFailed: cs.failed || 0, checksWarning: cs.warning || 0, checksBlocked: cs.blocked || 0,
      checksNeedsReview: cs.needs_review || 0, checksNotTested: (cs.not_tested || 0) + (cs.skipped || 0),
      passRate: judged ? Math.round(((cs.passed || 0) / judged) * 100) : null,
      bugsDetected: bugIds.length, criticalBugs: bugsBySeverity.critical || 0, highBugs: bugsBySeverity.high || 0,
      coveragePercent: cov ? Math.round((cov.tested / cov.discovered) * 100) : null,
      urlJobs: tc.website_url || 0, zipJobs: tc.zip_upload || 0,
      playwrightAvailable: isPlaywrightAvailable(), sandboxAvailable, aiConfigured: ai.isConfigured(),
    },
    bugsBySeverity, statusBreakdown, jobTypeBreakdown, checkStatusBreakdown: checkStatus,
    bugsByModule: bugsByModule.map((m) => ({ module: m._id || 'Other', findings: m.count, bugs: m.bugs })),
    history: history.map((h) => ({ date: h._id, runs: h.runs, passed: h.passed, failed: h.failed, blocked: h.blocked, passRate: Math.round(h.passRate || 0) })),
    recentJobs,
  });
};
