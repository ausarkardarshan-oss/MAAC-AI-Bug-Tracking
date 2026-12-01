const mongoose = require('mongoose');

const labelSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    color: { type: String, default: '#6366f1' },
    description: { type: String, maxlength: 500 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

labelSchema.index({ organization: 1, project: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Label', labelSchema);

