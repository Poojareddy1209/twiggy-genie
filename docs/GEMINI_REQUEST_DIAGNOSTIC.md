# Gemini request diagnostic

## Safe live evidence

- The root environment loader returned the configured-state boolean without printing `GEMINI_API_KEY`.
- The request URL assembled by the client is `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent`; the key is sent in the `x-goog-api-key` header.
- `GET https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000` returned HTTP 200. `models/gemini-3.8-flash` was present, version `3.0`, with `generateContent` in `supportedGenerationMethods`.
- A minimal text-only request with the same model and key returned HTTP 200 and a model response.
- The first live function-call probe returned HTTP 400; the complete error and evidence-based fix are documented below. After the fix, provider attempts timed out and/or returned 503 `UNAVAILABLE`, so the live function-call response and MCP roundtrip remain unverified.

## Redacted production request shape

The previous `GeminiRestClient` request had this JSON structure. Private prompt/profile and conversation text, and all credentials, are represented by placeholders; those values were not written to logs:

```json
{
  "systemInstruction": { "parts": [{ "text": "[REDACTED system instruction and profile]" }] },
  "contents": [
    { "role": "user", "parts": [{ "text": "[REDACTED user content]" }] },
    { "role": "model", "parts": [{ "text": "[REDACTED assistant content]" }] }
  ],
  "tools": [{ "functionDeclarations": "[the eight MCP tool declarations and input schemas]" }],
  "toolConfig": { "functionCallingConfig": { "mode": "AUTO" } },
  "generationConfig": { "temperature": 0.2, "maxOutputTokens": 1200 }
}
```

The request has the expected `generateContent` endpoint and top-level fields. Gemini 3.8 model guidance says to remove deprecated sampling parameters including `temperature`, `top_p`, and `top_k`. The client now sends only `maxOutputTokens` in `generationConfig`. No explicit `thinkingConfig` was sent; the model's default thinking level is used.

## Function-call message structure

The agent appends the model's returned content, including any opaque thought signature, then adds the tool result as a `user` content turn with `functionResponse`. `user` is the role used in Google's GenerateContent function-calling examples. The implementation previously omitted the optional function call identifier from the matching response. It now carries `functionCall.id` to `functionResponse.id` when Gemini supplies one.

The exact historical HTTP 400 cause cannot be recovered: the prior client intentionally retained only a safe status and broad category, and discarded the provider response body. The focused checks performed here did not reproduce an HTTP 400: ListModels and the minimal request succeeded, while other provider requests timed out or received 503. Therefore the deprecated temperature parameter is a documented request defect and was removed, but it is not proven to be the exact cause of that historical 400. MCP function-schema acceptance against a live successful function-call request also remains unverified.

## Regression coverage

`tests/agent.test.ts` asserts the exact redacted request envelope sent by the REST client, checks that `temperature` is absent, and verifies that function response turns preserve the returned call ID. Provider payloads and credentials are not included in normal application errors or logs.

## Live MCP roundtrip follow-up

The focused runner `scripts/live-gemini-mcp-roundtrip.ts` created a temporary test user, connected an official MCP client to the actual local Streamable HTTP endpoint, and requested the live MCP tool declarations. That request reached Gemini and reproduced the earlier HTTP 400. Google returned the following complete error structure:

```json
{
  "error": {
    "code": 400,
    "message": "Invalid JSON payload received. Unknown name \"$schema\" at 'tools[0].function_declarations[0].parameters': Cannot find field.",
    "status": "INVALID_ARGUMENT",
    "details": [{
      "@type": "type.googleapis.com/google.rpc.BadRequest",
      "fieldViolations": [{
        "field": "tools[0].function_declarations[0].parameters",
        "description": "Invalid JSON payload received. Unknown name \"$schema\" at 'tools[0].function_declarations[0].parameters': Cannot find field."
      }]
    }]
  }
}
```

The matching redacted request used `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent`, one `search_restaurants` declaration, `toolConfig.functionCallingConfig.mode = AUTO`, and `generationConfig.maxOutputTokens = 1200`. Its parameters were MCP JSON Schema with `type: object`, the four expected properties, and a top-level `$schema` URL. Prompt, system/profile text, and the API key were redacted.

