# MAAC AI SaaS — API Documentation (v1)

Base URL: `http://localhost:5000/api/v1`

All responses follow the standard JSON envelope:
```json
{
  "data": {},
  "meta": {
    "requestId": "uuid",
    "version": 1
  }
}
```

Errors follow:
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human readable message",
    "details": []
  },
  "requestId": "uuid"
}
```

---

## 1. Authentication (`/auth`)

| Method | Endpoint | Description | Auth Required |
|---|---|---|---|
| `POST` | `/auth/register` | Register new user + optional organization | No |
| `POST` | `/auth/login` | Authenticate with email & password | No |
| `POST` | `/auth/refresh` | Rotate JWT refresh token | No |
| `POST` | `/auth/forgot-password` | Request password reset token | No |
| `POST` | `/auth/reset-password` | Set new password using token | No |
| `GET` | `/auth/me` | Current user profile & organization list | Yes |
| `PATCH` | `/auth/me` | Update personal profile | Yes |
| `POST` | `/auth/logout` | Revoke session & refresh token | Yes |
| `GET` | `/auth/me/sessions` | List active sessions & device info | Yes |

---

## 2. Organizations (`/organizations`)

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/organizations` | Create a new organization tenant |
| `GET` | `/organizations` | List current user's organizations |
| `GET` | `/organizations/:id` | Get organization details |
| `PUT` | `/organizations/:id` | Update organization settings (Owner/Admin) |
| `GET` | `/organizations/:id/members` | List members with pagination & search |
| `POST` | `/organizations/:id/invitations` | Send email invitation to team member |
| `GET` | `/organizations/:id/invitations` | List pending invitations |
| `PATCH` | `/organizations/:id/members/:userId` | Update member role |
| `DELETE` | `/organizations/:id/members/:userId` | Deactivate/remove member |

---

## 3. Projects (`/projects`)

Headers required: `X-Organization-ID: <org_id>`

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/projects` | Create new project with unique key |
| `GET` | `/projects` | List projects with open issue counts |
| `GET` | `/projects/:id` | Get project details |
| `PUT` | `/projects/:id` | Update project name/description |
| `DELETE` | `/projects/:id` | Soft delete project |
| `POST` | `/projects/:id/archive` | Archive project |
| `POST` | `/projects/:id/unarchive` | Restore archived project |

---

## 4. Issues & Bug Tracking (`/issues`)

Headers required: `X-Organization-ID: <org_id>`

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/issues` | Report bug or task (generates KEY-001) |
| `GET` | `/issues` | Search & filter issues (severity, priority, status) |
| `GET` | `/issues/:id` | Get issue detail with link count |
| `PUT` | `/issues/:id` | Update issue properties (optimistic concurrency version check) |
| `POST` | `/issues/:id/transitions` | Transition workflow state (validates rules) |
| `POST` | `/issues/:id/comments` | Add comment (supports internal-only flag) |
| `GET` | `/issues/:id/comments` | List issue comments (filters internal for customers) |
| `POST` | `/issues/:id/attachments` | Upload multipart evidence attachment |
| `GET` | `/issues/:id/history` | Get immutable change audit trail |
| `POST` | `/issues/:id/links` | Link defects (blocks, duplicates, relates) |
| `POST` | `/issues/:id/watchers` | Watch/follow issue |

---

## 5. QA & Test Management (`/testing`)

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/testing/suites` | Create hierarchical test suite |
| `GET` | `/testing/suites` | List project suites |
| `POST` | `/testing/cases` | Author versioned test case with ordered steps |
| `GET` | `/testing/cases` | Browse test case library |
| `PUT` | `/testing/cases/:id` | Update test case (increments version if steps change) |
| `POST` | `/testing/plans` | Create test plan cycle |
| `GET` | `/testing/plans` | List test plans |
| `POST` | `/testing/runs` | Instantiate execution run from test cases |
| `POST` | `/testing/runs/:id/results` | Submit execution result (idempotent) |

---

## 6. Releases & Quality Gates (`/releases`)

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/releases` | Plan new release version |
| `GET` | `/releases` | List release cycles |
| `GET` | `/releases/:id` | Inspect release gates & approval state |
| `POST` | `/releases/:id/evaluate` | Auto-evaluate mandatory quality gates |
| `POST` | `/releases/:id/approve` | Sign-off on release (blocked if gates fail) |
| `POST` | `/releases/:id/deploy` | Record production deployment |

---

## 7. Customer Intake Portal (`/portal`)

| Method | Endpoint | Description | Auth Required |
|---|---|---|---|
| `GET` | `/portal/:orgSlug/info` | Public portal details and active projects | No |
| `POST` | `/portal/:orgSlug/submit` | Submit bug report (creates issue with tracking ID) | No (Rate-limited) |
| `GET` | `/portal/:orgSlug/ticket/:ticketId` | Track ticket status using tracking token | No |

---

## 8. Workflow Automation Engine (`/automations`)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/automations` | List organization automation rules |
| `POST` | `/automations` | Create rule (trigger -> conditions -> actions) |
| `GET` | `/automations/:id` | Get automation rule details |
| `PUT` | `/automations/:id` | Update rule definition and active state |
| `DELETE` | `/automations/:id` | Delete automation rule |

---

## 9. Automated Testing Orchestration & CI (`/testing/ci-ingest`)

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/testing/ci-ingest` | Ingest test results from CI (Playwright/Jest/JUnit) |

---

## 10. Production Error Monitoring (`/errors`)

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/errors/ingest` | Ingest exception event, fingerprint & group |
| `GET` | `/errors` | Browse error groups by occurrence and status |
| `POST` | `/errors/:id/create-issue` | Convert production error group into defect issue |

---

## 11. AI Intelligence & Assistant (`/ai`)

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/ai/duplicates` | Search duplicate issues with Jaro-Winkler similarity |
| `POST` | `/ai/issues/:id/suggest` | Advisory categorization, severity & root cause |
| `POST` | `/ai/issues/:id/investigate` | Evidence analysis, proposed code fix & regression test |

---

## 12. Reports & Intelligence (`/reports`)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/reports/dashboard` | Aggregated defect metrics, breakdown & daily trend |
| `GET` | `/reports/issues` | Grouped issue distribution reports |
| `GET` | `/reports/quality` | QA test execution pass rate and run history |
| `GET` | `/reports/releases` | Release history and quality summary |
| `GET` | `/reports/issues/export` | Stream CSV export of issues with filters |

---

## 13. Knowledge Base & Runbooks (`/knowledge`)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/knowledge` | List articles with search & category filtering |
| `POST` | `/knowledge` | Author new article (supports Markdown) |
| `GET` | `/knowledge/:id` | Read article with auto view counter increment |
| `PUT` | `/knowledge/:id` | Update article title, content, or status |
| `DELETE` | `/knowledge/:id` | Delete article |

---

## 14. Billing & Subscription (`/billing`)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/billing/plans` | List available subscription tiers |
| `GET` | `/billing/subscription` | Current plan, real DB usage & payment state |
| `POST` | `/billing/upgrade` | Switch plan and adjust seat/project limits |

---

## 15. Integrations & Webhooks (`/integrations`)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/integrations` | Real integration credential statuses |
| `POST` | `/integrations/webhooks/github` | Webhook receiver with HMAC-SHA256 signature check & issue linking |


