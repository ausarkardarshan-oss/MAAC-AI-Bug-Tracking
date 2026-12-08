/**
 * Gemini provider: model fallback on overload / quota / timeout, cool-down of overloaded models,
 * and clear errors when every model fails. Uses a fake SDK client (no network).
 */
const gemini = require('../services/lab/ai/geminiProvider');

const { setClient, coolingUntil, modelChain, cfg } = gemini._internal;
const overloaded = () => Object.assign(new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'), { status: 503 });
const ok = (text = '{"ok":true}') => ({ text, usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4, totalTokenCount: 7 } });

const fakeClient = (behaviour) => {
  const calls = [];
  setClient({ models: { generateContent: async ({ model }) => { calls.push(model); return behaviour(model, calls.length); } } });
  return calls;
};

const ENV = { ...process.env };
beforeEach(() => {
  coolingUntil.clear();
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.GEMINI_MODEL = 'model-a';
  process.env.GEMINI_FALLBACK_MODELS = 'model-b,model-c';
  process.env.GEMINI_MIN_INTERVAL_MS = '1';
  process.env.GEMINI_MAX_RETRIES = '2';
});
afterAll(() => { process.env = ENV; setClient(null); });

test('a 503 "high demand" on the main model switches to the next model immediately', async () => {
  const calls = fakeClient((m) => { if (m === 'model-a') throw overloaded(); return ok(); });
  const t0 = Date.now();
  const res = await gemini.generateJson({ system: 's', prompt: 'p' });
  expect(res.model).toBe('model-b');
  expect(calls).toEqual(['model-a', 'model-b']);
  expect(Date.now() - t0).toBeLessThan(1500); // no backoff wait when switching models
});

test('an overloaded model is skipped by the next calls during its cool-down', async () => {
  fakeClient((m) => { if (m === 'model-a') throw overloaded(); return ok(); });
  await gemini.generateJson({ system: 's', prompt: 'p' });
  expect(modelChain(cfg())[0]).toBe('model-b');
  const calls = fakeClient(() => ok());
  const res = await gemini.generateJson({ system: 's', prompt: 'p' });
  expect(res.model).toBe('model-b');
  expect(calls).toEqual(['model-b']);
});

test('429 quota and timeouts also fall through the chain', async () => {
  const calls = fakeClient((m) => {
    if (m === 'model-a') throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
    if (m === 'model-b') throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return ok();
  });
  const res = await gemini.generateJson({ system: 's', prompt: 'p' });
  expect(res.model).toBe('model-c');
  expect(calls).toEqual(['model-a', 'model-b', 'model-c']);
});

test('when every model is overloaded the error names the models tried and is recognisable as unavailable', async () => {
  fakeClient(() => { throw overloaded(); });
  await expect(gemini.generateJson({ system: 's', prompt: 'p' })).rejects.toMatchObject({
    code: 'AI_UNAVAILABLE', status: 503, message: expect.stringMatching(/tried models: model-a, model-b, model-c/),
  });
}, 20000);

test('non-capacity errors (e.g. invalid key) are not retried across models', async () => {
  const calls = fakeClient(() => { throw Object.assign(new Error('API key not valid'), { status: 403 }); });
  await expect(gemini.generateJson({ system: 's', prompt: 'p' })).rejects.toMatchObject({ code: 'AI_AUTH_FAILED' });
  expect(calls).toEqual(['model-a']);
});

test('GEMINI_FALLBACK_MODELS=none keeps the single-model behaviour', async () => {
  process.env.GEMINI_FALLBACK_MODELS = 'none';
  expect(modelChain(cfg())).toEqual(['model-a']);
  let n = 0;
  const calls = fakeClient(() => { n += 1; if (n === 1) throw overloaded(); return ok(); });
  const res = await gemini.generateJson({ system: 's', prompt: 'p' });
  expect(res.model).toBe('model-a');
  expect(calls).toEqual(['model-a', 'model-a']);
});
