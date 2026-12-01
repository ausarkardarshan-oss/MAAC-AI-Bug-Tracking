const mongoose = require('mongoose');

const issueLinkSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    sourceIssue: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue', required: true, index: true },
    targetIssue: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue', required: true, index: true },
    linkType: {
      type: String,
      enum: ['blocks', 'is_blocked_by', 'relates_to', 'duplicates', 'is_duplicated_by', 'clones', 'is_cloned_by', 'causes', 'is_caused_by'],
      required: true,
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

issueLinkSchema.index({ organization: 1, sourceIssue: 1, targetIssue: 1, linkType: 1 }, { unique: true });

module.exports = mongoose.model('IssueLink', issueLinkSchema);

