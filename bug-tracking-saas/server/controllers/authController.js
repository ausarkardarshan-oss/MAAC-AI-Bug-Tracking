const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const User = require('../models/User');
const Organization = require('../models/Organization');
const Membership = require('../models/Membership');
const Session = require('../models/Session');
const Invitation = require('../models/Invitation');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse } = require('../utils/response');
const { sendEmail } = require('../services/emailService');
const logger = require('../utils/logger');

const generateTokens = (userId) => {
  const accessToken = jwt.sign({ userId }, process.env.JWT_ACCESS_SECRET, {
    expiresIn: process.env.JWT_ACCESS_EXPIRES || '15m',
  });
  const refreshToken = jwt.sign({ userId }, process.env.JWT_REFRESH_SECRET, {
    expiresIn: process.env.JWT_REFRESH_EXPIRES || '7d',
  });
  return { accessToken, refreshToken };
};

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

// POST /api/v1/auth/register
exports.register = async (req, res) => {
  const { email, password, firstName, lastName, organizationName } = req.body;

  if (!email || !password || !firstName || !lastName) {
    throw new AppError('Email, password, first name and last name are required', 400, 'VALIDATION_ERROR', [
      !email && { field: 'email', reason: 'required' },
      !password && { field: 'password', reason: 'required' },
      !firstName && { field: 'firstName', reason: 'required' },
      !lastName && { field: 'lastName', reason: 'required' },
    ].filter(Boolean));
  }

  const existingUser = await User.findOne({ email: email.toLowerCase() });
  if (existingUser) {
    throw new AppError('Email already registered', 409, 'DUPLICATE_EMAIL', [{ field: 'email', reason: 'already_exists' }]);
  }

  const user = await User.create({ email, password, firstName, lastName });

  // Create a default organization if name provided
  let organization = null;
  if (organizationName) {
    const slug = organizationName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const existingSlug = await Organization.findOne({ slug });
    const finalSlug = existingSlug ? `${slug}-${Date.now()}` : slug;

    organization = await Organization.create({
      name: organizationName,
      slug: finalSlug,
      owner: user._id,
      plan: 'free',
    });

    await Membership.create({
      organization: organization._id,
      user: user._id,
      role: 'org_owner',
      invitedBy: user._id,
    });
  }

  const { accessToken, refreshToken } = generateTokens(user._id);

  // Create session
  const refreshExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await Session.create({
    user: user._id,
    refreshTokenHash: hashToken(refreshToken),
    ipAddress: req.ip,
    deviceInfo: { userAgent: req.headers['user-agent'] },
    expiresAt: refreshExpires,
  });

  // Audit
  await AuditEvent.create({
    eventId: uuidv4(),
    actor: user._id,
    actorEmail: user.email,
    type: 'user.registered',
    aggregateType: 'User',
    aggregateId: user._id.toString(),
    action: 'register',
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  logger.info(`New user registered: ${user.email}`);

  return successResponse(res, {
    user: {
      _id: user._id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      displayName: user.displayName,
      role: user.role,
    },
    organization,
    accessToken,
    refreshToken,
  }, 201);
};

// POST /api/v1/auth/login
exports.login = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    throw new AppError('Email and password required', 400, 'VALIDATION_ERROR');
  }

  const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
  if (!user || !(await user.comparePassword(password))) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  if (!user.isActive) {
    throw new AppError('Account is deactivated. Contact your administrator.', 401, 'ACCOUNT_DEACTIVATED');
  }

  const { accessToken, refreshToken } = generateTokens(user._id);

  const refreshExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await Session.create({
    user: user._id,
    refreshTokenHash: hashToken(refreshToken),
    ipAddress: req.ip,
    deviceInfo: { userAgent: req.headers['user-agent'] },
    expiresAt: refreshExpires,
  });

  user.lastLoginAt = new Date();
  user.lastLoginIp = req.ip;
  await user.save({ validateBeforeSave: false });

  await AuditEvent.create({
    eventId: uuidv4(),
    actor: user._id,
    actorEmail: user.email,
    type: 'user.login',
    aggregateType: 'User',
    aggregateId: user._id.toString(),
    action: 'login',
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  // Get user's organizations
  const memberships = await Membership.find({ user: user._id, status: 'active' })
    .populate('organization', 'name slug logo plan')
    .lean();

  return successResponse(res, {
    user: {
      _id: user._id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      displayName: user.displayName,
      role: user.role,
      avatar: user.avatar,
      lastLoginAt: user.lastLoginAt,
    },
    organizations: memberships.map((m) => ({
      ...m.organization,
      memberRole: m.role,
    })),
    accessToken,
    refreshToken,
  });
};

// POST /api/v1/auth/logout
exports.logout = async (req, res) => {
  const refreshToken = req.body.refreshToken;
  if (refreshToken) {
    await Session.updateOne(
      { refreshTokenHash: hashToken(refreshToken), user: req.userId },
      { isActive: false, revokedAt: new Date(), revokedReason: 'logout' }
    );
  }
  return successResponse(res, { message: 'Logged out successfully' });
};

// POST /api/v1/auth/refresh
exports.refreshToken = async (req, res) => {
  const { refreshToken } = req.body;
  if (!refreshToken) throw new AppError('Refresh token required', 400, 'VALIDATION_ERROR');

  const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
  const tokenHash = hashToken(refreshToken);

  const session = await Session.findOne({
    user: decoded.userId,
    refreshTokenHash: tokenHash,
    isActive: true,
  });

  if (!session || session.expiresAt < new Date()) {
    throw new AppError('Invalid or expired refresh token', 401, 'TOKEN_INVALID');
  }

  const user = await User.findById(decoded.userId);
  if (!user || !user.isActive) throw new AppError('User not found', 401, 'UNAUTHORIZED');

  const { accessToken, refreshToken: newRefreshToken } = generateTokens(user._id);

  // Rotate refresh token
  const newRefreshExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  session.refreshTokenHash = hashToken(newRefreshToken);
  session.expiresAt = newRefreshExpires;
  session.lastUsedAt = new Date();
  await session.save();

  return successResponse(res, { accessToken, refreshToken: newRefreshToken });
};

// GET /api/v1/auth/me
exports.getMe = async (req, res) => {
  const user = await User.findById(req.userId);
  const memberships = await Membership.find({ user: req.userId, status: 'active' })
    .populate('organization', 'name slug logo plan isActive')
    .lean();

  return successResponse(res, {
    user,
    organizations: memberships.map((m) => ({
      ...m.organization,
      memberRole: m.role,
    })),
  });
};

// PATCH /api/v1/auth/me
exports.updateMe = async (req, res) => {
  const allowedFields = ['firstName', 'lastName', 'displayName', 'avatar', 'timezone', 'locale', 'notificationPreferences'];
  const updates = {};
  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) updates[field] = req.body[field];
  });

  const user = await User.findByIdAndUpdate(req.userId, updates, { new: true, runValidators: true });
  return successResponse(res, { user });
};

