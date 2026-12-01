# MAAC AI SaaS — User Guide

Welcome to **MAAC AI Bug Tracking & QA Management SaaS**. This guide walks team members through the standard defect and quality workflows.

---

## 1. Getting Started

### Login & Organization Switcher
1. Navigate to `/login` and sign in using your work credentials.
2. If your account belongs to multiple organizations, use the **Organization Switcher** in the top navigation bar or sidebar to toggle between workspaces.

---

## 2. Reporting & Triaging Defects

### Filing a New Bug
1. Click **+ Create Issue** from any screen or press the top-bar button.
2. Select the target **Project**.
3. Enter the defect **Title**. The system automatically scans for similar or duplicate existing defects to prevent redundancy.
4. Fill in the **QA Reproduction Details**:
   - **Steps to Reproduce**: Detailed numerical steps.
   - **Expected Result**: What should have occurred.
   - **Actual Result**: The error, stack trace, or incorrect behavior.
5. Set **Severity** (system impact) and **Priority** (scheduling urgency).
6. Upload screenshots, crash logs, or network HAR recordings.
7. Click **Create Issue**. A human-readable identifier (e.g. `CLOUD-001`) is assigned automatically.

### Moving Defects Through the Workflow
On the Issue Detail page (`/issues/:id`):
- Click any permitted **Allowed Transition** button (e.g. `→ in progress`, `→ ready for qa`, `→ verified`).
- If closing a **Critical** defect, you must supply a **Resolution Reason** explaining the root-cause fix and verification build.

---

## 3. QA Testing & Verification

1. **Test Cases Library** (`/test-cases`): Author structured test cases with ordered action steps and expected results.
2. **Test Plans** (`/test-plans`): Group test suites for a targeted environment (e.g. Staging) and assign QA testers.
3. **Test Execution** (`/test-runs`): Run cycles step-by-step and record `Passed`, `Failed`, or `Blocked`. Failed steps allow direct defect creation.

---

## 4. Release Management & Quality Gates

1. Navigate to `/releases`.
2. Inspect the **Mandatory Release Gates**:
   - `QA Verification Passed`
   - `No Open Critical Defects`
   - `Release Lead Sign-off`
3. Click **Evaluate Gates**. If any critical bugs remain unresolved in the project, promotion is automatically blocked.
4. Once all gates pass, authorized release managers can click **Approve Release** and **Deploy to Production**.

