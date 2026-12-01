# MAAC AI SaaS — Database Schema Reference

Database: **MongoDB**  
Object Document Mapper: **Mongoose v8**

Every customer-owned collection enforces tenant isolation via an indexed `organization` reference.

---

## Entity Relationship Overview

```
Organization (Tenant)
  ├── Membership (User + Role)
  ├── Workspace
  │     └── Project
  │           ├── Issue (Bugs, Tasks, Epics)
  │           │     ├── IssueComment (Internal/Public)
  │           │     ├── IssueHistory (Change Ledger)
  │           │     ├── IssueLink (Blocks/Duplicates)
  │           │     └── Attachment (Evidence files)
  │           ├── Sprint (Agile cycles)
  │           ├── TestSuite
  │           │     └── TestCase (Versioned steps)
  │           ├── TestPlan
  │           │     └── TestRun -> TestResult
  │           └── Release (Gates + Approvals)
  └── AuditEvent (Append-only immutable record)
```

---

## Collection Details

### 1. `users`
- `_id`: ObjectId
- `email`: String (Unique, Lowercase, Indexed)
- `password`: String (bcrypt hash, min length 8)
- `firstName`, `lastName`, `displayName`: String
- `role`: Enum (`super_admin`, `user`)
- `isActive`: Boolean (Default: true)
- `notificationPreferences`: Object (email, inApp, digest)
- `timestamps`: true

### 2. `organizations`
- `_id`: ObjectId
- `name`: String
- `slug`: String (Unique, Lowercase, URL-safe)
- `owner`: Ref -> `User`
- `plan`: Enum (`free`, `team`, `business`, `enterprise`)
- `seatLimit`, `projectLimit`, `storageLimit`: Number
- `settings`: Object (MFA requirements, allowed domains, session timeout)

### 3. `issues`
- `_id`: ObjectId
- `organization`: Ref -> `Organization` (Indexed)
- `project`: Ref -> `Project` (Indexed)
- `number`: Number (Sequential per project)
- `identifier`: String (e.g. `CLOUD-001`, Indexed)
- `type`: Enum (`bug`, `task`, `feature`, `improvement`, `security`, `technical_debt`)
- `title`: String (Text indexed)
- `description`: String (Text indexed)
- `stepsToReproduce`, `expectedResult`, `actualResult`: String
- `severity`: Enum (`critical`, `high`, `medium`, `low`, `informational`)
- `priority`: Enum (`urgent`, `high`, `medium`, `low`, `none`)
- `status`: Enum (`intake`, `new`, `triaged`, `assigned`, `in_progress`, `in_review`, `ready_for_qa`, `verified`, `resolved`, `closed`, `reopened`, `investigation`)
- `assignee`: Ref -> `User`
- `reporter`: Ref -> `User`
- `isConfidential`: Boolean
- `isCustomerVisible`: Boolean
- `version`: Number (Optimistic concurrency counter)
- **Compound Unique Index**: `{ organization: 1, project: 1, number: 1 }`

### 4. `test_cases`
- `_id`: ObjectId
- `organization`: Ref -> `Organization`
- `project`: Ref -> `Project`
- `suite`: Ref -> `TestSuite`
- `title`: String
- `priority`: Enum (`critical`, `high`, `medium`, `low`)
- `currentVersion`: Number (Snapshotted on test execution)
- `steps`: Array of `{ order, action, expectedResult }`

### 5. `releases`
- `_id`: ObjectId
- `organization`: Ref -> `Organization`
- `project`: Ref -> `Project`
- `name`, `version`: String
- `status`: Enum (`draft`, `planning`, `ready_for_qa`, `qa_in_progress`, `ready_for_release`, `approved`, `deployed`, `rolled_back`)
- `gates`: Array of `{ name, type, isMandatory, status, evaluatedAt, notes }`
- `approvals`: Array of `{ approver, status, comment, decidedAt }`

### 6. `audit_events` (Append-Only)
- `_id`: ObjectId
- `eventId`: UUID (Unique)
- `organization`: Ref -> `Organization`
- `actor`: Ref -> `User`
- `actorEmail`: String
- `type`: String (e.g. `issue.transitioned`, `release.approved`)
- `aggregateType`: String
- `aggregateId`: String
- `occurredAt`: Date
- *Mongoose middleware strictly prevents mutation on existing records.*