The smallest fix strips `$schema` recursively from tool parameter schemas before sending them to Gemini. After that fix, the same request no longer returned the schema HTTP 400, but Gemini timed out and then returned HTTP 503 `UNAVAILABLE` under the bounded retry. The test account and owned records were verified removed after both runs. MCP initialization/tool listing succeeded; Gemini did not return a function call, so no MCP search/menu tool was executed by Gemini and the end-to-end function roundtrip remains **incomplete**.

The final evaluation report remains unchanged with respect to the old 25-intent run; the evaluation was not rerun.

## Provider availability and verified fallback

The availability probe used `GET /v1beta/models?pageSize=1000` and recorded UTC timestamps, latency, `Date`, `server-timing`, `Retry-After`, and common request-ID headers. No `Retry-After` or request-ID header was present in the observed Google responses; only `Date` and `server-timing` were returned.

| UTC time | Probe | Result | Provider metadata |
|---|---|---|---|
| 2026-12-26 05:42:20.299–05:42:20.609 | ListModels | HTTP 200, 310 ms; 54 models advertised `generateContent`; `gemini-3.8-flash` version 3.0 was present | `server-timing: gfet4t7; dur=114` |
| 2026-12-26 05:42:20.624–05:42:20.825 | Forced function call on `gemini-3.8-flash` | HTTP 429, 201 ms, `RESOURCE_EXHAUSTED` | `server-timing: gfet4t7; dur=103`; no request ID or `Retry-After`; Google body gave `RetryInfo.retryDelay: 8259s` |
| 2026-12-26 05:42:20.829–05:42:21.046 | Forced function call on catalogue-listed `gemini-2.5-flash` | HTTP 404, 217 ms, `NOT_FOUND` | Google said it is no longer available to new users and recommended `gemini-3.5-flash-lite` |
| 2026-12-26 05:42:21.048–05:42:24.572 | Forced function call on provider-recommended `gemini-3.5-flash-lite` | HTTP 200, 3,524 ms; returned `diagnostic_ping`, matching argument, and a function-call ID | `server-timing: gfet4t7; dur=3503`; no request ID or `Retry-After` |

The complete current Gemini 3.8 quota error body was:

```json
{
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to https://aistudio.google.com/rate-limit.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash, description: Generate content requests per day limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.\nPlease retry in 2h17m39.592156446s.",
    "status": "RESOURCE_EXHAUSTED",
    "details": [
      { "@type": "type.googleapis.com/google.rpc.Help", "links": [{ "description": "Learn more about Gemini API quotas", "url": "https://aistudio.google.com/docs/rate-limits" }] },
      { "@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [{ "description": "Generate content requests per day limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.", "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests", "quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier", "quotaDimensions": { "model": "gemini-3.8-flash", "location": "global" }, "quotaValue": "20" }] },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "8259s" }
    ]
  }
}
```

This 429 is **daily free-tier quota exhaustion**, not generic overload or a momentary rate spike. Earlier 503 probes did return a separate transient high-demand response: HTTP 503 `UNAVAILABLE`, message “This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.” That 503 had `Date` and `server-timing` headers, no request ID or `Retry-After`. The provider's 404 for Gemini 2.5 Flash is model-specific unavailability for new users.

The app now supports comma-separated `GEMINI_FALLBACK_MODELS`. It has a bounded single retry per model, exponential backoff with jitter, and a 3-second retry-delay cap; it honors HTTP `Retry-After` and Google `RetryInfo` within that cap. When Google recommends a longer retry delay, it skips an immediate retry and moves to a configured fallback. Permanent 4xx request errors are not retried. Fallback models are only used after transient provider failures, and the application does not hardcode the fallback list. The root `.env` was not changed; add `GEMINI_FALLBACK_MODELS=gemini-3.5-flash-lite` there to enable the verified fallback outside the diagnostic run.

With that fallback supplied only in the diagnostic process environment and a 10-second attempt timeout, the actual MCP workflow passed at 2026-12-26 around 05:40:53–05:41:09 UTC:

- The official MCP client initialized against the authenticated local Streamable HTTP `/mcp` endpoint.
- Gemini selected `search_restaurants`; the official client executed it and returned 18 open Bengaluru restaurants. Gemini received a function response carrying the returned call ID and produced a final natural-language response.
- Gemini selected `get_menu` for `R001`; the official client executed it and returned 25 dishes. Gemini received the matching function response ID and produced a final natural-language response.
- Both initial and follow-up generation requests used `gemini-3.5-flash-lite` after transient primary-model failures. The workflow took about 16 seconds, created no order, and verified removal of the temporary account and owned records.

