const mongoose = require('mongoose');

const auditEventSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, unique: true }, // UUID
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', index: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    actorEmail: { type: String }, // Denormalized for immutability
    actorRole: { type: String },
    serviceAccount: { type: String }, // For service-to-service calls
    type: { type: String, required: true, index: true },
    aggregateType: { type: String, required: true },
    aggregateId: { type: String, required: true },
    action: { type: String, required: true },
    description: { type: String, maxlength: 1000 },
    changes: [
      {
        field: String,
        oldValue: mongoose.Schema.Types.Mixed,
        newValue: mongoose.Schema.Types.Mixed,
      },
    ],
    metadata: { type: mongoose.Schema.Types.Mixed },
    ipAddress: { type: String },
    userAgent: { type: String },
    requestId: { type: String },
    result: { type: String, enum: ['success', 'failure', 'partial'], default: 'success' },
    occurredAt: { type: Date, default: Date.now, index: true },
  },
  {
    timestamps: false,
    // Audit events are immutable - no updates allowed
  }
);

// Prevent updates
auditEventSchema.pre('save', function (next) {
  if (!this.isNew) {
    return next(new Error('Audit events are immutable'));
  }
  next();
});

auditEventSchema.index({ organization: 1, occurredAt: -1 });
auditEventSchema.index({ aggregateType: 1, aggregateId: 1 });
auditEventSchema.index({ actor: 1, occurredAt: -1 });

module.exports = mongoose.model('AuditEvent', auditEventSchema);

