/**
 * SLA Monitor — runs on a cron schedule to detect breached SLAs
 * and create notifications for affected issues.
 *
 * SLA targets (configurable via env):
 *   - critical: 4 hours
 *   - high:     8 hours
 *   - medium:   24 hours
 *   - low:      72 hours
 */
const Issue = require('../models/Issue');
const Notification = require('../models/Notification');
const AuditEvent = require('../models/AuditEvent');
const Membership = require('../models/Membership');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');

const SLA_HOURS = {
  critical: parseInt(process.env.SLA_CRITICAL_HOURS) || 4,
  high: parseInt(process.env.SLA_HIGH_HOURS) || 8,
  medium: parseInt(process.env.SLA_MEDIUM_HOURS) || 24,
  low: parseInt(process.env.SLA_LOW_HOURS) || 72,
};

const ACTIVE_STATUSES = ['new', 'triaged', 'assigned', 'in_progress', 'in_review', 'investigation'];

async function runSlaMonitor() {
  const startTime = Date.now();
  logger.info('SLA monitor started');

  try {
    const now = new Date();
    let totalBreaches = 0;

    for (const [severity, hours] of Object.entries(SLA_HOURS)) {
      const cutoff = new Date(now.getTime() - hours * 60 * 60 * 1000);

      // Find issues that are open, have this severity, and were created before the cutoff
      const breachedIssues = await Issue.find({
        severity,
        status: { $in: ACTIVE_STATUSES },
        createdAt: { $lt: cutoff },
        slaBreachedAt: { $exists: false }, // Not already flagged
        deletedAt: null,
      })
        .select('_id identifier title organization project assignee severity createdAt')
        .lean();

      if (breachedIssues.length === 0) continue;

      totalBreaches += breachedIssues.length;
      logger.info(`SLA breach detected: ${breachedIssues.length} ${severity} issue(s)`);

      for (const issue of breachedIssues) {
        // Mark the issue as SLA breached
        await Issue.findByIdAndUpdate(issue._id, {
          slaBreachedAt: now,
          slaBreachSeverity: severity,
        });

        // Find org managers and admins to notify
        const managers = await Membership.find({
          organization: issue.organization,
          role: { $in: ['org_owner', 'org_admin', 'project_manager', 'qa_lead'] },
          status: 'active',
        }).select('user').lean();

        const recipientIds = [...new Set([
          ...managers.map((m) => m.user.toString()),
          ...(issue.assignee ? [issue.assignee.toString()] : []),
        ])];

        const ageHours = Math.round((now - new Date(issue.createdAt)) / (1000 * 60 * 60));

        // Create notifications in bulk
        if (recipientIds.length > 0) {
          await Notification.insertMany(
            recipientIds.map((userId) => ({
              organization: issue.organization,
              recipient: userId,
              type: 'sla_breach',
              title: `SLA Breach: ${issue.identifier} (${severity})`,
              body: `"${issue.title.substring(0, 100)}" has been open for ${ageHours}h (SLA: ${hours}h)`,
              link: `/issues/${issue._id}`,
              metadata: { issueId: issue._id, identifier: issue.identifier, severity, ageHours, slaHours: hours },
            })),
            { ordered: false }
          ).catch(() => {}); // Ignore duplicate key errors
        }

        // Audit event
        await AuditEvent.create({
          eventId: uuidv4(),
          organization: issue.organization,
          type: 'issue.sla_breached',
          aggregateType: 'Issue',
          aggregateId: issue._id.toString(),
          action: 'sla_breach',
          metadata: { identifier: issue.identifier, severity, slaHours: hours, ageHours },
        });
      }
    }

    logger.info(`SLA monitor completed in ${Date.now() - startTime}ms. Breaches found: ${totalBreaches}`);
  } catch (err) {
    logger.error(`SLA monitor error: ${err.message}`, { stack: err.stack });
  }
}

module.exports = { runSlaMonitor };

