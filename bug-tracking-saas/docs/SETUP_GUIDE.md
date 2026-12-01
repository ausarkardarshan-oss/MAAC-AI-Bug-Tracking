# MAAC AI SaaS — Setup & Deployment Guide

This guide describes how to configure, run, and deploy the application locally or in production.

---

## 1. System Requirements

- **Node.js**: >= 18.0.0
- **npm**: >= 9.0.0
- **MongoDB**: >= 6.0 running locally or MongoDB Atlas connection URI

---

## 2. Environment Variables

### Backend Configuration (`server/.env`)
```ini
PORT=5000
NODE_ENV=development
MONGODB_URI=mongodb://localhost:27017/maac_bugtracker

# JWT Secrets (Minimum 32 random characters in production)
JWT_ACCESS_SECRET=your_secure_random_access_secret_key
JWT_REFRESH_SECRET=your_secure_random_refresh_secret_key
JWT_ACCESS_EXPIRES=15m
JWT_REFRESH_EXPIRES=7d

# Frontend URL for CORS & redirects
CLIENT_URL=http://localhost:5173

# Optional Email Service (Nodemailer)
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_SECURE=false
EMAIL_USER=your_smtp_user
EMAIL_PASSWORD=your_smtp_app_password
EMAIL_FROM=MAAC AI <noreply@maacai.com>

# Optional OpenAI-Compatible AI Provider
AI_API_KEY=
AI_API_BASE_URL=https://api.openai.com/v1
AI_MODEL=gpt-4o-mini
```

### Frontend Configuration (`client/.env`)
```ini
VITE_API_BASE_URL=http://localhost:5000/api/v1
VITE_SOCKET_URL=http://localhost:5000
VITE_APP_NAME=MAAC AI Bug Tracker
```

---

## 3. Local Installation Steps

```bash
# 1. Clone repository & navigate to workspace
cd "MAAC AI Bug Tracking/bug-tracking-saas"

# 2. Setup Server
cd server
npm install
npm run seed     # Seeds demo database with accounts and issues

# 3. Setup Client
cd ../client
npm install
npm run build    # Validates production build

# 4. Start Development Servers
# Quick Single-Click (Windows):
Double-click `start-dev.bat` in the project root to start both backend and frontend simultaneously.

# Or manually in two terminals:
# Terminal 1 (Backend):
cd server && node server.js

# Terminal 2 (Frontend):
cd client && npm run dev
```

Visit `http://localhost:5173` in your browser.

---

## 4. Production Deployment Recommendations

1. **Reverse Proxy / Ingress**: Run Nginx or Cloudflare in front of the Node.js application pods to terminate TLS 1.3 and buffer slow clients.
2. **Database**: Use a MongoDB Atlas replica set with automated point-in-time recovery (PITR) and disk encryption at rest.
3. **Session Store**: Use Redis for distributed socket scaling if clustering across multiple Express instances.

