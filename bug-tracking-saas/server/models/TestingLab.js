const mongoose = require('mongoose');

// ─── Testing Job ──────────────────────────────────────────────────────────────
// Represents a single automated test execution (URL test or ZIP project test)
const testingJobSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    jobType: {
      type: String,
      enum: ['website_url', 'zip_upload'],
      required: true,
    },

    // --- Website URL testing fields ---
    targetUrl: { type: String, maxlength: 2000 },
    websiteName: { type: String, maxlength: 300 },
    targetEnvironment: { type: String, maxlength: 200, default: 'production' },
    browser: { type: String, enum: ['chromium', 'firefox', 'webkit', 'chrome'], default: 'chromium' },
    testingTypes: [{
      type: String,
      enum: [
        'health_check', 'ui_testing', 'functional_testing',
        'link_testing', 'form_testing', 'api_testing', 'regression_testing',
      ],
    }],

    // --- ZIP project testing fields ---
    zipFileName: { type: String, maxlength: 500 },
    zipFilePath: { type: String, maxlength: 1000 },
    projectTechnology: {
      type: String,
      enum: ['react', 'vite', 'nodejs', 'express', 'javascript', 'typescript', 'other'],
    },
    projectDisplayName: { type: String, maxlength: 300 },

    // --- Shared config ---
    testPlan: { type: mongoose.Schema.Types.ObjectId, ref: 'TestPlan' },
    // Credentials are AES-256-GCM encrypted (services/lab/credentialVault) and never selected by default
    testCredentials: {
      username: { type: String, maxlength: 300 },
      password: { type: String, maxlength: 1000, select: false },
      notes: { type: String, maxlength: 500 },
    },

    // --- Deep testing configuration (website_url jobs) ---
    testingProjectName: { type: String, maxlength: 300 },
    config: {
      maxPages: { type: Number, default: 10, min: 1, max: 100 },
      maxDepth: { type: Number, default: 2, min: 0, max: 5 },
      viewports: [{ type: String, enum: ['desktop', 'tablet', 'mobile'] }],
      scope: [{
        type: String,
        enum: ['page', 'elements', 'forms', 'responsive', 'accessibility', 'security_headers', 'ai_scenarios'],
      }],
      authRequired: { type: Boolean, default: false },
      loginUrl: { type: String, maxlength: 2000 },
      allowFormSubmission: { type: Boolean, default: false },
      aiPageLimit: { type: Number, default: 5, min: 0, max: 20 },
      // crawl: full discovery run | cases: execute selected TestCases | rerun: re-test pages/cases that failed before
      mode: { type: String, enum: ['crawl', 'cases', 'rerun'], default: 'crawl' },
      caseIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'TestCase' }],
      onlyUrls: [{ type: String, maxlength: 2000 }],
      // Extra same-origin paths to seed (SPA routes not reachable through <a href> links)
      routes: [{ type: String, maxlength: 500 }],
      visualRegression: { type: Boolean, default: false },
      maxElementTestsPerPage: { type: Number, default: 40, min: 0, max: 200 },
      // Optional external tools (each runs only if installed/available; see services/lab/tools)
      tools: [{ type: String, enum: ['k6', 'zap_baseline', 'newman'] }],
      performance: {
        vus: { type: Number, default: 5, min: 1, max: 50 },
        durationSec: { type: Number, default: 20, min: 5, max: 120 },
      },
      postmanCollectionPath: { type: String, maxlength: 1000 },
      postmanEnvironmentPath: { type: String, maxlength: 1000 },
      // ZIP jobs: which sandbox stages to run (empty/absent = all stages, the original behaviour)
      stages: [{ type: String, enum: ['install', 'audit', 'lint', 'typecheck', 'build', 'test', 'semgrep', 'browser', 'server'] }],
    },
    // Allure HTML report generated from this job's checks (single self-contained HTML file)
    allureReport: {
      artifact: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingArtifact' },
      generatedAt: { type: Date },
      error: { type: String, maxlength: 2000 },
    },
    parentJob: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingJob' },
    authorization: {
      confirmed: { type: Boolean, default: false },
      confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      confirmedAt: { type: Date },
    },

    // --- Live progress (written by the worker process) ---
    progress: {
      phase: {
        type: String,
        enum: ['queued', 'scanning', 'discovering', 'generating', 'executing', 'analyzing', 'reporting', 'done'],
        default: 'queued',
      },
      percent: { type: Number, default: 0 },
      pagesDiscovered: { type: Number, default: 0 },
      pagesTested: { type: Number, default: 0 },
      currentPage: { type: String, maxlength: 2000 },
    },
    executionLog: [{
      at: { type: Date, default: Date.now },
      level: { type: String, enum: ['info', 'warn', 'error'], default: 'info' },
      message: { type: String, maxlength: 1000 },
    }],
    cancelRequested: { type: Boolean, default: false },
    cancelRequestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    workerPid: { type: Number },
    workerId: { type: String, maxlength: 100 },
    heartbeatAt: { type: Date },

    // --- Coverage summary (details live in TestingPage) ---
    coverage: {
      pages: { type: Number, default: 0 },
      elementsDiscovered: { type: Number, default: 0 },
      elementsTested: { type: Number, default: 0 },
      testCasesGenerated: { type: Number, default: 0 },
      testCasesExecuted: { type: Number, default: 0 },
      notTested: { type: Number, default: 0 },
      percent: { type: Number, default: 0 },
    },

    // --- AI (Gemini) ---
    aiStatus: {
      type: String,
      enum: ['not_configured', 'pending', 'completed', 'partial', 'failed', 'disabled'],
      default: 'pending',
    },
    aiMessage: { type: String, maxlength: 2000 },
    aiSummary: {
      summary: { type: String, maxlength: 10000 },
      riskAreas: [{ type: String, maxlength: 500 }],
      recommendedTests: [{ type: String, maxlength: 1000 }],
      model: { type: String },
      promptVersion: { type: String },
      generatedAt: { type: Date },
    },
    aiUsage: {
      requests: { type: Number, default: 0 },
      failures: { type: Number, default: 0 },
      inputTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
      totalTokens: { type: Number, default: 0 },
    },
    executionTimeout: { type: Number, default: 120 }, // seconds
    retryCount: { type: Number, default: 0 },

    // --- Job lifecycle ---
    status: {
      type: String,
      enum: ['queued', 'preparing', 'running', 'analyzing', 'completed', 'failed', 'cancelled', 'timeout'],
      default: 'queued',
      index: true,
    },
    statusMessage: { type: String, maxlength: 1000 },
    queuedAt: { type: Date, default: Date.now },
    startedAt: { type: Date },
    completedAt: { type: Date },
    durationMs: { type: Number },
    attempt: { type: Number, default: 1 },

    // --- Results summary ---
    totalTests: { type: Number, default: 0 },
    passedTests: { type: Number, default: 0 },
    failedTests: { type: Number, default: 0 },
    blockedTests: { type: Number, default: 0 },
    skippedTests: { type: Number, default: 0 },
    passRate: { type: Number, default: 0 }, // 0–100

    // --- Linked test run (reuses existing TestRun model) ---
    linkedTestRun: { type: mongoose.Schema.Types.ObjectId, ref: 'TestRun' },

    // --- Errors and artifacts ---
    errorLog: { type: String, maxlength: 50000 },
    screenshotPaths: [{ type: String }],
    reportPath: { type: String },

    // --- Detected bugs reference ---
    detectedBugs: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Issue' }],
    potentialBugCount: { type: Number, default: 0 },

    // --- Project analysis (ZIP jobs) ---
    projectAnalysis: {
      technology: { type: String },
      hasPackageJson: { type: Boolean },
      hasTestScript: { type: Boolean },
      testScript: { type: String },
      buildScript: { type: String },
      startScript: { type: String },
      dependencies: [{ type: String }],
      devDependencies: [{ type: String }],
      sourceFiles: { type: Number },
      testFiles: { type: Number },
      analysisNotes: { type: String, maxlength: 5000 },
    },

    // Sandbox availability flag
    sandboxAvailable: { type: Boolean, default: false },
  },
  { timestamps: true }
);

