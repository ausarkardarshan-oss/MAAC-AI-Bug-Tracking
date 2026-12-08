const mongoose = require('mongoose');

/**
 * AI Bug Fix Prompt — one document per Issue (bug or security issue), org-scoped.
 *
 * `prompt` is the developer-ready prompt assembled from the issue's REAL evidence plus Gemini's
 * evidence-grounded analysis. `editedPrompt` holds a developer's edits (the effective prompt is
 * editedPrompt || prompt). Previous versions are kept in `history` (capped) so regeneration never
 * silently destroys a developer's edits.
 *
 * Generating a prompt never changes the issue's status.
 */
const possibleCauseSchema = new mongoose.Schema({
  cause: { type: String, maxlength: 2000 },
  confidence: { type: String, enum: ['low', 'medium', 'high'], default: 'low' },
  supportingEvidence: { type: String, maxlength: 1000 },
}, { _id: false });

const fileRefSchema = new mongoose.Schema({
  path: { type: String, maxlength: 500 },
  reason: { type: String, maxlength: 1000 },
  // true only when the path literally appears in the stored evidence (stack trace, source location, logs…)
  evidenceVerified: { type: Boolean, default: false },
}, { _id: false });

const historySchema = new mongoose.Schema({
  version: { type: Number },
  prompt: { type: String, maxlength: 200000 },
  editedPrompt: { type: String, maxlength: 200000 },
  model: { type: String, maxlength: 100 },
  inputHash: { type: String, maxlength: 64 },
  generatedAt: { type: Date },
  archivedAt: { type: Date, default: Date.now },
  reason: { type: String, maxlength: 50 },
}, { _id: false });

const bugFixPromptSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    issue: { type: mongoose.Schema.Types.ObjectId, ref: 'Issue', required: true },

    status: {
      type: String,
      enum: ['queued', 'generating', 'completed', 'failed', 'not_configured'],
      default: 'queued',
    },
    trigger: { type: String, enum: ['auto_lab', 'manual', 'regenerate', 'issue_updated'], default: 'manual' },
    version: { type: Number, default: 0 }, // increments on every successful generation
    templateVersion: { type: String, maxlength: 50 },

    // ── Generated content ───────────────────────────────────────────────────
    prompt: { type: String, maxlength: 200000 },
    rootCauseAnalysis: {
      summary: { type: String, maxlength: 4000 },
      confirmedFacts: [{ type: String, maxlength: 1000 }],
      possibleCauses: [possibleCauseSchema],
      evidenceGaps: [{ type: String, maxlength: 1000 }],
    },
    suggestedSolution: { type: String, maxlength: 6000 },
    filesToInspect: [fileRefSchema],
    requiredChanges: [{ type: String, maxlength: 1500 }],
    testCases: [{ type: String, maxlength: 1500 }],
    acceptanceCriteria: [{ type: String, maxlength: 1000 }],
    confidence: { type: String, enum: ['low', 'medium', 'high'], default: 'low' },
    sourceCodeAvailable: { type: Boolean, default: false },

    // ── Developer edits ─────────────────────────────────────────────────────
    editedPrompt: { type: String, maxlength: 200000 },
    editedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    editedAt: { type: Date },

    // ── Provenance ──────────────────────────────────────────────────────────
    provider: { type: String, maxlength: 50 },
    model: { type: String, maxlength: 100 },
    usage: {
      inputTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
    },
    inputHash: { type: String, maxlength: 64 }, // hash of the evidence the prompt was generated from
    generatedAt: { type: Date },
    generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    requestedAt: { type: Date },
    attempts: { type: Number, default: 0 },
    errorCode: { type: String, maxlength: 100 },
    errorMessage: { type: String, maxlength: 1000 },

    history: [historySchema],
  },
  { timestamps: true }
);

bugFixPromptSchema.index({ organization: 1, issue: 1 }, { unique: true });
bugFixPromptSchema.index({ organization: 1, status: 1 });

bugFixPromptSchema.virtual('effectivePrompt').get(function effectivePrompt() {
  return this.editedPrompt || this.prompt || '';
});

module.exports = mongoose.model('BugFixPrompt', bugFixPromptSchema);
