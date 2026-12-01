const nodemailer = require('nodemailer');
const logger = require('../utils/logger');

let transporter = null;

// SMTP_* variables take precedence; EMAIL_* are kept for backward compatibility.
const smtpConfig = () => {
  const user = process.env.SMTP_USER || process.env.EMAIL_USER;
  const pass = process.env.SMTP_PASSWORD || process.env.EMAIL_PASSWORD;
  const port = parseInt(process.env.SMTP_PORT || process.env.EMAIL_PORT, 10) || 587;
  return {
    host: process.env.SMTP_HOST || process.env.EMAIL_HOST || 'smtp.gmail.com',
    port,
    secure: (process.env.SMTP_SECURE || process.env.EMAIL_SECURE) ? (process.env.SMTP_SECURE || process.env.EMAIL_SECURE) === 'true' : port === 465,
    user,
    pass,
    from: process.env.SMTP_FROM || process.env.EMAIL_FROM || 'MAAC AI <noreply@maacai.com>',
  };
};

const isEmailConfigured = () => {
  const c = smtpConfig();
  return Boolean(c.user && c.pass);
};

const getTransporter = () => {
  if (!transporter) {
    const c = smtpConfig();
    if (!c.user || !c.pass) {
      logger.warn('Email credentials not configured. Email sending disabled.');
      return null;
    }
    transporter = nodemailer.createTransport({ host: c.host, port: c.port, secure: c.secure, auth: { user: c.user, pass: c.pass } });
  }
  return transporter;
};

const sendEmail = async ({ to, subject, text, html, attachments }) => {
  const t = getTransporter();
  if (!t) {
    logger.info(`Email not sent (no credentials): to=${to}, subject=${subject}`);
    return { skipped: true };
  }

  try {
    const info = await t.sendMail({
      from: smtpConfig().from,
      to,
      subject,
      text,
      html,
      attachments,
    });
    logger.info(`Email sent: ${info.messageId} to ${to}`);
    return info;
  } catch (error) {
    logger.error(`Email error: ${error.message}`, { to, subject });
    throw error;
  }
};

const sendInvitationEmail = async ({ to, inviterName, orgName, role, acceptUrl, message }) => {
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #6366f1;">You're invited to join ${orgName} on MAAC AI</h2>
      <p>Hi there,</p>
      <p><strong>${inviterName}</strong> has invited you to join <strong>${orgName}</strong> as a <strong>${role}</strong>.</p>
      ${message ? `<p><em>"${message}"</em></p>` : ''}
      <a href="${acceptUrl}" style="background-color: #6366f1; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block; margin: 16px 0;">
        Accept Invitation
      </a>
      <p style="color: #6b7280; font-size: 14px;">This invitation expires in 7 days. If you weren't expecting this, you can ignore this email.</p>
    </div>
  `;

  return sendEmail({
    to,
    subject: `You're invited to join ${orgName} on MAAC AI`,
    text: `You've been invited to join ${orgName}. Accept at: ${acceptUrl}`,
    html,
  });
};

module.exports = { sendEmail, sendInvitationEmail, isEmailConfigured };

