const mongoose = require('mongoose');

const membershipSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    role: {
      type: String,
      enum: ['org_owner', 'org_admin', 'project_manager', 'developer', 'qa_lead', 'release_manager', 'viewer', 'service_account'],
      default: 'developer',
    },
    status: { type: String, enum: ['active', 'deactivated', 'suspended'], default: 'active' },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    joinedAt: { type: Date, default: Date.now },
    deactivatedAt: { type: Date },
    deactivatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

membershipSchema.index({ organization: 1, user: 1 }, { unique: true });
membershipSchema.index({ organization: 1, role: 1 });
membershipSchema.index({ user: 1 });

module.exports = mongoose.model('Membership', membershipSchema);

