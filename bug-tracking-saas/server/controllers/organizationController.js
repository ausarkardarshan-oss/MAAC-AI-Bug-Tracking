const { v4: uuidv4 } = require('uuid');
const Organization = require('../models/Organization');
const Membership = require('../models/Membership');
const Invitation = require('../models/Invitation');
const User = require('../models/User');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse, paginationMeta } = require('../utils/response');
const { sendInvitationEmail } = require('../services/emailService');

// POST /api/v1/organizations
exports.createOrganization = async (req, res) => {
  const { name, slug, description, website } = req.body;
  if (!name) throw new AppError('Organization name required', 400, 'VALIDATION_ERROR');

  const finalSlug = (slug || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const existing = await Organization.findOne({ slug: finalSlug });
  if (existing) throw new AppError('Slug already taken', 409, 'DUPLICATE_SLUG', [{ field: 'slug', reason: 'already_exists' }]);

  const org = await Organization.create({
    name,
    slug: finalSlug,
    description,
    website,
    owner: req.userId,
  });

  await Membership.create({
    organization: org._id,
    user: req.userId,
    role: 'org_owner',
    invitedBy: req.userId,
  });

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: org._id,
    actor: req.userId,
    type: 'organization.created',
    aggregateType: 'Organization',
    aggregateId: org._id.toString(),
    action: 'create',
    ipAddress: req.ip,
  });

  return successResponse(res, { organization: org }, 201);
};

// GET /api/v1/organizations
exports.getOrganizations = async (req, res) => {
  const memberships = await Membership.find({ user: req.userId, status: 'active' })
    .populate('organization')
    .lean();

  const organizations = memberships
    .filter((m) => m.organization?.isActive)
    .map((m) => ({ ...m.organization, memberRole: m.role }));

  return successResponse(res, { organizations });
};

// GET /api/v1/organizations/:id
exports.getOrganization = async (req, res) => {
  const org = await Organization.findById(req.params.id).populate('owner', 'firstName lastName email');
  if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');

  const membership = await Membership.findOne({ organization: org._id, user: req.userId, status: 'active' });
  if (!membership && req.user.role !== 'super_admin') throw new AppError('Access denied', 403, 'FORBIDDEN');

  return successResponse(res, { organization: org, memberRole: membership?.role });
};

// PUT /api/v1/organizations/:id
exports.updateOrganization = async (req, res) => {
  const org = await Organization.findById(req.params.id);
  if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');

  const membership = await Membership.findOne({ organization: org._id, user: req.userId, status: 'active' });
  if (!membership || !['org_owner', 'org_admin'].includes(membership.role)) {
    throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');
  }

  const allowedFields = ['name', 'description', 'website', 'logo', 'settings'];
  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) org[field] = req.body[field];
  });

  await org.save();

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: org._id,
    actor: req.userId,
    type: 'organization.updated',
    aggregateType: 'Organization',
    aggregateId: org._id.toString(),
    action: 'update',
  });

  return successResponse(res, { organization: org });
};

// GET /api/v1/organizations/:id/members
exports.getMembers = async (req, res) => {
  const { page = 1, limit = 20, search, role } = req.query;
  const orgId = req.params.id;

  const membership = await Membership.findOne({ organization: orgId, user: req.userId, status: 'active' });
  if (!membership && req.user.role !== 'super_admin') throw new AppError('Access denied', 403, 'FORBIDDEN');

  const query = { organization: orgId, status: 'active' };
  if (role) query.role = role;

  const members = await Membership.find(query)
    .populate({
      path: 'user',
      select: 'firstName lastName email displayName avatar lastLoginAt',
      match: search ? { $or: [
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
      ]} : {},
    })
    .skip((page - 1) * limit)
    .limit(parseInt(limit))
    .lean();

  const filtered = members.filter((m) => m.user);
  const total = await Membership.countDocuments(query);

  return successResponse(res, { members: filtered }, 200, paginationMeta(total, page, limit));
};

