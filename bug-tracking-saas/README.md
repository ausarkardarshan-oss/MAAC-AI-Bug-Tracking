# All-in-One AI Bug Tracking, QA Management & Software Development SaaS

> **Enterprise Software Defect Lifecycle Platform**  
> Built with React.js (Vite + Tailwind CSS), Node.js, Express.js, and MongoDB with multi-tenant data isolation, role-based access control, automated defect triage, QA test execution, and gated release management.

---

## 🚀 Key Platform Features

1. **Multi-Tenant Architecture**: Strict organizational isolation (`organization_id` mandatory invariant on every tenant query, negative test validated).
2. **Role-Based Access Control (RBAC)**: Support for 10 roles (Super Admin, Org Owner, Org Admin, Project Manager, Developer, QA Lead, Release Manager, Customer, Viewer, Service Account).
3. **Automated Defect Numbering**: Human-readable sequential identifiers (e.g. `CLOUD-001`, `WEB-002`) generated atomically per project.
4. **Configurable Workflow State Machine**: Validated transitions (`intake` → `new` → `triaged` → `assigned` → `in_progress` → `in_review` → `ready_for_qa` → `verified` → `resolved` → `closed`), with resolution reason required on critical defects.
5. **Interactive Kanban Board**: Drag-and-drop status progression with live REST synchronization.
6. **Agile Sprint & Capacity Management**: Sprints with planning, start, close, backlog carryover, and velocity tracking.
7. **QA & Test Management**: Hierarchical test suites, versioned test cases, test plans, and test runs recording pass/fail/blocked outcomes with evidence.
8. **Release Management & Quality Gates**: Mandatory release gates (QA coverage, zero open critical defects, lead approval) that prevent premature deployment.
9. **AI-Powered Bug Triage Layer**: Categorization, duplicate detection, and root-cause analysis (with graceful fallback when no API key is configured).
10. **Immutable Audit Ledger**: Tamper-proof recording of authentication, state transitions, and administrative actions.
11. **Real-time Synchronization**: Socket.IO authenticated rooms for tenant and issue level live updates.

---

## 🛠️ Technology Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 18, Vite, React Router DOM v6, Tailwind CSS, TanStack React Query v5, Recharts, Lucide Icons, React Hook Form, Zod, Socket.IO Client |
| **Backend** | Node.js, Express.js (Modular Monolith), Mongoose ODM, JWT (Access + Refresh Rotation), bcryptjs, Socket.IO, Multer, Nodemailer, Winston, Helmet, Rate Limiting |
| **Database** | MongoDB (Local / Atlas), Compound unique indexing, text indexing, immutable append-only collections |

---

## 📦 Project Structure

```
bug-tracking-saas/
├── client/                      # React + Vite Frontend
│   ├── src/
│   │   ├── components/         # Layout, common UI, badges, modals
│   │   ├── context/            # AuthContext with token refresh
│   │   ├── layouts/            # AppLayout and AuthLayout
│   │   ├── pages/              # 22 Module Views
│   │   │   ├── admin/          # Platform console & audit logs
│   │   │   ├── auth/           # Login, register, invite accept
│   │   │   ├── billing/        # Plan comparison & subscriptions
│   │   │   ├── issues/         # Defect list, create, detail & QA reproduction
│   │   │   ├── knowledge/      # Runbooks & articles
│   │   │   ├── org/            # Team members, invitations, settings
│   │   │   ├── projects/       # Portfolio, Kanban board, backlog
│   │   │   ├── releases/       # Release gating & deployments
│   │   │   ├── reports/        # Analytics & quality dashboards
│   │   │   ├── testing/        # Test plans, cases, runs & results
│   │   ├── services/           # Axios API client with interceptors
│   └── package.json
│
├── server/                      # Node.js + Express API
│   ├── config/                 # MongoDB database connection
│   ├── controllers/            # Domain controllers (Auth, Issues, Projects, QA, etc.)
│   ├── middleware/             # Auth, RBAC, tenant isolation, file upload, error handling
│   ├── models/                 # Mongoose schemas (User, Org, Issue, TestPlan, Release, etc.)
│   ├── routes/                 # RESTful v1 endpoints
│   ├── sockets/                # Socket.IO authenticated rooms
│   ├── tests/                  # Jest integration & tenant isolation test suite
│   ├── utils/                  # Logger, seed script, API response envelopes
│   ├── app.js                  # Express application setup
│   ├── server.js               # HTTP + Socket.IO server startup
│   └── package.json
│
└── docs/                       # Specifications and manuals (Testing Lab: docs/TESTING_LAB.md)
    ├── API_DOCUMENTATION.md
    ├── DATABASE_SCHEMA.md
    ├── SETUP_GUIDE.md
    └── USER_GUIDE.md
```

---

## ⚡ Quick Start & Development Setup

### 1. Prerequisites
- **Node.js**: v18.0.0 or higher
- **MongoDB**: v6.0 or higher running on `mongodb://localhost:27017`

### 2. Backend Setup
```bash
cd bug-tracking-saas/server
npm install
cp .env.example .env
# Seed database with demo accounts, projects, issues, and test runs:
npm run seed
# Start backend API server (runs on http://localhost:5000):
npm run dev
```

### 3. Frontend Setup
```bash
cd bug-tracking-saas/client
npm install
# Start Vite development server (runs on http://localhost:5173):
npm run dev
```

---

## 🔑 Demo Accounts (Development Seed)

| Role | Email | Password | Organization |
|---|---|---|---|
| **Super Admin** | `admin@maacai.com` | `SuperAdmin@123` | Platform Console |
| **Org Owner** | `owner@maacai.com` | `Password@123` | Acme Software Labs |
| **Project Manager** | `pm@maacai.com` | `Password@123` | Acme Software Labs |
| **Developer** | `developer@maacai.com` | `Demo@123` | Acme Software Labs |
| **QA Lead / Tester** | `qa@maacai.com` | `Password@123` | Acme Software Labs |

---

## 🧪 Running Automated Tests

```bash
cd bug-tracking-saas/server
npm test
```
The test suite validates:
- Password hashing & JWT validation
- **Negative Tenant Isolation**: User A from Org A is strictly forbidden from accessing Org B's resources
- Automated atomic issue numbering (`ALPHA-001`, `ALPHA-002`)
- State machine transition rules & 409 conflicts on illegal jumps
- Release promotion blockers when mandatory quality gates fail

