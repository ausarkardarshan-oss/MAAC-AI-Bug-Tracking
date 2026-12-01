# MAAC AI — Automated Testing Lab

AI-assisted website and project-ZIP testing built into the existing bug tracker. Every result is the outcome of
something that actually executed (Playwright, axe-core, the Docker sandbox, k6/ZAP/Newman). Anything that could
not be tested is stored as **Not tested / Blocked / Needs review** with the reason, and is never counted as passed.
Gemini output is always labelled *AI-assisted (unverified)*. It never produces pass/fail counts and never executes code.

---

## 1. Architecture

```
React (client/src/pages/lab, components/lab)
   │ REST /api/v1/lab/*  + Socket.IO (lab:job:progress | log | status, lab:bugs:created)
   ▼
API process (server.js / app.js)  — validates, authorizes, audits, QUEUES. Never runs tests.
   │ TestingJob documents = the queue (MongoDB, atomic claim, heartbeat, stale-job recovery)
   ▼
Lab worker (workers/labWorker.js — forked by server.js, or `npm run worker`)
   ├─ websiteEngine     crawl → page checks → element tests → forms → responsive → axe → headers → visual diff → Gemini scenarios
   ├─ tools             k6 / OWASP ZAP baseline / Newman (Docker images)
   ├─ zipEngine         safe extraction → static analysis → sandboxService (Docker) → builtAppTester (Playwright)
   └─ jobRunner         totals from stored checks, AI summary, TestRun closure, notifications
```

| Layer | Files |
|---|---|
| Models | `models/TestingLab.js` (TestingJob, TestingCheck, TestingPage + elements, TestingArtifact, TestingEmailHistory, AIImprovementSuggestion, VisualBaseline). Reuses `Testing.js` TestCase/TestRun/TestResult and `Issue.js`. |
| Routes / controllers | `routes/testingLab.js`, `controllers/testingLabController.js`, `controllers/labInsightsController.js` |
| Permissions | `middleware/labPermissions.js` (server-side, per role) |
| Engines | `services/lab/*` (websiteEngine, crawlerService, browserSession, browserScripts, scenarioRunner, tools, sandboxService, zipEngine, builtAppTester, visualRegression) |
| AI | `services/lab/ai/aiService.js` (prompts v-tagged, zod-validated JSON, usage tracking) + `geminiProvider.js` (timeout, retries with exponential backoff, rate-limit spacing). Provider-pluggable via `LAB_AI_PROVIDER`. |
| Bugs / reports | `services/bugDetectionService.js`, `services/lab/bugAssignmentService.js`, `excelExportService.js`, `reportEmailService.js`, `healthScoreService.js`, `innovationService.js` |
| Security | `services/ssrfGuard.js`, `services/lab/credentialVault.js` (AES-256-GCM), `artifactStore.js` (private evidence files) |
| UI | `pages/lab/LabDashboardPage, LabUrlTestPage, LabZipTestPage, LabJobsListPage, LabJobDetailPage, LabReportsPage, LabHealthPage, LabInnovationPage`; tabs in `components/lab/*` |

---

## 2. Setup

### Prerequisites
* Node.js 18+ (tested on 24), MongoDB 6+
* Playwright Chromium: `cd server && npx playwright install chromium` (add `firefox webkit` for those browsers)
* Docker Desktop / Engine. **Optional**, but required for ZIP execution, k6, ZAP and Newman:
  ```bash
  docker pull node:20-alpine              # ZIP sandbox (required for build/test/lint)
  docker pull grafana/k6:0.54.0           # load testing
  docker pull ghcr.io/zaproxy/zaproxy:stable   # security baseline scan
  docker pull postman/newman:6-alpine     # Postman collections
  docker pull semgrep/semgrep             # + LAB_ENABLE_SEMGREP=true
  ```

