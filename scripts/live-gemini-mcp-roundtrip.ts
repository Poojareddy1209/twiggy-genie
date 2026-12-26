import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { env } from '../backend/src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../backend/src/db/connect.js';
import { createApp } from '../backend/src/app.js';
import { User } from '../backend/src/models/User.js';
import { Cart } from '../backend/src/models/Cart.js';
import { Confirmation } from '../backend/src/models/Confirmation.js';
import { Order } from '../backend/src/models/Order.js';
import { Conversation } from '../backend/src/models/Conversation.js';
import { GeminiRestClient, type GeminiContent, type GeminiFunctionDeclaration } from '../backend/src/agent/geminiClient.js';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

if (env.NODE_ENV === 'production') throw new Error('Refusing live diagnostics in production.');
if (!env.GEMINI_API_KEY?.trim()) throw new Error('GEMINI_API_KEY is not configured.');

const email = `twiggy-gemini-mcp-${randomUUID()}@example.invalid`;
let userId: string | undefined;
let server: ReturnType<typeof createServer> | undefined;
const started = Date.now();
console.log(JSON.stringify({ environment: { geminiKeyConfigured: true, model: env.GEMINI_MODEL, nodeEnv: env.NODE_ENV }, retries: 'One retry for transient provider errors/timeouts' }));
let lastProviderError: unknown;
let lastRequestShape: unknown;

function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, /key|token|password|authorization|credential/i.test(key) ? '[REDACTED]' : sanitize(child)]));
  if (typeof value !== 'string') return value;
  return value.replaceAll(env.GEMINI_API_KEY ?? '', '[REDACTED]').replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[REDACTED MongoDB URI]').replace(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g, '[REDACTED EMAIL]');
}

function toolPayload(result: { structuredContent?: unknown; content?: Array<{ type?: string; text?: string }> }) {
  if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent as Record<string, unknown>;
  const text = result.content?.find(part => part.type === 'text')?.text;
  if (!text) return {};
  try { const parsed: unknown = JSON.parse(text); return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : { result: parsed }; }
  catch { return { result: text }; }
}

function findRows(value: Record<string, unknown>, key: string): Record<string, unknown>[] {
  const candidate = value[key] ?? value.result;
  return Array.isArray(candidate) ? candidate.filter(row => row && typeof row === 'object') as Record<string, unknown>[] : [];
}

async function discoverAndExecute(
  model: GeminiRestClient,
  client: Client,
  declaration: GeminiFunctionDeclaration,
  toolName: string,
  prompt: string,
  instruction: string
) {
  const initial = await model.generate({ contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [declaration], systemInstruction: instruction });
  const modelContent = initial.candidates?.[0]?.content;
  const returnedParts = modelContent?.parts;
  const call = returnedParts?.map(part => part.functionCall).find(Boolean);
  if (!returnedParts || !call) throw new Error(`${toolName}: Gemini did not return a function call.`);
  if (call.name !== toolName) throw new Error(`${toolName}: Gemini selected an unexpected function.`);
  const executed = await client.callTool({ name: toolName, arguments: call.args ?? {} });
  if (executed.isError) throw new Error(`${toolName}: the authenticated MCP tool returned an error.`);
  const responseData = toolPayload(executed);
  const followupContents: GeminiContent[] = [
    { role: 'user', parts: [{ text: prompt }] },
    { role: 'model', parts: returnedParts },
    { role: 'user', parts: [{ functionResponse: { ...(call.id ? { id: call.id } : {}), name: call.name, response: responseData } }] }
  ];
  const final = await model.generate({ contents: followupContents, tools: [declaration], systemInstruction: `${instruction} The tool has already completed. Respond in natural language from its result; do not call a function again.` });
  const finalParts = final.candidates?.[0]?.content?.parts ?? [];
  if (finalParts.some(part => part.functionCall)) throw new Error(`${toolName}: Gemini requested another function instead of returning a final response.`);
  const finalText = finalParts.map(part => part.text ?? '').join('').trim();
  if (!finalText) throw new Error(`${toolName}: Gemini returned no final natural-language response.`);
  return { args: call.args ?? {}, hadCallId: Boolean(call.id), payload: responseData, finalText, modelUsed: initial.modelUsed, finalModelUsed: final.modelUsed };
}

