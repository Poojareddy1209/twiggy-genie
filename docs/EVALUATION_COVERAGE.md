# Evaluation coverage checklist

This is the working acceptance tracker for implementation. The official point-by-point checklist was not present in the workspace, so this maps the supplied project requirements without inventing point values. Replace or align rows when the official checklist is supplied. A status is marked **Verified** only after the named test or command has actually passed.

## Current coverage

| Requirement | Evidence | Status |
|---|---|---|
| Dataset source schemas and IDs preserved | `tests/dataset.test.ts`; `npm run validate:dataset` | Verified |
| Dataset counts and 25 dishes per restaurant | Validation command and seed dry run | Verified (source/dry run only) |
| Allergen arrays parsed and validated | Dataset test for `D0003` and invalid structure test | Verified for source import validation |
| Duplicate prevention | Insert-missing rerun test keyed by original IDs; successful live seed preserved source-ID counts | Verified |
| MongoDB persisted counts and relationships | Live seed verified 120/3,000 and 25 dishes per restaurant | Verified |
| JWT verification and per-user cart/order isolation | `tests/commerce-api.test.ts` | Verified |
| Commerce API filtering, menu, cart, preview, placement, retrieval, cancellation, lifecycle | `tests/commerce-api.test.ts`; `npm run smoke:api`; `npm run test:acceptance` | Verified (46 backend tests incl. deterministic `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` simulator) |
| MCP bearer auth and Streamable HTTP initialization | `tests/mcp.test.ts` (valid and invalid/missing bearer checks; official SDK client initialization) | Verified |
| MCP tool schemas and all eight tool flows | `tests/mcp.test.ts` (listTools and SDK calls to search, menu, add, view, preview, place, track, cancel) | Verified |
| MCP user isolation | `tests/mcp.test.ts` (cart separation and wrong-user confirmation rejection) | Verified |
| MCP diet, allergens, closed restaurants, invalid/expired/stale confirmations | `tests/mcp.test.ts`; service-level lifecycle coverage in `tests/commerce-api.test.ts` | Verified for exercised scenarios |
| MCP confirmation replay and cancellation lifecycle restrictions | `tests/mcp.test.ts` (replayed placement and repeated cancellation rejected); lifecycle tests in `tests/commerce-api.test.ts` | Verified for exercised scenarios |
| Gemini function-calling REST client and secret handling | `tests/agent.test.ts` (mock fetch; server-only API-key header, retry, missing-key error) | Verified against mocks; live provider unverified |
| Agent uses actual MCP tools, JWT forwarding, and bounded orchestration | `tests/agent.test.ts` (real Streamable HTTP MCP endpoint/client; duplicate suppression; call/round limit code) | Verified against mocked model and actual MCP protocol |
| Natural language search/menu/cart/preview and explicit order confirmation | `tests/agent.test.ts` (multi-turn flow; preview asks; `place_order` only after current explicit confirmation; server-stored ID overrides model ID) | Verified against mocked model and actual MCP protocol |
| Agent dietary, allergen, budget and prompt-injection safeguards | `tests/agent.test.ts` (MCP rejection results fed back; injection remains untrusted tool data) | Verified for exercised scenarios |
| Conversation ownership, history persistence, JSON/SSE activity events | `tests/agent.test.ts` (mock store; API route ownership and SSE event checks) | Verified against injected store |
| Live Gemini model behavior | `scripts/diagnose-gemini-availability.ts`; `scripts/live-gemini-mcp-roundtrip.ts`; 8-tool schema probe | Verified on `gemini-3.5-flash-lite` (HTTP 200; 23.3s search+menu MCP roundtrip; all 8 tool schemas HTTP 200); `gemini-3.8-flash` free-tier daily quota (20/day) exhausted |
| React/Vite frontend pages and responsive theme | Frontend routes and responsive CSS in `frontend/src`; `npm run build:frontend` | Implemented; manual browser/device review not run |
| Frontend chat, SSE events, cards and confirmation action | `frontend/src/test/api.test.ts`, `frontend/src/test/components.test.tsx`; `npm run test:frontend` | Verified with mocked API stream |
| Frontend restaurant/menu/cart rendering and API behavior | `frontend/src/test/api.test.ts`, `frontend/src/test/components.test.tsx` | Partial (API helpers/cards tested; full browser journey not run) |
| Frontend authentication integration | `tests/auth-profile.test.ts`; `frontend/src/test/api.test.ts`; `POST /api/auth/signup`, `POST /api/auth/login`, profile GET/PATCH | Verified in API/client tests; live account requests were exercised in the disposable Atlas flow |
| Confirmation ownership, expiry, mutation, high-value acknowledgement, and replay enforcement | `tests/commerce-api.test.ts` | Verified against injected repository contract |
| Dietary/allergen/budget/closed-restaurant server guards | `tests/commerce-api.test.ts` | Verified against injected repository contract |
| Gemini multi-turn Genie and explicit confirmation | `tests/agent.test.ts` deterministic model flow through actual MCP transport | Verified for simulated scenarios; live model behavior pending |
| Signup/login and profile update lifecycle | `tests/auth-profile.test.ts`; secure scrypt hashes; JWT ownership and validation | Verified (5 automated tests) |
| Live commerce flow on MongoDB Atlas | `npm run live:integration`; temporary test account; search, menu, cart, preview, place, track, cancel, MCP search/menu; cleanup in `finally` | Verified in this run; internal test order only, no external fulfillment |
| Sample-intent evaluation (40 supplied; requested 25 minimum) | `npm run evaluate:intents -- --limit=25 --pace-ms=4300`; [FINAL_EVALUATION_REPORT.md](./FINAL_EVALUATION_REPORT.md) | **Completed** on `gemini-3.5-flash-lite`: 25/25 executed, 13 passed, 12 inconclusive, 0 failed, 0 blocked; 0 diet/allergen/budget/unauthorized-order/confirmation violations |
| Repeatable E2E acceptance test | `npm run test:acceptance` (`scripts/acceptance-e2e.ts`) | Verified: REST + Gemini MCP conversational flow, preview, placement, tracking, cancellation, and cleanup (`0` remaining records) |
| Live Gemini model verification | `scripts/live-gemini-mcp-roundtrip.ts` and `docs/GEMINI_REQUEST_DIAGNOSTIC.md` | Verified on `gemini-3.5-flash-lite` |
| Local hidden MCP simulations (15 scenarios) | `npm run test:hidden`; dedicated suite `tests/hidden/hidden-mcp.test.ts` through the official MCP client/Streamable HTTP | Verified: 15/15 local simulations; not the external hidden suite |
| Deployment instructions and production readiness | `docs/DEPLOYMENT.md`; `/health` DB readiness; eval token disabled in production | Documented/prepared; no deployment performed |
| Dependency security audit | `npm audit` after Zod 4.6.7 and Mongoose 9.13.6 upgrades | Verified: 0 advisories |
| Secret handling and repository history | `.env` ignored by `.gitignore`; non-env source scan found no credential patterns; workspace has no `.git` directory | Current-file checks passed; tracked-secret history cannot be checked |

## Milestone gate

For each milestone, update the evidence column with exact commands and test names. Keep unimplemented or environment-blocked requirements pending. Do not report an overall score until the official scoring rubric is available and each scored criterion has evidence.