### Environment (`server/.env`, see `.env.example`)
| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Enables AI scenarios, failure explanations, run summaries, Innovation Hub. Create one at https://aistudio.google.com/apikey. **Server only. Never put it in the client `.env`.** |
| `GEMINI_MODEL` | Default `gemini-3.5-flash-lite`. Usage is bounded per run by *Pages sent to Gemini* (default 5). |
| `GEMINI_TIMEOUT_MS`, `GEMINI_MAX_RETRIES`, `GEMINI_MIN_INTERVAL_MS` | Timeout, retries with exponential backoff on 429/5xx, minimum spacing between calls (free-tier friendly). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Report emails (falls back to `EMAIL_*`). For Gmail use an App Password. If unset, sends are recorded as **skipped**, never "sent". |
| `LAB_CREDENTIALS_KEY` | Encryption key for stored test-account passwords (falls back to `JWT_ACCESS_SECRET`). |
| `LAB_WORKER_MODE` | `fork` (default), `external` (`npm run worker`, any number of instances), `off`. |
| `LAB_ALLOW_PRIVATE_TARGETS` | `true` only on a self-hosted single-tenant install that must test localhost/LAN apps. Cloud-metadata IPs stay blocked. |
| `LAB_SANDBOX_*` | Image, CPU/memory limits, install network, per-stage timeouts. `LAB_SANDBOX_SERVER_MEMORY` caps a started server app (default = `LAB_SANDBOX_MEMORY`). |
| `LAB_SERVER_START_TIMEOUT_SEC` | How long a ZIP server app may take to start listening (default 90). |
| `LAB_AI_STEP_TIMEOUT_SEC` | Hard cap per AI step inside a run (default 90); after an overload/timeout AI is paused for the rest of that run. |
| `LAB_ALLURE_MAX_SCREENSHOTS`, `LAB_ALLURE_JAVA_OPTS` | Screenshots embedded in an Allure report (default 150); JVM heap for the generator (default `-Xmx384m`). Allure needs **Java 8+** on the server; the CLI ships as the `allure-commandline` npm dependency. |

Restart the API after changing `.env` (the worker is forked from it).

### Run
```bash
npm run dev          # from the repo root (start-dev.bat): API :5000 (+ worker) and Vite :5173
cd server && npm test   # unit + integration + real-browser e2e (needs MongoDB and Chromium)
```

---

## 3. Using it

