# MAAC-AI-Bug-Tracking

All-in-One AI Bug Tracking, QA Management & Software Development SaaS platform (`bug-tracking-saas/`).

## Structure
- `bug-tracking-saas/server` — Express API, MongoDB models, Socket.IO, Automated Testing Lab worker & dual-mode tool runners (`Playwright`, `k6`, `OWASP ZAP`, `Newman`).
- `bug-tracking-saas/client` — React + Vite + Tailwind CSS frontend.

## Quick Start
1. Copy `bug-tracking-saas/server/.env.example` to `bug-tracking-saas/server/.env` and configure MongoDB, JWT secrets, and optional Gemini/SMTP keys.
2. Install dependencies:
   ```bash
   cd bug-tracking-saas/server && npm install
   cd ../client && npm install
   ```
3. Run development servers:
   ```bash
   npm start
   ```
