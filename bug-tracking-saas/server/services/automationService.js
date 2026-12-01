const AutomationRule = require('../models/AutomationRule');
const Issue = require('../models/Issue');
const Notification = require('../models/Notification');
const AuditEvent = require('../models/AuditEvent');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const { emitToOrg } = require('../sockets/socketService');

/**
 * Check if an entity matches all conditions of a rule
 */
function matchConditions(entity, conditions = []) {
  if (!conditions || conditions.length === 0) return true;

  return conditions.every((cond) => {
    const actual = entity[cond.field];
    const expected = cond.value;

    switch (cond.operator) {
      case 'equals':
        return String(actual) === String(expected);
      case 'not_equals':
        return String(actual) !== String(expected);
      case 'contains':
        return typeof actual === 'string' && actual.toLowerCase().includes(String(expected).toLowerCase());
      case 'in':
        return Array.isArray(expected) && expected.map(String).includes(String(actual));
      default:
        return false;
    }
  });
}

/**
 * Evaluate and execute active automation rules for a given trigger
 * @param {string} trigger - e.g. 'issue.created', 'issue.status_changed'
 * @param {Object} context - { orgId, projectId, entity, actorId }
 */
async function evaluateRules(trigger, { orgId, projectId, entity, actorId }) {
  try {
    const query = {
      organization: orgId,
      trigger,
      isActive: true,
      $or: [{ project: null }, { project: projectId }],
    };

    const rules = await AutomationRule.find(query);
    if (!rules || rules.length === 0) return;

    for (const rule of rules) {
      if (!matchConditions(entity, rule.conditions)) continue;

      logger.info(`Automation rule matched: "${rule.name}" (${rule._id}) on ${trigger}`);

      // Apply actions to issue if the entity is an issue
      const updates = {};
      const notifications = [];

      for (const action of rule.actions) {
        switch (action.type) {
          case 'assign_to':
            updates.assignee = action.targetValue;
            notifications.push({
              recipient: action.targetValue,
              title: `Assigned by automation rule: ${rule.name}`,
              body: `Issue ${entity.identifier || entity._id} was automatically assigned to you`,
            });
            break;

          case 'set_priority':
            updates.priority = action.targetValue;
            break;

          case 'set_status':
            updates.status = action.targetValue;
            break;

          case 'add_label':
            if (action.targetValue) {
              await Issue.findByIdAndUpdate(entity._id, { $addToSet: { labels: action.targetValue } });
            }
            break;

          case 'notify_user':
            notifications.push({
              recipient: action.targetValue,
              title: `Automation Alert: ${rule.name}`,
              body: `Rule triggered on issue ${entity.identifier || entity.title}`,
            });
            break;
        }
      }

      if (Object.keys(updates).length > 0 && entity._id) {
        await Issue.findByIdAndUpdate(entity._id, updates);
        // Mutate local entity instance so subsequent rules see updated state
        Object.assign(entity, updates);
      }

      // Dispatch notifications if any
      for (const notif of notifications) {
        await Notification.create({
          organization: orgId,
          recipient: notif.recipient,
          actor: actorId || rule.createdBy,
          type: 'issue_assigned',
          title: notif.title,
          body: notif.body,
          link: `/issues/${entity._id}`,
        }).catch(() => {});
        emitToOrg(orgId, 'notification:new', { recipientId: notif.recipient });
      }

      // Update execution stats
      await AutomationRule.findByIdAndUpdate(rule._id, {
        $inc: { executionCount: 1 },
        lastExecutedAt: new Date(),
      });

      // Audit event
      await AuditEvent.create({
        eventId: uuidv4(),
        organization: orgId,
        actor: actorId || rule.createdBy,
        type: 'automation.rule_executed',
        aggregateType: 'AutomationRule',
        aggregateId: rule._id.toString(),
        action: 'execute_rule',
        metadata: { ruleName: rule.name, trigger, entityId: entity._id?.toString() },
      });
    }
  } catch (err) {
    logger.error(`Automation rule execution error: ${err.message}`, { trigger, orgId });
  }
}

module.exports = { evaluateRules };