The configurable fallback is wired through the shared environment loader and Express app. Regression tests cover fallback selection, quota `RetryInfo` handling, bounded exponential jitter, model metadata, and no retry on permanent 4xx responses.

## Credential status during the 25-intent run

The fallback setting was appended to the root `.env` without reading or rewriting the existing key or database URI. The evaluator then attempted the first intent and received provider HTTP 401 before any MCP tool call. A follow-up ListModels probe at `2026-12-26T06:01:05.383Z` completed in 328 ms with HTTP 401. Google’s complete safe error fields were:

```json
{
  "error": {
    "code": 401,
    "message": "API key not valid. Please pass a valid API key.",
    "status": "UNAUTHENTICATED",
    "details": [{
      "@type": "type.googleapis.com/google.rpc.ErrorInfo",
      "reason": "ACCESS_TOKEN_TYPE_UNSUPPORTED",
      "metadata": {
        "method": "google.ai.generativelanguage.v1beta.ModelService.ListModels",
        "service": "generativelanguage.googleapis.com"
      }
    }]
  }
}
```

The response had `Date: Sat, 26 Dec 2026 06:01:05 GMT` and `server-timing: gfet4t7; dur=60`; no request-ID or `Retry-After` header was present. This is a credential rejection, not quota exhaustion, service load, or a model fallback condition. The evaluator recorded one failed intent, 24 blocked intents, zero tool executions, and did not count any scenario as passed. Do not rerun it until Google accepts the configured key again.

## Resolution: fresh key, 8-schema fix, and completed 25-intent run (`2026-12-26 06:21–06:56 UTC`)

1. **Key verification (`06:21:28–06:21:34 UTC`):** After updating `GEMINI_API_KEY` in `.env`, `ListModels` returned HTTP 200 (381 ms; 54 `generateContent` models), `gemini-3.8-flash` returned HTTP 429 (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`, limit 20/day), `gemini-2.5-flash` returned HTTP 404, and `gemini-3.5-flash-lite` returned HTTP 200 (740 ms) with `diagnostic_ping` and `functionCall.id`.
2. **Live MCP roundtrip (`06:30 UTC`):** `scripts/live-gemini-mcp-roundtrip.ts` with `GEMINI_MODEL=gemini-3.5-flash-lite` passed (`elapsedMs: 23339`): `search_restaurants` (18 restaurants) and `get_menu` (`R001`, 25 dishes) both executed through `@modelcontextprotocol/client`, preserved `functionCall.id`, generated final natural-language responses, and verified 0 leftover records.
3. **All 8 MCP tool schemas (`06:31–06:32 UTC`):** Probing all 8 `tools/list` declarations returned HTTP 400 `INVALID_ARGUMENT` on `preview_order` (`exclusiveMinimum` on `budget` and nested `additionalProperties` on `deliveryAddress`). `stripUnsupportedSchemaMetadata` in `backend/src/agent/geminiClient.ts` was updated to strip `additionalProperties` and `exclusiveMinimum` (mapping integer `exclusiveMinimum: n` to `minimum: n + 1` when `minimum` is unset). Re-probing all 8 declarations returned **HTTP 200** (3,583 ms).
4. **25-intent evaluation (`06:48–06:56 UTC`):** With adaptive per-call pacing (`--pace-ms=4300`) to respect free-tier RPM limits on `gemini-3.5-flash-lite`, `scripts/evaluate-intents.ts` completed **25/25** scenarios (`13` passed, `12` inconclusive, `0` failed, `0` blocked, `3.44` avg tool calls, `15,204 ms` avg latency, `0` diet/allergen/budget/unauthorized-order/confirmation violations). See `docs/FINAL_EVALUATION_REPORT.md`.

## References

- [Gemini 3.8 Flash migration guidance](https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.8)
- [GenerateContent API reference: FunctionCall and FunctionResponse IDs](https://ai.google.dev/api/generate-content)
- [Gemini function calling examples](https://ai.google.dev/gemini-api/docs/function-calling)