try {
  await connectDatabase(env.MONGODB_URI);
  server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server!.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const signup = await fetch(`${base}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: `Gemini-MCP-${randomUUID()}-SafeTest`, name: 'Temporary Gemini MCP Verification', diet: 'veg', allergens: [], city: 'Bengaluru', defaultBudget: 100_000, deliveryAddress: { line1: 'Temporary Diagnostic Address', city: 'Bengaluru' } })
  });
  const account = await signup.json().catch(() => ({})) as Record<string, any>;
  if (!signup.ok || typeof account.token !== 'string' || typeof account.profile?.id !== 'string') throw new Error(`Temporary test account creation failed (${signup.status}).`);
  const token = account.token as string;
  userId = account.profile.id as string;

  const client = new Client({ name: 'twiggy-live-gemini-mcp-roundtrip', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } });
  try {
    await client.connect(transport);
    const listed = await client.listTools();
    const declarations = listed.tools.filter(tool => ['search_restaurants', 'get_menu'].includes(tool.name)).map(tool => ({ name: tool.name, description: tool.description, parameters: tool.inputSchema as Record<string, unknown> }));
    const searchDeclaration = declarations.find(tool => tool.name === 'search_restaurants');
    const menuDeclaration = declarations.find(tool => tool.name === 'get_menu');
    if (!searchDeclaration || !menuDeclaration) throw new Error('Actual MCP endpoint did not expose search_restaurants and get_menu.');

    const model = new GeminiRestClient({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, fallbackModels: env.GEMINI_FALLBACK_MODELS, timeoutMs: env.GEMINI_TIMEOUT_MS, fetcher: async (input, init) => {
      const rawBody = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, any> : {};
      lastRequestShape = {
        endpoint: String(input), method: init?.method,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': '[REDACTED]' },
        body: {
          systemInstruction: { parts: [{ text: '[REDACTED system instruction/profile]' }] },
          contents: Array.isArray(rawBody.contents) ? rawBody.contents.map((content: Record<string, any>) => ({ role: content.role, parts: Array.isArray(content.parts) ? content.parts.map((part: Record<string, any>) => Object.fromEntries(Object.entries(part).map(([key, value]) => [key, key === 'text' ? '[REDACTED prompt/tool text]' : sanitize(value)]))) : [] })) : [],
          tools: Array.isArray(rawBody.tools) ? rawBody.tools.map((tool: Record<string, any>) => ({ functionDeclarations: tool.functionDeclarations })) : undefined,
          toolConfig: rawBody.toolConfig,
          generationConfig: rawBody.generationConfig
        }
      };
      const response = await fetch(input, init);
      if (!response.ok) {
        try { lastProviderError = sanitize((await response.clone().json()) as unknown); }
        catch { lastProviderError = { body: '[non-JSON response]' }; }
      }
      return response;
    } });
    const search = await discoverAndExecute(model, client, searchDeclaration, 'search_restaurants', 'Find open restaurants in Bengaluru. Use the search_restaurants function.', 'Call the named function with the requested city and open status.');
    const restaurants = findRows(search.payload, 'restaurants');
    const selected = restaurants[0];
    const restaurantId = typeof selected?.id === 'string' ? selected.id : typeof selected?.restaurant_id === 'string' ? selected.restaurant_id : undefined;
    if (!restaurantId) throw new Error('The live MCP search result contained no restaurant ID for menu retrieval.');

    const menu = await discoverAndExecute(model, client, menuDeclaration, 'get_menu', `Retrieve the menu for restaurant ${restaurantId} using the get_menu function.`, 'Call get_menu for exactly the restaurant ID requested.');
    const dishes = findRows(menu.payload, 'dishes');
    if (dishes.length === 0) throw new Error('The live MCP menu response contained no dishes.');
    console.log(JSON.stringify({ status: 'passed', configuredModel: env.GEMINI_MODEL, endpoint: 'POST /v1beta/models/{model}:generateContent', search: { functionCall: true, modelUsed: search.modelUsed, finalModelUsed: search.finalModelUsed, toolExecutedByOfficialMcpClient: true, correctCallIdReturned: search.hadCallId, restaurantCount: restaurants.length, finalResponsePreview: search.finalText.slice(0, 220) }, menu: { functionCall: true, modelUsed: menu.modelUsed, finalModelUsed: menu.finalModelUsed, toolExecutedByOfficialMcpClient: true, correctCallIdReturned: menu.hadCallId, restaurantId, dishCount: dishes.length, finalResponsePreview: menu.finalText.slice(0, 220) }, retries: 'GeminiRestClient uses bounded exponential backoff with jitter and falls back only after transient failures', elapsedMs: Date.now() - started }));
  } finally {
    await client.close().catch(() => undefined);
  }
} catch (error) {
  const candidate = error as { code?: string; providerStatus?: number; providerHint?: string; name?: string };
  console.error(JSON.stringify({ status: 'failed', code: candidate.code ?? candidate.name ?? 'LIVE_DIAGNOSTIC_FAILED', providerStatus: candidate.providerStatus, providerHint: candidate.providerHint, providerBody: lastProviderError, outgoingRequest: lastRequestShape, elapsedMs: Date.now() - started }));
  process.exitCode = 1;
} finally {
  if (userId) {
    await Promise.all([Cart.deleteMany({ userId }), Confirmation.deleteMany({ userId }), Order.deleteMany({ userId }), Conversation.deleteMany({ userId })]);
    await User.deleteOne({ _id: userId, email });
    const remaining = await Promise.all([User.countDocuments({ _id: userId, email }), Cart.countDocuments({ userId }), Confirmation.countDocuments({ userId }), Order.countDocuments({ userId }), Conversation.countDocuments({ userId })]);
    if (remaining.some(count => count !== 0)) {
      console.error(JSON.stringify({ cleanup: 'failed', remainingRecords: remaining.reduce((sum, count) => sum + count, 0) }));
      process.exitCode = 1;
    } else console.log(JSON.stringify({ cleanup: 'verified', remainingRecords: 0 }));
  }
  if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  if (mongooseReady()) await disconnectDatabase().catch(() => undefined);
}

function mongooseReady() { return Boolean((User.db as { readyState?: number }).readyState); }
