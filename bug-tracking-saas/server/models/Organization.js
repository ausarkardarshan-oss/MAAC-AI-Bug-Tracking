const mongoose = require('mongoose');

const organizationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9-]+$/, 'Slug can only contain lowercase letters, numbers, and hyphens'],
    },
    description: { type: String, maxlength: 1000 },
    logo: { type: String },
    website: { type: String },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    plan: { type: String, enum: ['free', 'team', 'business', 'enterprise'], default: 'free' },
    settings: {
      allowPublicProjects: { type: Boolean, default: false },
      requireMfa: { type: Boolean, default: false },
      allowedDomains: [{ type: String }],
      sessionTimeoutMinutes: { type: Number, default: 1440 },
      defaultProjectVisibility: { type: String, enum: ['private', 'internal', 'public'], default: 'private' },
    },
    isActive: { type: Boolean, default: true },
    suspendedAt: { type: Date },
    suspendedReason: { type: String },
    deletedAt: { type: Date },
    seatLimit: { type: Number, default: 5 },
    projectLimit: { type: Number, default: 3 },
    storageLimit: { type: Number, default: 1073741824 }, // 1GB in bytes
    // Stripe subscription state (written from Stripe responses / verified webhooks only)
    billing: {
      stripeCustomerId: { type: String },
      stripeSubscriptionId: { type: String },
      status: { type: String }, // Stripe subscription status: active, trialing, past_due, canceled, incomplete…
      priceId: { type: String },
      seats: { type: Number },
      currentPeriodEnd: { type: Date },
      cancelAtPeriodEnd: { type: Boolean, default: false },
      lastEventAt: { type: Date },
    },
  },
  { timestamps: true }
);

organizationSchema.index({ slug: 1 }, { unique: true });
organizationSchema.index({ owner: 1 });
organizationSchema.index({ isActive: 1 });

module.exports = mongoose.model('Organization', organizationSchema);

