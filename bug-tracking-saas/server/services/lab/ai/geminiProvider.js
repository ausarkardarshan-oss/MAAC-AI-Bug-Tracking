/**
 * Gemini provider (official @google/genai SDK).
 *
 * - Key/model from GEMINI_API_KEY / GEMINI_MODEL (never hardcoded, never sent to the client)
 * - JSON-mode responses, validated by the caller with zod
 * - Per-request timeout (AbortController), retry with exponential backoff + jitter on 429/5xx/timeouts
 * - Model fallback chain (GEMINI_FALLBACK_MODELS): on overload (503), quota (429), timeout or unknown model (404)
 *   the next model is tried at once; an overloaded model is skipped by later calls for a cool-down period
 * - Honors server-provided retry delay when present
 * - Global min-interval throttle so a burst of jobs can't hammer the quota
 * - Returns token usage from usageMetadata, and the model that actually answered
 */
const logger = require('../../../utils/logger');

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
// Separate capacity pools from the default model; override with GEMINI_FALLBACK_MODELS (comma list, "none" to disable)
const DEFAULT_FALLBACKS = 'gemini-3.5-flash,gemma-4-26b-a4b-it,gemini-3.1-flash-lite';
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

let client = null;
let lastCallAt = 0;
let chain = Promise.resolve(); // serialise calls within one process
const coolingUntil = new Map(); // model -> timestamp until which it is tried last (overloaded / out of quota)

