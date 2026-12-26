export interface GeminiFunctionDeclaration {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface GeminiPart {
  text?: string;
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  [key: string]: unknown;
}

export interface GeminiContent { role: 'user' | 'model'; parts: GeminiPart[] }
export interface GeminiResponse { candidates?: Array<{ content?: { role?: string; parts?: GeminiPart[] }; finishReason?: string }>; modelUsed?: string }
export type GeminiProviderHint = 'credential' | 'model' | 'quota' | 'rate_limit' | 'service_unavailable' | 'request_shape' | 'provider_rejected';

export interface LanguageModel {
  generate(input: { contents: GeminiContent[]; tools: GeminiFunctionDeclaration[]; systemInstruction: string; signal?: AbortSignal }): Promise<GeminiResponse>;
}

export class GeminiRequestError extends Error {
  constructor(
    public readonly code: 'GEMINI_NOT_CONFIGURED' | 'GEMINI_TIMEOUT' | 'GEMINI_UNAVAILABLE' | 'GEMINI_REJECTED',
    message: string,
    public readonly statusCode: number,
    public readonly providerStatus?: number,
    public readonly providerHint?: GeminiProviderHint,
    public readonly providerRequestId?: string,
    public readonly retryAfter?: string,
    public readonly providerLatencyMs?: number,
    public readonly model?: string
  ) {
    super(message);
    this.name = 'GeminiRequestError';
  }
}

export class GeminiRestClient implements LanguageModel {
  constructor(private readonly options: {
    apiKey?: string;
    model: string;
    fallbackModels?: string[];
    timeoutMs: number;
    maxRetries?: number;
    retryBaseDelayMs?: number;
    retryMaxDelayMs?: number;
    random?: () => number;
    sleep?: (milliseconds: number) => Promise<void>;
    fetcher?: typeof fetch;
  }) {}

  async generate(input: { contents: GeminiContent[]; tools: GeminiFunctionDeclaration[]; systemInstruction: string; signal?: AbortSignal }): Promise<GeminiResponse> {
    const apiKey = this.options.apiKey?.trim();
    if (!apiKey) throw new GeminiRequestError('GEMINI_NOT_CONFIGURED', 'AI ordering is not configured. Set GEMINI_API_KEY on the server.', 503);
    const body = {
      systemInstruction: { parts: [{ text: input.systemInstruction }] },
      contents: input.contents,
      tools: input.tools.length ? [{ functionDeclarations: input.tools.map(tool => ({ ...tool, ...(tool.parameters ? { parameters: stripUnsupportedSchemaMetadata(tool.parameters) } : {}) })) }] : undefined,
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      // Gemini 3.x deprecates sampling parameters. Keep the supported output
      // limit and let the model use its documented default sampling behavior.
      generationConfig: { maxOutputTokens: 1200 }
    };
    const fetcher = this.options.fetcher ?? fetch;
    const maxRetries = Math.max(0, Math.min(3, this.options.maxRetries ?? 1));
    const retryBaseDelayMs = this.options.retryBaseDelayMs ?? 300;
    const retryMaxDelayMs = this.options.retryMaxDelayMs ?? 3000;
    const random = this.options.random ?? Math.random;
    const sleep = this.options.sleep ?? (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)));
    const models = [...new Set([this.options.model, ...(this.options.fallbackModels ?? [])].map(model => model.trim()).filter(Boolean))];
    let lastTransientError: GeminiRequestError | undefined;
    for (const model of models) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        const startedAt = Date.now();
        const timeout = AbortSignal.timeout(this.options.timeoutMs);
        const signal = input.signal ? AbortSignal.any([timeout, input.signal]) : timeout;
        try {
          const response = await fetcher(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify(body),
            signal
          });
          const latencyMs = Date.now() - startedAt;
          let payload: unknown;
          try { payload = await response.json(); } catch { payload = undefined; }
          if (response.ok) return { ...(payload && typeof payload === 'object' ? payload as GeminiResponse : {}), modelUsed: model };
          const parsed = parseProviderError(payload);
          const providerHint = classifyProviderError(response.status, parsed.message);
          const requestId = response.headers.get('x-request-id') ?? response.headers.get('x-goog-request-id') ?? response.headers.get('x-guploader-uploadid') ?? undefined;
          const retryAfter = response.headers.get('retry-after') ?? parsed.retryAfter;
          const retryable = isRetryableStatus(response.status);
          const requestError = new GeminiRequestError(
            retryable ? 'GEMINI_UNAVAILABLE' : 'GEMINI_REJECTED',
            'The AI provider could not complete the request.',
            retryable ? 502 : 503,
            response.status,
            providerHint,
            requestId,
            retryAfter,
            latencyMs,
            model
          );
          if (!retryable) throw requestError;
          lastTransientError = requestError;
          const delay = retryDelayMs(attempt, retryAfter, retryBaseDelayMs, retryMaxDelayMs, random);
          if (attempt < maxRetries && delay !== undefined) await sleep(delay);
          else break;
        } catch (error) {
          if (error instanceof GeminiRequestError) throw error;
          if (input.signal?.aborted) throw new GeminiRequestError('GEMINI_TIMEOUT', 'The AI request was cancelled or timed out.', 504, undefined, undefined, undefined, undefined, Date.now() - startedAt, model);
          const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
          lastTransientError = new GeminiRequestError(
            timedOut ? 'GEMINI_TIMEOUT' : 'GEMINI_UNAVAILABLE',
            timedOut ? 'The AI provider timed out. Please try again.' : 'The AI provider is temporarily unavailable.',
            timedOut ? 504 : 502,
            undefined,
            timedOut ? 'service_unavailable' : undefined,
            undefined,
            undefined,
            Date.now() - startedAt,
            model
          );
          const delay = retryDelayMs(attempt, undefined, retryBaseDelayMs, retryMaxDelayMs, random);
          if (attempt < maxRetries && delay !== undefined) await sleep(delay);
          else break;
        }
      }
    }
    throw lastTransientError ?? new GeminiRequestError('GEMINI_UNAVAILABLE', 'The AI provider is temporarily unavailable.', 502);
  }
}

