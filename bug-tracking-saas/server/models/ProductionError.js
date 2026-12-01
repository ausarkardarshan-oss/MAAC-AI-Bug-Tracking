const mongoose = require('mongoose');

const productionErrorSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    fingerprint: { type: String, required: true, index: true }, // SHA256 of exception name + top stack frame
    title: { type: String, required: true, maxlength: 500 }, // e.g. "TypeError: Cannot read property 'map' of undefined"
    exceptionClass: { type: String, required: true, maxlength: 200 }, // e.g. "TypeError"
    message: { type: String, required: true, maxlength: 5000 },
    stackTrace: { type: String, maxlength: 20000 },
    environment: { type: String, default: 'production', maxlength: 50 },
    releaseVersion: { type: String, maxlength: 100 },
    serverName: { type: String, maxlength: 100 },
    url: { type: String, maxlength: 2000 },
    userAgent: { type: String, maxlength: 500 },
    status: {
      type: String,
      enum: ['unresolved', 'investigating', 'resolved', 'ignored'],
      default: 'unresolved',
    },
    occurrencesCount: { type: Number, default: 1 },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
    linkedIssue: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue' },
    tags: [{ type: String }],
  },
  { timestamps: true }
);

productionErrorSchema.index({ organization: 1, project: 1, fingerprint: 1 }, { unique: true });
productionErrorSchema.index({ organization: 1, status: 1 });
productionErrorSchema.index({ organization: 1, lastSeenAt: -1 });

module.exports = mongoose.model('ProductionError', productionErrorSchema);

