const mongoose = require('mongoose');

const sprintSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    goal: { type: String, maxlength: 1000 },
    status: { type: String, enum: ['planning', 'active', 'completed', 'cancelled'], default: 'planning' },
    startDate: { type: Date },
    endDate: { type: Date },
    startedAt: { type: Date },
    completedAt: { type: Date },
    startedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    velocity: { type: Number, default: 0 },
    totalPoints: { type: Number, default: 0 },
    completedPoints: { type: Number, default: 0 },
    retrospectiveNotes: { type: String, maxlength: 5000 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

sprintSchema.index({ organization: 1, project: 1, status: 1 });

module.exports = mongoose.model('Sprint', sprintSchema);