function isRetryableStatus(status: number) { return status === 408 || status === 429 || status >= 500; }

function retryDelayMs(attempt: number, retryAfter: string | undefined, baseMs: number, maxMs: number, random: () => number): number | undefined {
  const parsedSeconds = retryAfter ? Number(retryAfter) : Number.NaN;
  const parsedDate = retryAfter && !Number.isFinite(parsedSeconds) ? Date.parse(retryAfter) - Date.now() : Number.NaN;
  const serverDelay = Number.isFinite(parsedSeconds) ? Math.max(0, parsedSeconds * 1000) : Number.isFinite(parsedDate) ? Math.max(0, parsedDate) : undefined;
  if (serverDelay !== undefined && serverDelay > maxMs) return undefined;
  const exponential = serverDelay ?? baseMs * (2 ** attempt);
  const jitter = Math.floor(Math.max(0, Math.min(0.999999, random())) * baseMs);
  return Math.min(maxMs, exponential + jitter);
}

function stripUnsupportedSchemaMetadata(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(record)) {
    if (key === '$schema' || key === 'additionalProperties' || key === 'exclusiveMinimum') continue;
    result[key] = child && typeof child === 'object' && !Array.isArray(child) ? stripUnsupportedSchemaMetadata(child) : child;
  }
  if (record.type === 'integer' && typeof record.exclusiveMinimum === 'number' && result.minimum === undefined) {
    result.minimum = record.exclusiveMinimum + 1;
  }
  return result;
}

function parseProviderError(payload: unknown): { message: string; retryAfter?: string } {
  if (!payload || typeof payload !== 'object') return { message: '' };
  const error = (payload as { error?: { message?: unknown; details?: Array<{ '@type'?: string; retryDelay?: unknown }> } }).error;
  const retryInfo = error?.details?.find(detail => detail['@type']?.endsWith('.RetryInfo'));
  return {
    message: typeof error?.message === 'string' ? error.message : '',
    retryAfter: typeof retryInfo?.retryDelay === 'string' ? retryInfo.retryDelay.replace(/s$/, '') : undefined
  };
}

function classifyProviderError(statusCode: number, providerMessage: string): GeminiProviderHint {
  const message = providerMessage.toLowerCase();
  if (/api.?key|credential|unauthori[sz]ed|authentication/.test(message)) return 'credential';
  if (/quota|billing|resource exhausted/.test(message)) return 'quota';
  if (statusCode === 429 || /rate.?limit/.test(message)) return 'rate_limit';
  if (statusCode >= 500 || /temporarily unavailable|high demand|try again later/.test(message)) return 'service_unavailable';
  if (/model|not found|unsupported model/.test(message)) return 'model';
  if (/tool|function|schema|invalid argument|request payload/.test(message)) return 'request_shape';
  return 'provider_rejected';
}