1. **Testing Lab → Test a Website.** Enter the URL and project, choose scope, limits, viewports, optional login (test account) and optional tools, then **confirm authorization**.
2. Watch live progress: *Scanning → Discovering → Generating → Executing → Analyzing → Reporting*, with per-page progress and a live log. **Stop test** aborts the in-flight step immediately and keeps partial results.
3. Review the run:
   * **Coverage**: Website → Module → Page → Elements, with passed / failed / blocked / not tested counts and the reason for each untested element. Click a page for its desktop / tablet / mobile screenshots, element inventory and checks, and to **approve each viewport as a visual baseline**.
   * **Findings**: every check with steps, expected vs actual, console / network / stack evidence, screenshot and labelled AI analysis.
   * **Test cases**: Gemini-generated cases (draft, pending review). Edit, approve or reject them, then execute selected or all in a new run.
   * **Bugs**: potential bugs with computed duplicate candidates. Create real Issues (atomic: a double-click cannot duplicate them), assign developers using workload- and history-based recommendations, bulk assign, export to Excel.
   * **Report & email**: send to assigned developers, PMs, QA or chosen members, optionally with the .xlsx. Per-recipient result and history.
   * **Allure report**: the run as an Allure HTML report (suites by category and page, severity, steps, expected/actual, stack traces, screenshots, environment). Built on first open and cached until the run changes; **Regenerate** and **Download HTML** are on the tab. It is shown in a sandboxed iframe (no access to the app's session).
4. **Rerun failed** re-tests only failed pages and test cases. **Run again** repeats the whole configuration.
5. **Upload Project** (ZIP ≤ 50 MB) → validation → static analysis → sandbox install (scripts disabled) → audit → ESLint → tsc → build → tests → optional Semgrep → **server app start + Playwright** (Express, Koa, Fastify, Nest, Next, plain `node:http`…) or Playwright tests of the built frontend. **Testing stages** on the upload form choose which of these run; stages a selected stage needs (install, build) are added automatically, and unselected stages are recorded as *skipped*.
6. **Lab Reports**: Excel export by project, developer, severity, status, run or selected bugs, plus org-wide email history.
7. **Health Score**: per-category score from executed checks. Untested categories show **Not Tested** and are excluded from the overall score. Each category links to its findings.
8. **AI Innovation Hub**: Gemini improvement ideas grounded in real check, page and metric evidence (ungrounded ideas are forced to low confidence). Review, accept or reject, create a task, add to the backlog, or assign. Source code is never modified.

### Health score formula
`category = 100 × passed / (passed + Σ penalty)` where each failed check adds its severity weight (critical 8, high 4, medium 2, low 1, info 0.5) and warnings add half. Blocked / needs-review / not-tested checks are excluded. Test Coverage = elements exercised ÷ elements discovered on the latest website run. Overall = mean of tested categories.

---

## 4. Security model
* **SSRF**: only http(s); private, loopback, link-local and metadata ranges are blocked; DNS is resolved and the browser is pinned to the validated IP (rebinding mitigation); every browser sub-request and redirect is re-checked; service workers are blocked; link checks follow redirects manually, hop by hop.
* **Safe crawling**: same-origin only, robots.txt honoured, logout / delete / checkout routes never visited, destructive-looking controls never clicked, buttons only *trial*-clicked, form submission only when enabled for non-production environments.
* **ZIP**: magic-byte and type check, size / entry-count / total-size / compression-ratio limits (ZIP bombs), path-traversal and symlink rejection, extraction inside a per-job workspace only, cleanup afterwards.
* **Sandbox** (every stage): non-root `--user 1000:1000`, `--read-only` root, `--cap-drop=ALL`, `no-new-privileges`, CPU / memory / PID limits, no host env or secrets, no Docker socket, only the workspace mounted, `--network=none` for everything that runs project code. Install is the only networked stage and runs with `--ignore-scripts`. Each stage has a timeout and is killed on cancel.
* **Started server apps**: same container lock-down, attached only to a per-job `--internal` Docker network (no internet, no host). A separate relay container (running only the Lab's own TCP relay) publishes one port on `127.0.0.1` so the worker's Chromium can reach the app; only that exact host:port is exempted from the SSRF guard. Containers and the network are removed on completion, failure, timeout or cancel.
* **AI**: output is untrusted data. Scenarios are validated against a fixed step allow-list (goto / click / fill / select / check / expect…) and confined to the job's origin. No model output is ever executed as code or shell.
* **Tenancy**: every query is scoped by organization; project and assignee membership is validated server-side; evidence files are served only through authenticated, org-scoped `/lab/artifacts/:id`; passwords are encrypted, masked in screenshots and redacted from logs.
* **Audit**: job creation, cancel, rerun, test-case edits, bug creation, assignment, exports, emails and AI generation all write AuditEvents.

### Role permissions (enforced in `middleware/labPermissions.js`)
| Permission | Roles |
|---|---|
| view | all members incl. viewer |
| run tests, edit cases, create bugs | owner, admin, PM, developer, QA lead |
| assign, email reports, approve cases / baselines, Innovation Hub | owner, admin, PM, QA lead |

---

## 5. API (all under `/api/v1/lab`, Bearer token + `X-Organization-ID`)
| Method & path | Description |
|---|---|
| `GET /capabilities` | Playwright / axe / Docker / Gemini / SMTP / tool-image availability |
| `GET /stats?days&project` | Overview metrics and chart data (all from DB) |
| `POST /jobs/url` | Start website test (`authorizationConfirmed: true` required) |
| `POST /jobs/zip` | multipart `zipFile`, `project`, `testingProjectName`, `executionTimeout`, optional `stages` (JSON array or comma list of `install, audit, lint, typecheck, build, test, semgrep, browser, server`; omitted = all) |
| `GET /jobs`, `GET /jobs/:id` | History; job + checks |
| `GET /jobs/:id/checks?status&category&severity&origin&page` | Paginated results |
| `GET /jobs/:id/coverage`, `GET /jobs/:id/pages/:pageId` | Coverage tree; page inventory + checks |
| `GET /jobs/:id/logs` | Execution log (testers only) |
| `POST /jobs/:id/cancel` | Stop (immediate abort of in-flight work) |
| `POST /jobs/:id/rerun {onlyFailed}` | Rerun all / only failed |
| `GET /jobs/:id/test-cases`, `PATCH /test-cases/:id`, `POST /test-cases/execute` | Review, edit and execute generated cases |
| `GET /jobs/:id/potential-bugs`, `POST /jobs/:id/bugs {selectedCheckIds, assignee}` | Bug detection + creation |
| `GET /assignees`, `GET /bugs/:issueId/recommendations`, `POST /bugs/:issueId/assign`, `POST /bugs/assign` | Assignment (409 `ASSIGNMENT_CONFLICT` unless `confirmOverwrite`) |
| `GET/POST /reports/bugs.xlsx` | Excel (`ids`, `job`, `project`, `assignee`, `severity`, `status`) |
| `POST /jobs/:id/email-report`, `GET /email-history` | Email report + history |
| `GET /health?project` | Health score |
| `GET /innovation`, `POST /innovation/generate`, `PATCH /innovation/:id`, `POST /innovation/:id/convert` | AI Innovation Hub |
| `GET /artifacts/:id`, `POST /artifacts/:id/approve-baseline`, `POST /collections` | Evidence, baselines (any viewport), Postman upload |
| `GET /jobs/:id/allure` (`?meta=1` status, `?download=1`), `POST /jobs/:id/allure` (`?force=1`) | Allure HTML report: fetch / (re)generate |

---

## 6. Tests
`server/tests/`: `lab.test.js` (SSRF, ZIP validation and traversal, tenancy, bug creation), `labEngine.e2e.test.js` (real Chromium against a fixture site with known defects: findings, coverage, concurrent bug creation, assignment, Excel, email, health, rerun, cancellation), `labFixes.test.js` (module naming, abort-on-cancel and timeout), `labGaps.test.js` (stage selection, server-app detection, desktop/tablet/mobile visual baselines, Allure generation + sandboxed rendering + tenancy, and with Docker: an Express app started and browser-tested, a crashing app, and proof the sandboxed app has no internet), `api.test.js` (core app). Run with `npm test` (files run serially: two suites start job workers on the same test database).

---

## 7. Known limitations
* **Projects have no per-project member list** in this codebase, so "project member" = active org member with an assignable role.
* **ZIP server apps** start only if they can boot without outside services: the app has no internet or host access, so apps that need a database, external API or secret env vars at startup fail with their log shown (`server_start` check). The app gets `PORT=3000`, `HOST=0.0.0.0`, `NODE_ENV=production`; one listening port is browser-tested (8 pages, desktop + mobile). Python/Java/other runtimes are not started.
* Dependency install uses the `bridge` network by default (lifecycle scripts disabled). For stricter isolation point `LAB_SANDBOX_INSTALL_NETWORK` at a network that only reaches a registry mirror, or set it to `none`.
* Supertest-style API testing of uploaded Express apps runs only via the project's own test suite; standalone API testing uses Postman collections (Newman).
* Visual regression keys baselines by exact URL, so ZIP runs (random local port each time) are not compared against baselines.
* Allure history/trend graphs are not kept between runs (each report is built from one run).
* Gemini free-tier quotas are small. Keep *Pages sent to Gemini* low; failures are reported as `aiStatus: partial/failed`, never hidden.
