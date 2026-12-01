/**
 * Notification Worker
 * Processes notification delivery side-effects: email dispatch for important events.
 * Uses a simple in-process event queue with retry logic.
 *
 * In production this should be replaced with a proper queue (BullMQ/Redis),
 * but this provides working async email dispatch without external infrastructure.
 */
const logger = require('../utils/logger');
const { sendEmail } = require('../services/emailService');
const User = require('../models/User');
const Notification = require('../models/Notification');

// In-memory job queue (simple, no persistence)
const queue = [];
let processing = false;

const EMAIL_TYPES_TO_SEND = ['issue_assigned', 'sla_breach', 'release_approved', 'issue_mentioned'];

/**
 * Enqueue a notification for async email processing
 * @param {Object} notification - Mongoose Notification document (plain or lean)
 */
function enqueueNotificationEmail(notification) {
  if (!EMAIL_TYPES_TO_SEND.includes(notification.type)) return;
  queue.push({ notification, attempts: 0, addedAt: Date.now() });
  if (!processing) processQueue();
}

async function processQueue() {
  if (queue.length === 0) { processing = false; return; }
  processing = true;

  const job = queue.shift();
  const { notification, attempts } = job;

  try {
    const recipient = await User.findById(notification.recipient).select('email firstName lastName notificationPreferences').lean();
    if (!recipient) { scheduleNext(); return; }

    // Respect user notification preferences
    const prefs = recipient.notificationPreferences || {};
    if (prefs.emailNotifications === false) { scheduleNext(); return; }

    await sendEmail({
      to: recipient.email,
      subject: notification.title,
      text: `${notification.title}\n\n${notification.body}\n\nView: ${process.env.FRONTEND_URL || 'http://localhost:5173'}${notification.link}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px;">
          <h3 style="color: #6366f1;">${notification.title}</h3>
          <p>${notification.body}</p>
          <a href="${process.env.FRONTEND_URL || 'http://localhost:5173'}${notification.link}"
             style="background:#6366f1;color:white;padding:10px 20px;text-decoration:none;border-radius:6px;display:inline-block;margin-top:12px;">
            View in MAAC AI
          </a>
        </div>
      `,
    });

    // Mark notification as email-sent
    await Notification.findByIdAndUpdate(notification._id, { emailSentAt: new Date() }).catch(() => {});
    logger.info(`Notification email sent for type=${notification.type} to=${recipient.email}`);
  } catch (err) {
    logger.warn(`Notification email failed (attempt ${attempts + 1}): ${err.message}`);
    if (attempts < 2) {
      // Retry with exponential back-off (2s, 8s)
      const delay = Math.pow(2, attempts + 1) * 1000;
      setTimeout(() => {
        queue.unshift({ ...job, attempts: attempts + 1 });
        processQueue();
      }, delay);
      return;
    }
    // Max retries exceeded — log and discard
    logger.error(`Notification email permanently failed after ${attempts + 1} attempts`, { type: notification.type });
  }

  scheduleNext();
}

function scheduleNext() {
  if (queue.length > 0) setImmediate(processQueue);
  else processing = false;
}

module.exports = { enqueueNotificationEmail };

