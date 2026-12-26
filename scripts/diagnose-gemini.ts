import { env } from '../backend/src/config/env.js';

type ProviderError = { error?: { code?: unknown; message?: unknown; status?: unknown; details?: unknown } };
const configuredKey = env.GEMINI_API_KEY?.trim();
if (!configuredKey) throw new Error('GEMINI_API_KEY is not configured.');
const key: string = configuredKey;
const model = env.GEMINI_MODEL;
const base = 'https://generativelanguage.googleapis.com/v1beta';

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, /key|token|password|authorization|credential/i.test(k) ? '[REDACTED]' : redact(v)]));
  }
  if (typeof value !== 'string') return value;
  return value.replaceAll(key, '[REDACTED]').replace(/AIza[\w-]{20,}/g, '[REDACTED]').replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
}

async function call(label: string, url: string, body?: unknown) {
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(45000)
    });
  } catch (error) {
    console.log(JSON.stringify({ label, networkFailure: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unavailable' }));
    return { response: null, payload: null };
  }
  let payload: unknown;
  try { payload = await response.json(); } catch { payload = { unparsedBody: '[non-JSON response]' }; }
  if (label === 'list_models' && response.ok && payload && typeof payload === 'object') {
    const found = (payload as { models?: Array<Record<string, unknown>> }).models?.find(item => item.name === `models/${model}` || String(item.name ?? '').endsWith(`/${model}`));
    console.log(JSON.stringify({ label, status: response.status, ok: response.ok, selectedModel: found ? redact({ name: found.name, version: found.version, supportedGenerationMethods: found.supportedGenerationMethods }) : null }));
  } else if (response.ok && payload && typeof payload === 'object') {
    const candidates = (payload as { candidates?: Array<{ finishReason?: string; content?: { role?: string; parts?: Array<Record<string, unknown>> } }> }).candidates ?? [];
    console.log(JSON.stringify({ label, status: response.status, ok: true, candidates: candidates.map(candidate => ({ finishReason: candidate.finishReason, role: candidate.content?.role, parts: candidate.content?.parts?.map(part => ({ type: Object.keys(part).filter(k => k !== 'thoughtSignature').join(','), text: typeof part.text === 'string' ? part.text.slice(0, 120) : undefined, functionName: (part.functionCall as { name?: string } | undefined)?.name })) })) }));
  } else {
    const obj = payload && typeof payload === 'object' ? payload as ProviderError : {};
    const error = obj.error;
    console.log(JSON.stringify({ label, status: response.status, ok: response.ok, providerError: error ? redact({ code: error.code, message: error.message, status: error.status, details: error.details }) : redact(payload) }, null, 2));
  }
  return { response, payload };
}

console.log(JSON.stringify({ configured: true, model, endpoint: `${base}/models/${encodeURIComponent(model)}:generateContent`, method: 'POST', auth: 'x-goog-api-key header [REDACTED]' }));
await call('list_models', `${base}/models?pageSize=1000`);

const generateUrl = `${base}/models/${encodeURIComponent(model)}:generateContent`;
const basic = { systemInstruction: { parts: [{ text: 'Reply briefly and safely.' }] }, contents: [{ role: 'user', parts: [{ text: 'Reply with the single word OK.' }] }], generationConfig: { maxOutputTokens: 1200 } };
await call('text_only_fixed_client_shape', generateUrl, basic);
const functionBody = {
  systemInstruction: { parts: [{ text: 'Use the lookup tool when it matches the request.' }] },
  contents: [{ role: 'user', parts: [{ text: 'Use the lookup tool for the word menu.' }] }],
  tools: [{ functionDeclarations: [{ name: 'lookup_menu', description: 'Look up a menu by restaurant name.', parameters: { type: 'OBJECT', properties: { restaurant: { type: 'STRING', description: 'Restaurant name' } }, required: ['restaurant'] } }] }],
  toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
  generationConfig: { maxOutputTokens: 1200 }
};
const functionTurn = await call('function_calling_defaults', generateUrl, functionBody);
if (functionTurn.response?.ok && functionTurn.payload && typeof functionTurn.payload === 'object') {
  const candidate = (functionTurn.payload as { candidates?: Array<{ content?: { parts?: Array<Record<string, unknown>> } }> }).candidates?.[0];
  const parts = candidate?.content?.parts ?? [];
  const functionCall = parts.find(part => part.functionCall) as { functionCall?: { name?: string } } | undefined;
  if (functionCall?.functionCall?.name) {
    const returnedId = (functionCall as { functionCall?: { id?: string } }).functionCall?.id;
    await call('function_response_roundtrip', generateUrl, { ...functionBody, contents: [functionBody.contents[0], candidate?.content, { role: 'user', parts: [{ functionResponse: { ...(returnedId ? { id: returnedId } : {}), name: functionCall.functionCall.name, response: { result: 'Found the menu.' } } }] }] });
  }
}
