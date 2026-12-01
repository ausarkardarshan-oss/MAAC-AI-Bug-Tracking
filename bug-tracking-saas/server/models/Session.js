const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    refreshTokenHash: { type: String, required: true, select: false },
    deviceInfo: {
      userAgent: { type: String },
      browser: { type: String },
      os: { type: String },
      device: { type: String },
    },
    ipAddress: { type: String },
    isActive: { type: Boolean, default: true },
    lastUsedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    revokedAt: { type: Date },
    revokedReason: { type: String },
  },
  { timestamps: true }
);

sessionSchema.index({ user: 1, isActive: 1 });
sessionSchema.index({ refreshTokenHash: 1 });

module.exports = mongoose.model('Session', sessionSchema);

