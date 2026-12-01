const mongoose = require('mongoose');

const articleSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    slug: { type: String, required: true, lowercase: true, trim: true },
    content: { type: String, required: true, maxlength: 50000 },
    category: { type: String, default: 'General' },
    tags: [{ type: String }],
    status: { type: String, enum: ['draft', 'published', 'archived'], default: 'draft' },
    isPublished: { type: Boolean, default: false }, // kept for backwards compatibility; derived from status
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    views: { type: Number, default: 0 },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

// Keep isPublished in sync with status
articleSchema.pre('save', function (next) {
  this.isPublished = this.status === 'published';
  next();
});

articleSchema.index({ organization: 1, slug: 1 }, { unique: true });
articleSchema.index({ title: 'text', content: 'text' });

module.exports = mongoose.model('Article', articleSchema);