testingJobSchema.index({ organization: 1, createdAt: -1 });
testingJobSchema.index({ organization: 1, project: 1, status: 1 });

// ─── Testing Check Result ─────────────────────────────────────────────────────
// Individual test check inside a job (e.g. "Homepage loads", "Login link works")
const testingCheckSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingJob', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },

    checkType: {
      type: String,
      enum: [
        'page_load', 'http_status', 'broken_link', 'js_error',
        'network_error', 'form_validation', 'element_missing',
        'screenshot', 'static_analysis', 'build_check',
        'dependency_audit', 'test_script', 'custom',
        // Deep website engine
        'redirect', 'page_content', 'asset_load', 'console_error', 'element_interaction',
        'accessibility', 'responsive', 'security_header', 'auth_login', 'ai_scenario',
        'performance', 'api_check', 'load_test', 'security_scan', 'type_check', 'lint', 'visual_regression',
        'server_start',
      ],
      required: true,
    },
    name: { type: String, required: true, maxlength: 500 },
    description: { type: String, maxlength: 2000 },
    url: { type: String, maxlength: 2000 },

    status: {
      type: String,
      // needs_review: executed but expected behaviour unknown; not_tested: deliberately skipped (reason in actualResult)
      enum: ['passed', 'failed', 'blocked', 'skipped', 'warning', 'needs_review', 'not_tested'],
      required: true,
    },

    // Coverage hierarchy links
    page: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingPage', index: true },
    module: { type: String, maxlength: 200 },
    section: { type: String, maxlength: 300 },
    element: {
      kind: { type: String, maxlength: 50 },
      role: { type: String, maxlength: 100 },
      name: { type: String, maxlength: 300 },
      selector: { type: String, maxlength: 1000 },
    },
    viewport: { type: String, maxlength: 30 },
    category: {
      type: String,
      enum: ['UI', 'Functional', 'API', 'Performance', 'Security', 'Accessibility', 'Code Quality', 'Build', 'Runtime'],
    },
    origin: { type: String, enum: ['rule', 'ai_generated'], default: 'rule' },
    testCase: { type: mongoose.Schema.Types.ObjectId, ref: 'TestCase' },
    steps: [{ type: String, maxlength: 1000 }],

    // Evidence
    consoleLogs: [{ type: String, maxlength: 2000 }],
    networkErrors: [{ type: String, maxlength: 2000 }],

    // AI-assisted analysis — always labelled, never treated as evidence
    aiAnalysis: {
      label: { type: String, default: 'AI-assisted suggestion (unverified)' },
      explanation: { type: String, maxlength: 4000 },
      rootCause: { type: String, maxlength: 4000 },
      suggestedFix: { type: String, maxlength: 4000 },
      confidence: { type: String, enum: ['low', 'medium', 'high'] },
      model: { type: String },
      promptVersion: { type: String },
      generatedAt: { type: Date },
    },

    expectedResult: { type: String, maxlength: 2000 },
    actualResult: { type: String, maxlength: 2000 },
    errorMessage: { type: String, maxlength: 5000 },
    stackTrace: { type: String, maxlength: 10000 },
    screenshotPath: { type: String },
    // Private evidence file (served only via authenticated /lab/artifacts/:id)
    screenshotArtifact: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingArtifact' },
    durationMs: { type: Number },

    // Source location for static analysis findings
    sourceFile: { type: String, maxlength: 500 },
    sourceLine: { type: Number },
    sourceColumn: { type: Number },

    severity: {
      type: String,
      enum: ['critical', 'high', 'medium', 'low', 'info'],
      default: 'medium',
    },

    // If a bug was created from this check
    linkedIssue: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue' },
    bugCreated: { type: Boolean, default: false },

    rawData: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

