const mongoose = require('mongoose');

const workspaceSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    slug: { type: String, required: true, lowercase: true, trim: true },
    description: { type: String, maxlength: 1000 },
    color: { type: String, default: '#6366f1' },
    icon: { type: String },
    isDefault: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    isActive: { type: Boolean, default: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

workspaceSchema.index({ organization: 1, slug: 1 }, { unique: true });

module.exports = mongoose.model('Workspace', workspaceSchema);

