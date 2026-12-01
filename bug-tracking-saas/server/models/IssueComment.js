const mongoose = require('mongoose');

const issueCommentSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    issue: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue', required: true, index: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, maxlength: 50000 },
    isInternal: { type: Boolean, default: false }, // NEVER expose to customer
    isEdited: { type: Boolean, default: false },
    editHistory: [
      {
        body: String,
        editedAt: Date,
        editedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      },
    ],
    mentions: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    reactions: [
      {
        emoji: String,
        users: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      },
    ],
    parentComment: { type: mongoose.Schema.Types.ObjectId, ref: 'IssueComment' },
    deletedAt: { type: Date },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    version: { type: Number, default: 1 },
  },
  { timestamps: true }
);

issueCommentSchema.index({ issue: 1, createdAt: 1 });
issueCommentSchema.index({ organization: 1, author: 1 });

module.exports = mongoose.model('IssueComment', issueCommentSchema);

