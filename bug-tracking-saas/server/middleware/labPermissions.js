/**
 * Testing Lab permissions (server-side; never rely on the frontend).
 * Org owners/admins and platform super admins always pass.
 */
const rateLimit = require('express-rate-limit');
const { AppError } = require('../utils/response');

const LAB_PERMS = {
  'lab:view': ['org_owner', 'org_admin', 'project_manager', 'developer', 'qa_lead', 'release_manager', 'viewer'],
  'lab:run': ['org_owner', 'org_admin', 'project_manager', 'developer', 'qa_lead'],
  'lab:bugs': ['org_owner', 'org_admin', 'project_manager', 'developer', 'qa_lead'],
  'lab:assign': ['org_owner', 'org_admin', 'project_manager', 'qa_lead'],
  'lab:report': ['org_owner', 'org_admin', 'project_manager', 'qa_lead'],
  'lab:review': ['org_owner', 'org_admin', 'project_manager', 'qa_lead'],
  'lab:ai': ['org_owner', 'org_admin', 'project_manager', 'qa_lead'],
};

const can = (orgRole, perm) => orgRole === 'super_admin' || (LAB_PERMS[perm] || []).includes(orgRole);

const requireLab = (perm) => (req, res, next) => {
  if (can(req.orgRole, perm)) return next();
  return next(new AppError(`Your role (${req.orgRole || 'none'}) is not allowed to perform this Testing Lab action`, 403, 'FORBIDDEN'));
};

const keyByUser = (req) => `${req.userId || req.ip}`;

/** Starting jobs is expensive (browsers, containers, AI quota). */
const jobStartLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.LAB_JOB_RATE_LIMIT, 10) || (process.env.NODE_ENV === 'test' ? 1000 : 30),
  keyGenerator: keyByUser,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many testing jobs started. Please wait a few minutes.' } },
});

const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 1000 : 20,
  keyGenerator: keyByUser,
  message: { error: { code: 'RATE_LIMITED', message: 'AI request limit reached. Please try again later.' } },
});

/** Manual generate/regenerate of AI bug fix prompts (auto-generation for Lab bugs is not counted). */
const fixPromptLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: parseInt(process.env.LAB_FIX_PROMPT_RATE_LIMIT, 10) || (process.env.NODE_ENV === 'test' ? 1000 : 60),
  keyGenerator: keyByUser,
  message: { error: { code: 'RATE_LIMITED', message: 'Fix prompt generation limit reached. Please try again later.' } },
});

const emailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 1000 : 20,
  keyGenerator: keyByUser,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many report emails. Please try again later.' } },
});

module.exports = { requireLab, can, LAB_PERMS, jobStartLimiter, aiLimiter, emailLimiter, fixPromptLimiter };
