const Issue = require('../models/Issue');
const AuditEvent = require('../models/AuditEvent');
const { AppError, successResponse } = require('../utils/response');
const { v4: uuidv4 } = require('uuid');

// --- Jaro-Winkler similarity (pure JS, no external dep) ---
function jaroSimilarity(s1, s2) {
  if (s1 === s2) return 1;
  const len1 = s1.length;
  const len2 = s2.length;
  if (!len1 || !len2) return 0;
  const matchDist = Math.floor(Math.max(len1, len2) / 2) - 1;
  const s1Matches = new Array(len1).fill(false);
  const s2Matches = new Array(len2).fill(false);
  let matches = 0;
  let transpositions = 0;
  for (let i = 0; i < len1; i++) {
    const start = Math.max(0, i - matchDist);
    const end = Math.min(i + matchDist + 1, len2);
    for (let j = start; j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  const s1m = s1.split('').filter((_, i) => s1Matches[i]);
  const s2m = s2.split('').filter((_, j) => s2Matches[j]);
  for (let i = 0; i < s1m.length; i++) {
    if (s1m[i] !== s2m[i]) transpositions++;
  }
  return (matches / len1 + matches / len2 + (matches - transpositions / 2) / matches) / 3;
}

function jaroWinkler(s1, s2, p = 0.1) {
  const jaro = jaroSimilarity(s1, s2);
  let prefix = 0;
  for (let i = 0; i < Math.min(4, s1.length, s2.length); i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }
  return jaro + prefix * p * (1 - jaro);
}

// Normalise text for comparison: lowercase, strip punctuation
function normalise(str) {
  return (str || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
}

// Combined score using title + description
function computeSimilarity(query, candidate) {
  const qt = normalise(query.title);
  const ct = normalise(candidate.title);
  const titleScore = jaroWinkler(qt, ct);

  if (!query.description || !candidate.description) return titleScore;

  const qd = normalise(query.description).substring(0, 200);
  const cd = normalise(candidate.description).substring(0, 200);
  const descScore = jaroWinkler(qd, cd);

  return titleScore * 0.7 + descScore * 0.3;
}

// Check if AI API key is configured
const isAiConfigured = () => Boolean(process.env.AI_API_KEY && process.env.AI_API_KEY.trim() !== '');

// POST /api/v1/ai/issues/:id/suggest
exports.suggestIssueProperties = async (req, res) => {
  const issue = await Issue.findOne({ _id: req.params.id, organization: req.orgId });
  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');

  if (!isAiConfigured()) {
    // Per Rule #5 & FRD Section 4: show clear unavailable/configuration state rather than pretending AI features are working
    return successResponse(res, {
      configured: false,
      message: 'AI provider integration is not configured. Add AI_API_KEY to your environment variables to enable AI categorization, root-cause analysis, and duplicate detection.',
      suggestions: null,
    });
  }

  try {
    // OpenAI-compatible client
    const response = await fetch(`${process.env.AI_API_BASE_URL || 'https://api.openai.com/v1'}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.AI_API_KEY}`,
      },
      body: JSON.stringify({
        model: process.env.AI_MODEL || 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: 'You are an expert QA Software Engineer and defect triage assistant. Analyze the bug report and provide structured recommendations: suggestedSeverity (critical/high/medium/low/informational), suggestedPriority (urgent/high/medium/low), suggestedArea, rootCauseHypothesis, suggestedReproductionSteps (array of strings), suggestedTestCases (array of test titles). Respond strictly with valid JSON.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              title: issue.title,
              description: issue.description,
              stepsToReproduce: issue.stepsToReproduce,
              actualResult: issue.actualResult,
              expectedResult: issue.expectedResult,
              environment: issue.environment,
            }),
          },
        ],
        temperature: 0.2,
        response_format: { type: 'json_object' },
      }),
    });

    const aiData = await response.json();
    const suggestions = JSON.parse(aiData.choices[0].message.content);

    await AuditEvent.create({
      eventId: uuidv4(),
      organization: req.orgId,
      actor: req.userId,
      type: 'ai.suggestion.generated',
      aggregateType: 'Issue',
      aggregateId: issue._id.toString(),
      action: 'ai_suggest',
    });

    return successResponse(res, {
      configured: true,
      suggestions,
      modelUsed: process.env.AI_MODEL || 'gpt-4o-mini',
    });
  } catch (err) {
    return successResponse(res, {
      configured: true,
      error: `AI provider error: ${err.message}`,
      suggestions: null,
    });
  }
};