// POST /api/v1/organizations/:id/invitations
exports.inviteMember = async (req, res) => {
  const { email, role, message } = req.body;
  const orgId = req.params.id;

  const org = await Organization.findById(orgId);
  if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');

  const membership = await Membership.findOne({ organization: orgId, user: req.userId, status: 'active' });
  if (!membership || !['org_owner', 'org_admin'].includes(membership.role)) {
    throw new AppError('Insufficient permissions to invite members', 403, 'FORBIDDEN');
  }

  // --- Plan seat limit enforcement ---
  // Pending (unexpired) invitations reserve a seat too, otherwise an org at the limit could send any number of invites
  const [activeSeats, pendingInvites] = await Promise.all([
    Membership.countDocuments({ organization: orgId, status: 'active' }),
    Invitation.countDocuments({ organization: orgId, status: 'pending', expiresAt: { $gt: new Date() } }),
  ]);
  const currentSeats = activeSeats + pendingInvites;
  const seatLimit = org.seatLimit || 5; // Default to free plan limit
  if (currentSeats >= seatLimit) {
    throw new AppError(
      `Seat limit reached (${activeSeats} members + ${pendingInvites} pending invitation(s) of ${seatLimit}). Upgrade your plan or revoke an invitation to invite more members.`,
      402,
      'SEAT_LIMIT_REACHED',
      [{ field: 'seats', reason: `Plan allows ${seatLimit} seats, currently using ${activeSeats} and ${pendingInvites} reserved by invitations` }]
    );
  }

  // Check if already a member
  const existingUser = await User.findOne({ email: email.toLowerCase() });
  if (existingUser) {
    const existingMembership = await Membership.findOne({ organization: orgId, user: existingUser._id, status: 'active' });
    if (existingMembership) throw new AppError('User is already a member', 409, 'ALREADY_MEMBER');
  }

  // Check for pending invitation
  const existingInvite = await Invitation.findOne({ organization: orgId, email: email.toLowerCase(), status: 'pending' });
  if (existingInvite) throw new AppError('Invitation already sent to this email', 409, 'DUPLICATE_INVITATION');

  const { rawToken, hash } = Invitation.generateToken();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const invitation = await Invitation.create({
    organization: orgId,
    email: email.toLowerCase(),
    role: role || 'developer',
    token: rawToken,
    tokenHash: hash,
    invitedBy: req.userId,
    expiresAt,
    message,
  });

  const inviter = await User.findById(req.userId);
  const clientBase = process.env.CLIENT_URL || 'http://localhost:5173';
  const acceptUrl = `${clientBase}/accept-invite/${rawToken}`;

  const emailResult = await sendInvitationEmail({
    to: email,
    inviterName: inviter.fullName || inviter.firstName,
    orgName: org.name,
    role: role || 'developer',
    acceptUrl,
    message,
  });

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: orgId,
    actor: req.userId,
    type: 'invitation.sent',
    aggregateType: 'Invitation',
    aggregateId: invitation._id.toString(),
    action: 'invite',
    metadata: { email, role, emailSent: !emailResult?.skipped },
  });

  return successResponse(
    res,
    {
      invitation: { ...invitation.toJSON(), token: rawToken },
      emailSent: !emailResult?.skipped,
      acceptUrl,
    },
    201
  );
};

// POST /api/v1/auth/accept-invite/:token
exports.acceptInvitation = async (req, res) => {
  const { token } = req.params;

  const invitation = await Invitation.findOne({ token, status: 'pending' });
  if (!invitation) throw new AppError('Invalid or expired invitation', 400, 'INVALID_INVITATION');
  if (invitation.expiresAt < new Date()) {
    invitation.status = 'expired';
    await invitation.save();
    throw new AppError('Invitation has expired', 400, 'INVITATION_EXPIRED');
  }

  // Create membership
  let membership = await Membership.findOne({ organization: invitation.organization, user: req.userId });
  if (membership && membership.status === 'active') {
    throw new AppError('Already a member of this organization', 409, 'ALREADY_MEMBER');
  }

  // Seat limit is re-checked at acceptance (the plan may have been downgraded since the invite was sent)
  const seatOrg = await Organization.findById(invitation.organization).select('seatLimit').lean();
  const seatsNow = await Membership.countDocuments({ organization: invitation.organization, status: 'active' });
  if (seatOrg && seatsNow >= (seatOrg.seatLimit || 5)) {
    throw new AppError(`This organization has no free seats (${seatsNow}/${seatOrg.seatLimit || 5}). Ask an admin to upgrade the plan.`, 402, 'SEAT_LIMIT_REACHED');
  }

  if (membership) {
    membership.status = 'active';
    membership.role = invitation.role;
    await membership.save();
  } else {
    membership = await Membership.create({
      organization: invitation.organization,
      user: req.userId,
      role: invitation.role,
      invitedBy: invitation.invitedBy,
    });
  }

  invitation.status = 'accepted';
  invitation.acceptedAt = new Date();
  invitation.acceptedBy = req.userId;
  await invitation.save();
  require('./billingController').syncSeats(invitation.organization); // per-seat Stripe quantity (best effort, not awaited)

  const [org, acceptingUser] = await Promise.all([
    Organization.findById(invitation.organization),
    User.findById(req.userId).select('firstName lastName email'),
  ]);

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: invitation.organization,
    actor: req.userId,
    type: 'invitation.accepted',
    aggregateType: 'Invitation',
    aggregateId: invitation._id.toString(),
    action: 'accept',
    metadata: { email: acceptingUser?.email, role: invitation.role },
  });

  return successResponse(res, { organization: org, membership, role: invitation.role });
};