testingCheckSchema.index({ job: 1, status: 1 });

// ─── Testing Artifact ─────────────────────────────────────────────────────────
// Screenshots, logs, reports attached to a job
const testingArtifactSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingJob', index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project' },
    artifactType: {
      type: String,
      enum: ['screenshot', 'log', 'report', 'zip_extract_manifest', 'trace', 'visual_baseline', 'visual_diff', 'api_collection', 'api_environment', 'allure_report'],
      required: true,
    },
    // Page screenshots: which page/viewport they show, so any viewport can be approved as a visual baseline
    viewport: { type: String, enum: ['desktop', 'tablet', 'mobile'] },
    pageUrl: { type: String, maxlength: 2000 },
    // Path relative to LAB_ARTIFACT_DIR — never a public static path
    storageKey: { type: String, maxlength: 1000 },
    fileName: { type: String, maxlength: 500 },
    filePath: { type: String, maxlength: 1000 },
    mimeType: { type: String, maxlength: 100 },
    sizeBytes: { type: Number },
    description: { type: String, maxlength: 500 },
    checkRef: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingCheck' },
  },
  { timestamps: true }
);

// ─── Testing Page ─────────────────────────────────────────────────────────────
// A page discovered by the crawler. Holds the Sections → Elements inventory used for coverage.
const testingElementSchema = new mongoose.Schema(
  {
    kind: { type: String, maxlength: 50 },       // link, button, input, select, textarea, checkbox, radio, form, tab, accordion, menu, dialog-trigger, file, date, image
    role: { type: String, maxlength: 100 },
    name: { type: String, maxlength: 300 },      // accessible name (best effort)
    selector: { type: String, maxlength: 1000 },
    section: { type: String, maxlength: 300 },
    href: { type: String, maxlength: 2000 },
    interactive: { type: Boolean, default: true },
    testStatus: {
      type: String,
      enum: ['passed', 'failed', 'warning', 'needs_review', 'not_tested'],
      default: 'not_tested',
    },
    skipReason: { type: String, maxlength: 500 },
  },
  { _id: false }
);

const testingPageSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingJob', required: true, index: true },
    url: { type: String, required: true, maxlength: 2000 },
    path: { type: String, maxlength: 2000 },
    module: { type: String, maxlength: 200 },
    title: { type: String, maxlength: 500 },
    depth: { type: Number, default: 0 },
    source: { type: String, enum: ['entry', 'link', 'sitemap', 'login'], default: 'link' },
    httpStatus: { type: Number },
    redirectChain: [{ type: String, maxlength: 2000 }],
    loadMs: { type: Number },
    status: {
      type: String,
      enum: ['discovered', 'testing', 'tested', 'failed', 'skipped', 'error'],
      default: 'discovered',
    },
    skipReason: { type: String, maxlength: 500 },
    sections: [{ tag: String, label: String, _id: false }],
    elements: [testingElementSchema],
    counts: {
      elements: { type: Number, default: 0 },
      testCases: { type: Number, default: 0 },
      executed: { type: Number, default: 0 },
      passed: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
      blocked: { type: Number, default: 0 },
      needsReview: { type: Number, default: 0 },
      notTested: { type: Number, default: 0 },
      elementsTested: { type: Number, default: 0 },
    },
    screenshotPath: { type: String },
    screenshotArtifact: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingArtifact' },
  },
  { timestamps: true }
);
testingPageSchema.index({ job: 1, url: 1 }, { unique: true });

// ─── Testing Email History ────────────────────────────────────────────────────
const testingEmailHistorySchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project' },
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingJob', index: true },
    recipients: [{ type: String, maxlength: 320 }],
    subject: { type: String, maxlength: 500 },
    reportFile: { type: String, maxlength: 300 },
    bugCount: { type: Number, default: 0 },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['sent', 'failed', 'skipped'], required: true },
    errorMessage: { type: String, maxlength: 2000 },
    providerMessageId: { type: String, maxlength: 500 },
  },
  { timestamps: true }
);
testingEmailHistorySchema.index({ organization: 1, createdAt: -1 });

// ─── AI Improvement Suggestion (AI Innovation Hub) ────────────────────────────
// AI-generated recommendations. Never a confirmed bug; always labelled as AI output.
const aiImprovementSuggestionSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingJob', index: true },
    title: { type: String, required: true, maxlength: 300 },
    description: { type: String, maxlength: 4000 },
    rationale: { type: String, maxlength: 3000 },         // Why it is recommended
    expectedBenefit: { type: String, maxlength: 2000 },
    category: {
      type: String,
      enum: ['feature', 'ux', 'accessibility', 'performance', 'security', 'workflow', 'validation', 'test_coverage', 'insights', 'mobile', 'maintainability'],
      default: 'ux',
    },
    priority: { type: String, enum: ['critical', 'high', 'medium', 'low'], default: 'medium' },
    effort: { type: String, enum: ['xs', 's', 'm', 'l', 'xl'], default: 'm' },
    relatedModule: { type: String, maxlength: 200 },
    relatedUrl: { type: String, maxlength: 2000 },
    // Real evidence references the AI was given (check ids / page urls); validated server-side
    evidence: [{
      kind: { type: String, enum: ['check', 'page', 'metric'] },
      ref: { type: String, maxlength: 200 },
      summary: { type: String, maxlength: 500 },
      _id: false,
    }],
    confidence: { type: String, enum: ['low', 'medium', 'high'], default: 'low' },
    label: { type: String, default: 'AI-generated recommendation (not a confirmed bug)' },
    model: { type: String },
    promptVersion: { type: String },
    status: {
      type: String,
      enum: ['new', 'reviewed', 'accepted', 'rejected', 'converted'],
      default: 'new',
      index: true,
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    reviewNote: { type: String, maxlength: 1000 },
    convertedIssue: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue' },
    assignee: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);
aiImprovementSuggestionSchema.index({ organization: 1, project: 1, status: 1, createdAt: -1 });

// ─── Visual baseline (approved reference screenshot) ──────────────────────────
const visualBaselineSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    urlKey: { type: String, required: true, maxlength: 2000 }, // normalised URL
    viewport: { type: String, enum: ['desktop', 'tablet', 'mobile'], required: true },
    artifact: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingArtifact', required: true },
    sourceJob: { type: mongoose.Schema.Types.ObjectId, ref: 'TestingJob' },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    approvedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
visualBaselineSchema.index({ organization: 1, project: 1, urlKey: 1, viewport: 1 }, { unique: true });

const TestingJob = mongoose.model('TestingJob', testingJobSchema);
const TestingCheck = mongoose.model('TestingCheck', testingCheckSchema);
const TestingArtifact = mongoose.model('TestingArtifact', testingArtifactSchema);
const TestingPage = mongoose.model('TestingPage', testingPageSchema);
const TestingEmailHistory = mongoose.model('TestingEmailHistory', testingEmailHistorySchema);
const AIImprovementSuggestion = mongoose.model('AIImprovementSuggestion', aiImprovementSuggestionSchema);
const VisualBaseline = mongoose.model('VisualBaseline', visualBaselineSchema);

module.exports = {
  TestingJob, TestingCheck, TestingArtifact, TestingPage, TestingEmailHistory,
  AIImprovementSuggestion, VisualBaseline,
};

