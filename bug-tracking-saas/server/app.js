const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('express-async-errors');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');
const mongoSanitize = require('express-mongo-sanitize');
const rateLimit = require('express-rate-limit');

const connectDB = require('./config/database');
const errorHandler = require('./middleware/errorHandler');
const logger = require('./utils/logger');

// Ensure all models are registered
require('./models/User');
require('./models/Organization');
require('./models/Membership');
require('./models/Workspace');
require('./models/Project');
require('./models/Label');
require('./models/Issue');
require('./models/IssueComment');
require('./models/IssueHistory');
require('./models/IssueLink');
require('./models/Attachment');
require('./models/Sprint');
require('./models/Workflow');
require('./models/Testing');
require('./models/TestPlan');
require('./models/Release');
require('./models/Notification');
require('./models/AuditEvent');
require('./models/Article');
require('./models/AutomationRule');
require('./models/ProductionError');
require('./models/TestingLab'); // Automated Testing Lab models

// Routes
const authRoutes = require('./routes/auth');
const orgRoutes = require('./routes/organizations');
const projectRoutes = require('./routes/projects');
const issueRoutes = require('./routes/issues');
const sprintRoutes = require('./routes/sprints');
const notificationRoutes = require('./routes/notifications');
const reportRoutes = require('./routes/reports');
const testingRoutes = require('./routes/testing');
const workflowRoutes = require('./routes/workflows');
const releaseRoutes = require('./routes/releases');
const aiRoutes = require('./routes/ai');
const integrationRoutes = require('./routes/integrations');
const knowledgeRoutes = require('./routes/knowledge');
const adminRoutes = require('./routes/admin');
const billingRoutes = require('./routes/billing');
const automationRoutes = require('./routes/automations');
const portalRoutes = require('./routes/portal');
const errorRoutes = require('./routes/errors');
const testingLabRoutes = require('./routes/testingLab');

const app = express();

// Connect to database
connectDB();

// Security headers
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// CORS - allow all origins in development with credentials
const corsOptions = {
  origin: true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Organization-ID', 'X-Request-ID', 'Accept', 'Origin', 'X-Requested-With'],
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Rate limiting
// The app's live pages (Testing Lab job view, dashboards, notifications) poll the API every few
// seconds, so a few hundred requests per 15 min is far too low for one user. Off in local development.
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX) || 3000,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' } },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS' || process.env.NODE_ENV === 'development',
});
app.use('/api/', limiter);

// Stricter limiter for auth
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'production' ? 20 : 500,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Please try again later.' } },
  skip: (req) => req.method === 'OPTIONS',
});
app.use('/api/v1/auth/login', authLimiter);
app.use('/api/v1/auth/register', authLimiter);
app.use('/api/v1/auth/forgot-password', authLimiter);

// Body parsing
app.use(compression());
app.use(express.json({
  limit: '10mb',
  // Webhook signatures (GitHub HMAC) must be checked against the exact bytes received, not re-serialised JSON
  verify: (req, res, buf) => {
    if (req.originalUrl.startsWith('/api/v1/integrations/webhooks/') || req.originalUrl.startsWith('/api/v1/billing/webhook')) req.rawBody = buf.toString('utf8');
  },
}));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Sanitize MongoDB queries
app.use(mongoSanitize());

// Request logging
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan('combined', {
    stream: { write: (message) => logger.info(message.trim()) },
  }));
}

// Add requestId to every request
app.use((req, res, next) => {
  req.id = require('crypto').randomUUID();
  res.setHeader('X-Request-ID', req.id);
  next();
});

// Static files for uploads
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

// Health check
app.get('/health', (req, res) => {
  const mongoose = require('mongoose');
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    version: '1.0.0',
  });
});

// API Routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/organizations', orgRoutes);
app.use('/api/v1/projects', projectRoutes);
app.use('/api/v1/issues', issueRoutes);
app.use('/api/v1/sprints', sprintRoutes);
app.use('/api/v1/testing', testingRoutes);
app.use('/api/v1/workflows', workflowRoutes);
app.use('/api/v1/releases', releaseRoutes);
app.use('/api/v1/ai', aiRoutes);
app.use('/api/v1/integrations', integrationRoutes);
app.use('/api/v1/knowledge', knowledgeRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/billing', billingRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/reports', reportRoutes);
app.use('/api/v1/automations', automationRoutes);
app.use('/api/v1/portal', portalRoutes);
app.use('/api/v1/errors', errorRoutes);
app.use('/api/v1/lab', testingLabRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` },
    requestId: req.id,
  });
});

// Global error handler
app.use(errorHandler);

module.exports = app;
