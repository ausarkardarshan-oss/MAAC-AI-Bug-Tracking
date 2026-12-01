const mongoose = require('mongoose');
const crypto = require('crypto');

const invitationSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: {
      type: String,
      enum: ['org_admin', 'project_manager', 'developer', 'qa_lead', 'release_manager', 'viewer'],
      default: 'developer',
    },
    token: { type: String, required: true, unique: true, index: true },
    tokenHash: { type: String, required: true, select: false },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['pending', 'accepted', 'expired', 'cancelled'], default: 'pending' },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    acceptedAt: { type: Date },
    acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    message: { type: String, maxlength: 500 },
  },
  { timestamps: true }
);

invitationSchema.index({ organization: 1, email: 1 });
invitationSchema.index({ status: 1, expiresAt: 1 });

invitationSchema.statics.generateToken = function () {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(rawToken).digest('hex');
  return { rawToken, hash };
};

module.exports = mongoose.model('Invitation', invitationSchema);

