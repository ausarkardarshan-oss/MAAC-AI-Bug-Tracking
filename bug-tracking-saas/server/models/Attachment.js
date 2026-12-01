const mongoose = require('mongoose');

const attachmentSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    issue: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue', index: true },
    testEvidence: { type: mongoose.Schema.Types.ObjectId, ref: 'TestRun' },
    uploader: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    originalName: { type: String, required: true },
    storedName: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    path: { type: String, required: true },
    url: { type: String },
    scanStatus: { type: String, enum: ['pending', 'clean', 'infected', 'skipped'], default: 'pending' },
    checksum: { type: String },
    isPublic: { type: Boolean, default: false },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

attachmentSchema.index({ organization: 1, issue: 1 });
attachmentSchema.index({ uploader: 1 });

module.exports = mongoose.model('Attachment', attachmentSchema);