// POST /api/v1/ai/duplicates
exports.findDuplicates = async (req, res) => {
  const { title, description } = req.body;
  if (!title) throw new AppError('Title required', 400, 'VALIDATION_ERROR');

  // First-pass: text index search for candidates
  let candidates = [];
  try {
    candidates = await Issue.find({
      organization: req.orgId,
      deletedAt: null,
      $text: { $search: title },
    })
      .select('identifier title severity priority status project description')
      .populate('project', 'key name')
      .limit(20)
      .lean();
  } catch (_) {
    // text index may not exist yet — fall back to regex
    candidates = await Issue.find({
      organization: req.orgId,
      deletedAt: null,
      title: { $regex: title.substring(0, 30), $options: 'i' },
    })
      .select('identifier title severity priority status project description')
      .populate('project', 'key name')
      .limit(20)
      .lean();
  }

  const query = { title, description };

  // Compute real Jaro-Winkler similarity score for each candidate
  const scored = candidates
    .map((c) => ({
      _id: c._id,
      identifier: c.identifier,
      title: c.title,
      status: c.status,
      severity: c.severity,
      project: c.project,
      similarityScore: parseFloat(computeSimilarity(query, c).toFixed(4)),
    }))
    .filter((c) => c.similarityScore >= 0.5)
    .sort((a, b) => b.similarityScore - a.similarityScore)
    .slice(0, 5);

  return successResponse(res, { candidates: scored });
};

// POST /api/v1/ai/issues/:id/investigate (M18: AI Development Assistant)
exports.investigateIssue = async (req, res) => {
  const issue = await Issue.findOne({ _id: req.params.id, organization: req.orgId })
    .populate('project', 'name key');

  if (!issue) throw new AppError('Issue not found', 404, 'NOT_FOUND');

  if (!isAiConfigured()) {
    return successResponse(res, {
      configured: false,
      message: 'AI provider is not configured. Add AI_API_KEY to your environment variables to enable code fix proposals and regression test generation.',
      investigation: null,
    });
  }

  try {
    const response = await fetch(`${process.env.AI_API_BASE_URL || 'https://api.openai.com/v1'}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.AI_API_KEY}`,
      },
      body: JSON.stringify({
        model: process.env.AI_MODEL || 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: 'You are a principal software engineer and staff QA architect. Analyze this defect report and generate an evidence-backed investigation: 1) rootCauseAnalysis (string), 2) proposedPatch (code diff or replacement snippet), 3) proposedRegressionTest (code for Jest/Pytest/JUnit test), 4) riskAssessment (low/medium/high with explanation). Return strictly valid JSON.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              identifier: issue.identifier,
              title: issue.title,
              description: issue.description,
              stepsToReproduce: issue.stepsToReproduce,
              actualResult: issue.actualResult,
              expectedResult: issue.expectedResult,
              environment: issue.environment,
            }),
          },
        ],
        temperature: 0.1,
        response_format: { type: 'json_object' },
      }),
    });

    const aiData = await response.json();
    const investigation = JSON.parse(aiData.choices[0].message.content);

    await AuditEvent.create({
      eventId: uuidv4(),
      organization: req.orgId,
      actor: req.userId,
      type: 'ai.investigation.generated',
      aggregateType: 'Issue',
      aggregateId: issue._id.toString(),
      action: 'ai_investigate',
      metadata: { identifier: issue.identifier },
    });

    return successResponse(res, {
      configured: true,
      investigation,
      modelUsed: process.env.AI_MODEL || 'gpt-4o-mini',
      advisoryNote: 'AI-generated code fixes and tests are advisory. Review and verify before applying.',
    });
  } catch (err) {
    return successResponse(res, {
      configured: true,
      error: `AI provider error: ${err.message}`,
      investigation: null,
    });
  }
};


