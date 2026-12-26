import { env } from '../backend/src/config/env.js';

if (!env.GEMINI_API_KEY?.trim()) throw new Error('GEMINI_API_KEY is not configured.');
const apiKey = env.GEMINI_API_KEY.trim();
const base = 'https://generativelanguage.googleapis.com/v1beta';
const retryable = (status: number) => status === 408 || status === 429 || status >= 500;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function redacted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redacted);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, /key|token|password|authorization|credential/i.test(key) ? '[REDACTED]' : redacted(child)]));
  if (typeof value !== 'string') return value;
  return value.replaceAll(apiKey, '[REDACTED]').replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[REDACTED MongoDB URI]').replace(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g, '[REDACTED EMAIL]');
}

function headersOf(headers: Headers) {
  const names = ['retry-after', 'date', 'x-request-id', 'x-goog-request-id', 'x-guploader-uploadid', 'x-cloud-trace-context', 'traceparent', 'server-timing'];
  return Object.fromEntries(names.flatMap(name => { const value = headers.get(name); return value ? [[name, value]] : []; }));
}

function retryAfterMs(value: string | null) {
  if (!value) return undefined;
  if (/^\d+(?:\.\d+)?s$/.test(value)) return Math.max(0, Number(value.slice(0, -1)) * 1000);
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

async function probe(label: string, url: string, body?: unknown) {
  const attempts: unknown[] = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const startedAt = new Date();
    const started = Date.now();
    let response: Response;
    try {
      response = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'x-goog-api-key': apiKey, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25_000) });
    } catch (error) {
      const record = { startedAt: startedAt.toISOString(), latencyMs: Date.now() - started, networkError: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unavailable' };
      attempts.push(record);
      if (attempt === 0) { await wait(500 + Math.floor(Math.random() * 350)); continue; }
      console.log(JSON.stringify({ label, attempts }));
      return { ok: false, payload: undefined, attempts };
    }
    const finishedAt = new Date();
    const latencyMs = Date.now() - started;
    let payload: unknown;
    try { payload = await response.json(); } catch { payload = { body: '[non-JSON response]' }; }
    const errorDetails = payload && typeof payload === 'object' ? (payload as { error?: { details?: Array<{ '@type'?: string; retryDelay?: unknown }> } }).error?.details ?? [] : [];
    const retryInfo = errorDetails.find(detail => detail['@type']?.endsWith('.RetryInfo'))?.retryDelay;
    const retryAfter = response.headers.get('retry-after') ?? (typeof retryInfo === 'string' ? retryInfo : null);
    const providerDelayMs = retryAfterMs(retryAfter);
    const retryMs = providerDelayMs ?? Math.min(4000, 500 * (2 ** attempt)) + Math.floor(Math.random() * 350);
    const retryWithinDiagnosticBound = providerDelayMs === undefined || providerDelayMs <= 5000;
    attempts.push({ startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), latencyMs, status: response.status, headers: headersOf(response.headers), ...(retryInfo ? { providerRetryDelay: retryInfo } : {}), ...(response.ok ? {} : { body: redacted(payload) }) });
    if (response.ok || !retryable(response.status) || attempt === 1 || !retryWithinDiagnosticBound) {
      console.log(JSON.stringify({ label, attempts }));
      return { ok: response.ok, payload, attempts };
    }
    try { await response.body?.cancel(); } catch { /* JSON was already consumed for the diagnostic record. */ }
    await wait(Math.min(retryMs, 5000));
  }
  return { ok: false, payload: undefined, attempts };
}

console.log(JSON.stringify({ env: { geminiApiKeyConfigured: true, configuredModel: env.GEMINI_MODEL }, retryPolicy: { maxAttempts: 2, exponentialBackoff: true, jitter: true, permanent4xxRetried: false } }));
const listed = await probe('list_models', `${base}/models?pageSize=1000`);
const models = listed.payload && typeof listed.payload === 'object' ? (listed.payload as { models?: Array<{ name?: string; version?: string; supportedGenerationMethods?: string[] }> }).models ?? [] : [];
const generateModels = models.filter(model => model.name && model.supportedGenerationMethods?.includes('generateContent'));
const current = generateModels.find(model => model.name === `models/${env.GEMINI_MODEL}` || model.name?.endsWith(`/${env.GEMINI_MODEL}`));
const alternative = [...generateModels].filter(model => model !== current && !/live|tts|image|embedding/i.test(model.name ?? '')).sort((left, right) => {
  const rank = (name: string) => name === 'models/gemini-2.5-flash' ? 0 : name === 'models/gemini-flash-latest' ? 1 : name === 'models/gemini-3-flash-preview' ? 2 : 5;
  return rank(left.name ?? '') - rank(right.name ?? '');
})[0];
console.log(JSON.stringify({ label: 'model_catalogue', configuredModel: current ? { name: current.name, version: current.version, supportsGenerateContent: true } : null, alternativeCandidate: alternative ? { name: alternative.name, version: alternative.version, supportsGenerateContent: true } : null, generateContentModelCount: generateModels.length }));

const declaration = { name: 'diagnostic_ping', description: 'Return the exact supplied value.', parameters: { type: 'object', properties: { value: { type: 'string', description: 'Value to return' } }, required: ['value'] } };
type FunctionProbeResponse = { candidates?: Array<{ content?: { parts?: Array<{ functionCall?: { name?: string; id?: string; args?: Record<string, unknown> } }> } }> };
async function checkFunctions(candidate: { name?: string }, label: string) {
  if (!candidate.name) return { model: undefined, functionCall: false };
  const modelId = candidate.name.replace(/^models\//, '');
  const body = { systemInstruction: { parts: [{ text: 'Call the diagnostic_ping function exactly once.' }] }, contents: [{ role: 'user', parts: [{ text: 'Use diagnostic_ping with value "twiggy-check".' }] }], tools: [{ functionDeclarations: [declaration] }], toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['diagnostic_ping'] } }, generationConfig: { maxOutputTokens: 128 } };
  const result = await probe(label, `${base}/models/${encodeURIComponent(modelId)}:generateContent`, body);
  const candidates = result.payload && typeof result.payload === 'object' ? (result.payload as FunctionProbeResponse).candidates ?? [] : [];
  const call = candidates.flatMap(candidate => candidate.content?.parts ?? []).map(part => part.functionCall).find(Boolean);
  console.log(JSON.stringify({ label: `${label}_verification`, model: modelId, functionCallReturned: Boolean(call), functionName: call?.name, functionCallIdReturned: Boolean(call?.id), argsMatched: call?.args?.value === 'twiggy-check' }));
  return { model: modelId, functionCall: Boolean(call) };
}

await checkFunctions({ name: current?.name }, 'configured_function_call');
if (alternative) await checkFunctions(alternative, 'alternative_function_call');
const providerRecommended = generateModels.find(model => model.name === 'models/gemini-3.5-flash-lite');
if (providerRecommended && providerRecommended.name !== alternative?.name) await checkFunctions({ name: providerRecommended.name }, 'provider_recommended_function_call');
