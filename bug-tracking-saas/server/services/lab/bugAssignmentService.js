/**
 * Developer assignment for Testing Lab bugs (works on the existing Issue model).
 *
 * Project membership: this codebase scopes projects to an organization (there is no per-project member
 * list), so "project member" = active org member with an assignable role on an active project of that org.
 * Viewers and service accounts can never be assigned.
 *
 * Recommendations are computed from real data only:
 *   workload   = open issues currently assigned to the person (org-wide)
 *   experience = resolved/closed issues in THIS project whose Testing-Lab category matches the bug's category
 *   score      = 3·experience − workload (+1 for the developer role); ties → lower workload
 */
const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');
const Issue = require('../../models/Issue');
const Membership = require('../../models/Membership');
const IssueHistory = require('../../models/IssueHistory');
const AuditEvent = require('../../models/AuditEvent');
const Notification = require('../../models/Notification');
const { AppError } = require('../../utils/response');

const ASSIGNABLE_ROLES = ['developer', 'qa_lead', 'project_manager', 'org_admin', 'org_owner'];
const OPEN = ['new', 'triaged', 'assigned', 'in_progress', 'in_review', 'ready_for_qa', 'reopened', 'investigation'];
const DONE = ['resolved', 'closed', 'verified'];

const assignableMembers = async (orgId) => {
  const ms = await Membership.find({ organization: orgId, status: 'active', role: { $in: ASSIGNABLE_ROLES } })
    .populate('user', 'firstName lastName email isActive avatar').lean();
  return ms.filter((m) => m.user && m.user.isActive !== false);
};

/** Throws unless userId may be assigned bugs in this org/project. */
const validateAssignee = async (orgId, userId) => {
  if (!mongoose.Types.ObjectId.isValid(String(userId))) throw new AppError('Invalid assignee', 400, 'INVALID_ASSIGNEE');
  const m = await Membership.findOne({ organization: orgId, user: userId, status: 'active' }).lean();
  if (!m) throw new AppError('Assignee is not an active member of this organization/project', 400, 'INVALID_ASSIGNEE');
  if (!ASSIGNABLE_ROLES.includes(m.role)) throw new AppError(`Users with role "${m.role}" cannot be assigned bugs`, 400, 'INVALID_ASSIGNEE');
  return m;
};

const recommendAssignees = async ({ orgId, projectId, category }) => {
  const members = await assignableMembers(orgId);
  if (!members.length) return [];
  const ids = members.map((m) => m.user._id);
  const orgOid = new mongoose.Types.ObjectId(String(orgId));
  const [workload, experience] = await Promise.all([
    Issue.aggregate([{ $match: { organization: orgOid, assignee: { $in: ids }, status: { $in: OPEN }, deletedAt: null } }, { $group: { _id: '$assignee', n: { $sum: 1 } } }]),
    category
      ? Issue.aggregate([{ $match: { organization: orgOid, project: new mongoose.Types.ObjectId(String(projectId)), assignee: { $in: ids }, status: { $in: DONE }, deletedAt: null,
          description: { $regex: `\\*\\*Category:\\*\\* ${String(category).replace(/[^A-Za-z ]/g, '')}\\b` } } }, { $group: { _id: '$assignee', n: { $sum: 1 } } }])
      : [],
  ]);
  const wl = Object.fromEntries(workload.map((w) => [String(w._id), w.n]));
  const ex = Object.fromEntries(experience.map((w) => [String(w._id), w.n]));
  return members.map((m) => {
    const id = String(m.user._id);
    const w = wl[id] || 0;
    const e = ex[id] || 0;
    const score = 3 * e - w + (m.role === 'developer' ? 1 : 0);
    return {
      user: { _id: m.user._id, firstName: m.user.firstName, lastName: m.user.lastName, email: m.user.email, avatar: m.user.avatar },
      role: m.role, openWorkload: w, categoryExperience: e, score,
      reason: `${e} resolved ${category || ''} issue(s) in this project; ${w} open assigned issue(s)`.replace(/\s+/g, ' '),
    };
  }).sort((a, b) => b.score - a.score || a.openWorkload - b.openWorkload);
};

/**
 * Assign (or reassign) an issue. Refuses to overwrite an existing different assignee unless confirmOverwrite.
 */
const assignIssue = async ({ orgId, issueId, assigneeId, actorId, confirmOverwrite = false, emit = () => {} }) => {
  const issue = await Issue.findOne({ _id: issueId, organization: orgId, deletedAt: null });
  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');
  await validateAssignee(orgId, assigneeId);
  const prev = issue.assignee ? String(issue.assignee) : null;
  if (prev === String(assigneeId)) return { issue, changed: false };
  if (prev && !confirmOverwrite) {
    throw new AppError('This bug is already assigned to someone else. Confirm to reassign it.', 409, 'ASSIGNMENT_CONFLICT', [{ currentAssignee: prev }]);
  }
  const prevStatus = issue.status;
  issue.assignee = assigneeId;
  if (['intake', 'new', 'triaged'].includes(issue.status)) issue.status = 'assigned';
  issue.version = (issue.version || 1) + 1;
  await issue.save();
  const changes = [{ field: 'assignee', oldValue: prev, newValue: String(assigneeId) }];
  if (prevStatus !== issue.status) changes.push({ field: 'status', oldValue: prevStatus, newValue: issue.status });
  await IssueHistory.create({ organization: orgId, issue: issue._id, actor: actorId, action: 'assigned', changes, metadata: { source: 'testing_lab' } });
  await AuditEvent.create({ eventId: uuidv4(), organization: orgId, actor: actorId, type: 'issue.assigned', aggregateType: 'Issue', aggregateId: issue._id.toString(), action: 'assign', changes, metadata: { source: 'testing_lab', reassigned: Boolean(prev) } });
  if (String(assigneeId) !== String(actorId)) {
    const n = await Notification.create({
      organization: orgId, recipient: assigneeId, actor: actorId, type: 'issue_assigned', title: `You've been assigned ${issue.identifier}`,
      body: issue.title.slice(0, 2000), link: `/issues/${issue._id}`, metadata: { issueId: issue._id, identifier: issue.identifier, source: 'automated_testing' },
    });
    emit(String(assigneeId), { notificationId: n._id, title: n.title, link: n.link });
  }
  if (prev && prev !== String(assigneeId)) {
    await Notification.create({ organization: orgId, recipient: prev, actor: actorId, type: 'issue_unassigned', title: `${issue.identifier} was reassigned`, body: issue.title.slice(0, 2000), link: `/issues/${issue._id}` }).catch(() => {});
  }
  return { issue, changed: true };
};

module.exports = { assignableMembers, validateAssignee, recommendAssignees, assignIssue, ASSIGNABLE_ROLES };