// POST /api/v1/auth/forgot-password
exports.forgotPassword = async (req, res) => {
  const { email } = req.body;
  const user = await User.findOne({ email: email?.toLowerCase() });

  // Don't reveal if email exists
  if (!user) {
    return successResponse(res, { message: 'If that email is registered, a reset link has been sent.' });
  }

  const resetToken = user.createPasswordResetToken();
  await user.save({ validateBeforeSave: false });

  const resetUrl = `${process.env.CLIENT_URL}/reset-password/${resetToken}`;

  try {
    await sendEmail({
      to: user.email,
      subject: 'Password Reset Request - MAAC AI',
      text: `Reset your password: ${resetUrl}. This link expires in 1 hour.`,
      html: `<p>Hi ${user.firstName},</p><p>Click <a href="${resetUrl}">here</a> to reset your password. This link expires in 1 hour.</p>`,
    });
  } catch (err) {
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    await user.save({ validateBeforeSave: false });
    throw new AppError('Error sending email. Please try again.', 500, 'EMAIL_ERROR');
  }

  return successResponse(res, { message: 'If that email is registered, a reset link has been sent.' });
};

// POST /api/v1/auth/reset-password
exports.resetPassword = async (req, res) => {
  const { token, password } = req.body;
  if (!token || !password) throw new AppError('Token and password required', 400, 'VALIDATION_ERROR');
  if (password.length < 8) throw new AppError('Password must be at least 8 characters', 400, 'VALIDATION_ERROR');

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const user = await User.findOne({
    passwordResetToken: tokenHash,
    passwordResetExpires: { $gt: Date.now() },
  }).select('+passwordResetToken +passwordResetExpires');

  if (!user) throw new AppError('Invalid or expired reset token', 400, 'TOKEN_INVALID');

  user.password = password;
  user.passwordResetToken = undefined;
  user.passwordResetExpires = undefined;
  await user.save();

  // Revoke all sessions
  await Session.updateMany({ user: user._id, isActive: true }, { isActive: false, revokedReason: 'password_reset' });

  await AuditEvent.create({
    eventId: uuidv4(),
    actor: user._id,
    actorEmail: user.email,
    type: 'user.password_reset',
    aggregateType: 'User',
    aggregateId: user._id.toString(),
    action: 'reset_password',
  });

  return successResponse(res, { message: 'Password reset successfully. Please log in.' });
};

// GET /api/v1/auth/me/sessions
exports.getMySessions = async (req, res) => {
  const sessions = await Session.find({ user: req.userId, isActive: true }).sort({ lastUsedAt: -1 });
  return successResponse(res, { sessions });
};

// POST /api/v1/auth/me/sessions/:id/revoke
exports.revokeSession = async (req, res) => {
  await Session.updateOne(
    { _id: req.params.id, user: req.userId },
    { isActive: false, revokedAt: new Date(), revokedReason: 'manual_revoke' }
  );
  return successResponse(res, { message: 'Session revoked' });
};

// POST /api/v1/auth/change-password
exports.changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) {
    throw new AppError('Current password and new password are required', 400, 'VALIDATION_ERROR');
  }
  if (newPassword.length < 8) {
    throw new AppError('New password must be at least 8 characters', 400, 'VALIDATION_ERROR');
  }

  const user = await User.findById(req.userId).select('+password');
  if (!user || !(await user.comparePassword(currentPassword))) {
    throw new AppError('Current password is incorrect', 400, 'INVALID_PASSWORD');
  }

  user.password = newPassword;
  await user.save();

  await AuditEvent.create({
    eventId: uuidv4(),
    actor: user._id,
    actorEmail: user.email,
    type: 'user.password_change',
    aggregateType: 'User',
    aggregateId: user._id.toString(),
    action: 'change_password',
  });

  return successResponse(res, { message: 'Password changed successfully' });
};