// GET /api/v1/organizations/:id/invitations
exports.getInvitations = async (req, res) => {
  const orgId = req.params.id;
  const membership = await Membership.findOne({ organization: orgId, user: req.userId, status: 'active' });
  if (!membership || !['org_owner', 'org_admin'].includes(membership.role)) {
    throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');
  }

  const invitations = await Invitation.find({ organization: orgId })
    .populate('invitedBy', 'firstName lastName email')
    .sort({ createdAt: -1 })
    .lean();

  return successResponse(res, { invitations });
};

// DELETE /api/v1/organizations/:id/invitations/:inviteId
exports.cancelInvitation = async (req, res) => {
  const { id: orgId, inviteId } = req.params;
  const membership = await Membership.findOne({ organization: orgId, user: req.userId, status: 'active' });
  if (!membership || !['org_owner', 'org_admin'].includes(membership.role)) {
    throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');
  }

  const invitation = await Invitation.findOneAndUpdate(
    { _id: inviteId, organization: orgId, status: 'pending' },
    { status: 'cancelled' },
    { new: true }
  );
  if (!invitation) throw new AppError('Pending invitation not found', 404, 'NOT_FOUND');

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: orgId,
    actor: req.userId,
    type: 'invitation.cancelled',
    aggregateType: 'Invitation',
    aggregateId: invitation._id.toString(),
    action: 'cancel',
    metadata: { email: invitation.email },
  });

  return successResponse(res, { invitation });
};

// PATCH /api/v1/organizations/:id/members/:userId
exports.updateMemberRole = async (req, res) => {
  const { orgId, userId } = req.params;
  const { role } = req.body;

  const actorMembership = await Membership.findOne({ organization: orgId, user: req.userId, status: 'active' });
  if (!actorMembership || !['org_owner', 'org_admin'].includes(actorMembership.role)) {
    throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');
  }

  if (role === 'org_owner') throw new AppError('Cannot directly assign org_owner role. Use ownership transfer.', 400, 'INVALID_OPERATION');

  const targetMembership = await Membership.findOneAndUpdate(
    { organization: orgId, user: userId, status: 'active' },
    { role },
    { new: true }
  ).populate('user', 'firstName lastName email');

  if (!targetMembership) throw new AppError('Member not found', 404, 'NOT_FOUND');

  await AuditEvent.create({
    eventId: uuidv4(),
    organization: orgId,
    actor: req.userId,
    type: 'member.role_changed',
    aggregateType: 'Membership',
    aggregateId: targetMembership._id.toString(),
    action: 'update_role',
    metadata: { targetUserId: userId, newRole: role },
  });

  return successResponse(res, { membership: targetMembership });
};

// DELETE /api/v1/organizations/:id/members/:userId
exports.removeMember = async (req, res) => {
  const orgId = req.params.id;
  const { userId } = req.params;

  const actorMembership = await Membership.findOne({ organization: orgId, user: req.userId, status: 'active' });
  if (!actorMembership || !['org_owner', 'org_admin'].includes(actorMembership.role)) {
    throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');
  }

  const targetMembership = await Membership.findOne({ organization: orgId, user: userId });
  if (!targetMembership) throw new AppError('Member not found', 404, 'NOT_FOUND');
  if (targetMembership.role === 'org_owner') throw new AppError('Cannot remove organization owner', 400, 'CANNOT_REMOVE_OWNER');

  targetMembership.status = 'deactivated';
  targetMembership.deactivatedAt = new Date();
  targetMembership.deactivatedBy = req.userId;
  await targetMembership.save();
  require('./billingController').syncSeats(orgId); // per-seat Stripe quantity (best effort, not awaited)

  return successResponse(res, { message: 'Member removed successfully' });
};

