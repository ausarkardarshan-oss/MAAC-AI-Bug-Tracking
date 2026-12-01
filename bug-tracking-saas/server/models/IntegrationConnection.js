/**
 * Per-organization connection to an external service (GitHub OAuth, Slack).
 * Secrets (access tokens, webhook URLs, webhook signing secrets) are stored encrypted (AES-256-GCM via
 * services/lab/credentialVault, key LAB_CREDENTIALS_KEY) and are never returned by the API.
 */
const mongoose = require('mongoose');

const integrationConnectionSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    provider: { type: String, enum: ['github', 'slack'], required: true },
    status: { type: String, enum: ['connected', 'error', 'disconnected'], default: 'connected' },
    connectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    connectedAt: { type: Date, default: Date.now },

    // GitHub
    accessToken: { type: String, select: false },   // encrypted
    scope: { type: String, maxlength: 500 },
    account: {
      id: { type: Number },
      login: { type: String, maxlength: 200 },
      name: { type: String, maxlength: 300 },
      avatarUrl: { type: String, maxlength: 1000 },
      htmlUrl: { type: String, maxlength: 1000 },
    },
    webhookSecret: { type: String, select: false }, // encrypted; signs deliveries for repos linked through this connection
    repos: [{
      fullName: { type: String, maxlength: 300 },
      repoId: { type: Number },
      private: { type: Boolean },
      htmlUrl: { type: String, maxlength: 1000 },
      hookId: { type: Number },
      hookError: { type: String, maxlength: 1000 },
      linkedAt: { type: Date, default: Date.now },
      lastDeliveryAt: { type: Date },
    }],

    // Slack
    slack: {
      mode: { type: String, enum: ['webhook', 'bot'] },
      webhookUrl: { type: String, select: false },  // encrypted incoming-webhook URL
      botToken: { type: String, select: false },    // encrypted xoxb- token
      channel: { type: String, maxlength: 200 },     // channel ID or #name (bot mode)
      teamName: { type: String, maxlength: 300 },
      events: [{ type: String, enum: ['issue_created', 'issue_critical', 'lab_job_finished', 'lab_bugs_created'] }],
    },

    lastDelivery: {
      at: { type: Date },
      ok: { type: Boolean },
      error: { type: String, maxlength: 1000 },
    },
  },
  { timestamps: true }
);

integrationConnectionSchema.index({ organization: 1, provider: 1 }, { unique: true });
integrationConnectionSchema.index({ provider: 1, 'repos.fullName': 1 });

module.exports = mongoose.model('IntegrationConnection', integrationConnectionSchema);
