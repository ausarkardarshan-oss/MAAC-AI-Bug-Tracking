/**
 * Gemini provider (official @google/genai SDK).
 *
 * - Key/model from GEMINI_API_KEY / GEMINI_MODEL (never hardcoded, never sent to the client)
 * - JSON-mode responses, validated by the caller with zod
 * - Per-request timeout (AbortController), retry with exponential backoff + jitter on 429/5xx/timeouts
 * - Honors server-provided retry delay when present
 * - Global min-interval throttle so a burst of jobs can't hammer the quota
 * - Returns token usage from usageMetadata
 */
const logger = require('../../../utils/logger');

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

let client = null;
let lastCallAt = 0;
let chain = Promise.resolve(); // serialise calls within one process

const cfg = () => ({
  apiKey: (process.env.GEMINI_API_KEY || '').trim(),
  model: (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim(),
  timeoutMs: parseInt(process.env.GEMINI_TIMEOUT_MS, 10) || 60000,
  maxRetries: Math.min(parseInt(process.env.GEMINI_MAX_RETRIES, 10) || 3, 6),
  minIntervalMs: parseInt(process.env.GEMINI_MIN_INTERVAL_MS, 10) || 1500,
  temperature: Number.isFinite(parseFloat(process.env.GEMINI_TEMPERATURE)) ? parseFloat(process.env.GEMINI_TEMPERATURE) : 0.2,
});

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

    let attempt = 0;
    for (;;) {
      attempt++;
      const wait = lastCallAt + c.minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastCallAt = Date.now();

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), c.timeoutMs);
      try {
        const res = await getClient().models.generateContent({
          model: c.model,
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
        const u = res.usageMetadata || {};
        return {
          text,
          model: c.model,
          usage: {
            inputTokens: u.promptTokenCount || 0,
            outputTokens: u.candidatesTokenCount || 0,
            totalTokens: u.totalTokenCount || 0,
          },
        };
      } catch (err) {
        clearTimeout(timer);
        const status = err?.status || err?.code;
        const aborted = controller.signal.aborted || err?.name === 'AbortError';
        const retryable = err instanceof AIProviderError ? err.retryable : aborted || RETRYABLE_STATUS.has(Number(status));
        if (!retryable || attempt > c.maxRetries) {
          const code = Number(status) === 429 ? 'AI_RATE_LIMITED'
            : aborted ? 'AI_TIMEOUT'
            : Number(status) === 401 || Number(status) === 403 ? 'AI_AUTH_FAILED'
            : err?.code && typeof err.code === 'string' ? err.code : 'AI_ERROR';
          // Strip anything that could echo the key
          const message = String(err?.message || 'Gemini request failed').replace(/key=[^&\s"]+/gi, 'key=[REDACTED]').slice(0, 500);
          throw new AIProviderError(aborted ? `Gemini request timed out after ${c.timeoutMs}ms` : message, { code, status: Number(status) || undefined });
        }
        const backoff = parseRetryDelayMs(err) ?? Math.min(30000, 1000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 500);
        logger.warn(`Gemini call failed (status ${status || 'n/a'}${aborted ? ', timeout' : ''}); retry ${attempt}/${c.maxRetries} in ${backoff}ms`);
        await sleep(backoff);
      }
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
};

module.exports = { name: 'gemini', isConfigured, generateJson, getModel: () => cfg().model, AIProviderError };