const cfg = () => {
  const fb = String(process.env.GEMINI_FALLBACK_MODELS ?? DEFAULT_FALLBACKS).trim();
  return {
    apiKey: (process.env.GEMINI_API_KEY || '').trim(),
    model: (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim(),
    fallbacks: fb.toLowerCase() === 'none' ? [] : fb.split(',').map((m) => m.trim()).filter(Boolean),
    timeoutMs: parseInt(process.env.GEMINI_TIMEOUT_MS, 10) || 25000,
    maxRetries: Math.min(parseInt(process.env.GEMINI_MAX_RETRIES, 10) || 3, 6),
    minIntervalMs: parseInt(process.env.GEMINI_MIN_INTERVAL_MS, 10) || 1500,
    modelCooldownMs: (parseInt(process.env.GEMINI_MODEL_COOLDOWN_SEC, 10) || 45) * 1000,
    temperature: Number.isFinite(parseFloat(process.env.GEMINI_TEMPERATURE)) ? parseFloat(process.env.GEMINI_TEMPERATURE) : 0.2,
  };
};

/** Configured model, then fallbacks, then the built-in default. Models cooling down are moved to the end. */
const modelChain = (c) => {
  const all = [...new Set([c.model, ...c.fallbacks, ...(c.fallbacks.length ? [DEFAULT_MODEL] : [])])];
  const now = Date.now();
  const cooling = (m) => (coolingUntil.get(m) || 0) > now;
  return [...all.filter((m) => !cooling(m)), ...all.filter(cooling)];
};

const isConfigured = () => Boolean(cfg().apiKey);

const getClient = () => {
  if (!client) {
    const { GoogleGenAI } = require('@google/genai');
    client = new GoogleGenAI({ apiKey: cfg().apiKey });
  }
  return client;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const parseRetryDelayMs = (err) => {
  const msg = String(err?.message || '');
  const m = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/) || msg.match(/retry in (\d+(?:\.\d+)?)s/i);
  return m ? Math.ceil(parseFloat(m[1]) * 1000) : null;
};

class AIProviderError extends Error {
  constructor(message, { code, status, retryable } = {}) {
    super(message);
    this.code = code || 'AI_ERROR';
    this.status = status;
    this.retryable = Boolean(retryable);
  }
}

/**
 * Generate a JSON response.
 * @param {{system: string, prompt: string, maxOutputTokens?: number}} req
 * @returns {Promise<{text: string, usage: {inputTokens:number, outputTokens:number, totalTokens:number}, model: string}>}
 */
const generateJson = (req) => {
  const run = async () => {
    const c = cfg();
    if (!c.apiKey) throw new AIProviderError('GEMINI_API_KEY is not configured', { code: 'AI_NOT_CONFIGURED' });

    const models = modelChain(c);
    // At least one full pass over every model plus one retry pass after a short pause on transient 503 spikes.
    const budget = Math.max(c.maxRetries, models.length) + (models.length > 1 ? 1 : 0);
    const tried = new Set();
    let idx = 0;
    let attempt = 0;
    for (;;) {
      attempt++;
      const activeModel = models[idx % models.length];
      tried.add(activeModel);
      const wait = lastCallAt + c.minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastCallAt = Date.now();

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), c.timeoutMs);
      try {
        const res = await getClient().models.generateContent({
          model: activeModel,
          contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
          config: {
            systemInstruction: req.system,
            responseMimeType: 'application/json',
            temperature: c.temperature,
            maxOutputTokens: req.maxOutputTokens || 8192,
            abortSignal: controller.signal,
          },
        });
        clearTimeout(timer);
        const text = res.text || '';
        if (!text) throw new AIProviderError('Gemini returned an empty response', { code: 'AI_EMPTY', retryable: true });
        coolingUntil.delete(activeModel);
        if (activeModel !== c.model) logger.info(`Gemini answered with fallback model "${activeModel}"`);
        const u = res.usageMetadata || {};
        return {
          text,
          model: activeModel,
          usage: {
            inputTokens: u.promptTokenCount || 0,
            outputTokens: u.candidatesTokenCount || 0,
            totalTokens: u.totalTokenCount || 0,
          },
        };
      } catch (err) {
        clearTimeout(timer);
        const status = Number(err?.status || err?.code) || undefined;
        const aborted = controller.signal.aborted || err?.name === 'AbortError';
        const msg = String(err?.message || '');
        // Capacity, quota and availability problems are per model: another model may answer right away.
        const modelProblem = aborted || [404, 429, 503].includes(status) || /UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED/i.test(msg);
        const retryable = err instanceof AIProviderError ? err.retryable : modelProblem || RETRYABLE_STATUS.has(status);
        if (modelProblem && status !== 404) coolingUntil.set(activeModel, Date.now() + c.modelCooldownMs);

        if (!retryable || attempt > budget) {
          const code = status === 429 ? 'AI_RATE_LIMITED'
            : aborted ? 'AI_TIMEOUT'
            : status === 401 || status === 403 ? 'AI_AUTH_FAILED'
            : status === 503 ? 'AI_UNAVAILABLE'
            : err?.code && typeof err.code === 'string' ? err.code : 'AI_ERROR';
          // Strip anything that could echo the key
          const base = (aborted ? `Gemini request timed out after ${c.timeoutMs}ms` : msg || 'Gemini request failed').replace(/key=[^&\s"]+/gi, 'key=[REDACTED]').slice(0, 500);
          throw new AIProviderError(tried.size > 1 ? `${base} (tried models: ${[...tried].join(', ')})` : base, { code, status });
        }
        if (modelProblem && models.length > 1) {
          idx++;
          logger.warn(`Gemini model "${activeModel}" failed (${status || (aborted ? 'timeout' : 'n/a')}); trying "${models[idx % models.length]}"`);
          // Switching models needs no wait; back off briefly after every model in the chain has failed.
          if (idx % models.length === 0) await sleep(Math.min(8000, parseRetryDelayMs(err) ?? 2500));
          continue;
        }
        const backoff = parseRetryDelayMs(err) ?? Math.min(30000, 1000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 500);
        logger.warn(`Gemini call failed (status ${status || 'n/a'}${aborted ? ', timeout' : ''}); retry ${attempt}/${budget} in ${backoff}ms`);
        await sleep(backoff);
      }
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
};

module.exports = {
  name: 'gemini', isConfigured, generateJson, getModel: () => cfg().model, AIProviderError,
  _internal: { modelChain, coolingUntil, cfg, setClient: (cl) => { client = cl; } },
};
