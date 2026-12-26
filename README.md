# Twiggy Genie

Twiggy Genie is a React food-ordering frontend with an Express/TypeScript commerce API, MongoDB Atlas persistence, authenticated Streamable HTTP MCP server, and Gemini-backed ordering agent.

## Problem & solution

- **Problem:** Conversational ordering assistants often hallucinate dish availability/prices or bypass dietary, allergen, budget, and checkout-confirmation rules when coupled directly to databases.
- **Solution:** Twiggy Genie routes all AI actions through an authenticated Model Context Protocol (`/mcp`) server backed by `CommerceService` and MongoDB Atlas. The agent never touches `CommerceService` directly; every search, menu read, cart edit, preview, placement, tracking, and cancellation is server-validated.

## Technology stack

- **Backend:** Node.js 20+, TypeScript, Express 4, Mongoose 9 (MongoDB Atlas), Zod 4, Pino, HS256 JWT + `scrypt` password hashing, `FRONTEND_URL`-allowlisted CORS.
- **MCP & AI:** `@modelcontextprotocol/server`, `@modelcontextprotocol/node`, `@modelcontextprotocol/client` (Streamable HTTP), Gemini `generateContent` REST API (`gemini-3.5-flash-lite` verified for live function calling and MCP).
- **Frontend:** React 19, Vite 8, TypeScript, Tailwind CSS 4, React Router 7, Lucide icons, Vitest + Testing Library.
- **Deployment:** Vercel (frontend), Render (backend + `/mcp`), MongoDB Atlas (database).

## Requirements

- Node.js 20 or newer
- MongoDB local or Atlas connection string

## Setup

```powershell
npm install
Copy-Item .env.example .env
```

Set `MONGODB_URI` in the project-root `.env` file, beside `package.json`. Both the backend and seed script load this same file through shared configuration. There is no localhost fallback: a missing or malformed URI stops startup with a clear error. For Atlas, use the URI from the Atlas connection dialog and ensure the deployment's network access settings permit the application host. Never commit `.env` or real credentials.

`JWT_SECRET` is required and must contain at least 32 characters. Keep it in the ignored `.env`; `.env.example` contains only a placeholder. API tokens are signed with HS256 and expire after one hour.

For AI chat, set `GEMINI_API_KEY` in the project-root `.env`. It is optional for startup and required only by `POST /api/chat`. In `backend/src/config/env.ts` and `.env.example`, `GEMINI_MODEL` defaults to `gemini-3.8-flash` and `GEMINI_FALLBACK_MODELS` is set to `gemini-3.5-flash-lite`; for live deployment and evaluation, `gemini-3.5-flash-lite` is the verified active model because `gemini-3.8-flash` is constrained by its 20/day free-tier quota. `GEMINI_TIMEOUT_MS` defaults to `20000` and is bounded to 1–120 seconds. The provider client retries transient errors at most once per configured model with exponential backoff and jitter, uses Google retry hints when available, and does not retry permanent 4xx request errors. `MCP_SERVER_URL` is optional and defaults to `http://127.0.0.1:<PORT>/mcp`; set it when the MCP endpoint is hosted at another internal URL. `FRONTEND_URL` is a comma-separated list of allowed browser origins for CORS (e.g. `https://twiggy-genie-frontend-nu.vercel.app`); wildcard `*` is rejected. The API key is sent from the server in the provider request header and is never returned to clients. The observed Gemini 3.8 daily free-tier quota and the verified `gemini-3.5-flash-lite` workflow are documented in [docs/GEMINI_REQUEST_DIAGNOSTIC.md](./docs/GEMINI_REQUEST_DIAGNOSTIC.md).

## Dataset validation and import

The scripts read `data/source/twiggy_genie_v1/restaurants.json` and `dishes.json`. They validate exact source records and do not edit those files. `DATASET_DIR` can point to another dataset folder.

```powershell
npm run validate:dataset
npm run seed:dry-run
npm run diagnose:db
npm run seed
npm run smoke:api
```

`diagnose:db` reports the active database, authenticated user, role/resource scope, model collection names, and safe read/write authorization probes without printing the URI. In Atlas, the database-level `readWrite` role must have no collection-specific scope to cover all non-system collections. A scope whose collection value is `All` is reported as the literal collection resource and does not authorize `restaurants` or `dishes`.

Import checks existing source IDs and inserts only missing records, so rerunning it does not create duplicates. Existing records must match the source data; mismatches stop the import instead of being overwritten. The import checks for 120 restaurants, 3,000 dishes, valid references, and 25 dishes per restaurant. It will fail rather than silently repair invalid source data.

## Backend and tests

```powershell
npm run dev
npm run build
npm test
npm run test:agent
npm run smoke:mcp
npm run test:hidden
npm run test:acceptance
npm audit
```

`npm test` includes an integration test that connects the official MCP TypeScript client to the local Express Streamable HTTP endpoint, initializes the protocol, lists tools, and exercises all eight tools against an in-memory repository loaded from the actual dataset. It does not mutate Atlas data. `npm run test:hidden` runs 15 separately labelled local hidden-test simulations; these are not the external evaluator's hidden suite.

The agent tests inject deterministic mocked Gemini responses and still execute MCP calls through the official client and real Streamable HTTP endpoint. They do not need `GEMINI_API_KEY` or a paid provider request. `npm run test:agent` runs just those tests. Live Gemini function-calling, MCP roundtrips, and the 25-intent evaluation have been verified on `gemini-3.5-flash-lite` and are documented in [docs/FINAL_EVALUATION_REPORT.md](./docs/FINAL_EVALUATION_REPORT.md).

## React frontend

Install project dependencies with `npm install`. In one terminal start the Express backend with `npm run dev`; in another start Vite with `npm run dev:frontend`. Vite serves the frontend at `http://127.0.0.1:5173` and proxies `/api`, `/mcp`, and `/health` to `http://127.0.0.1:4000` by default. Set `VITE_PROXY_TARGET` in `frontend/.env.local` if the backend is on another local URL. `VITE_API_BASE_URL` is empty by default for local same-origin proxy use; for separate cross-origin hosting (Vercel frontend + Render backend), set `VITE_API_BASE_URL` to the Render backend URL and set `FRONTEND_URL` on the Render backend to the exact Vercel origin(s).

Copy `frontend/.env.example` to `frontend/.env.local`. Keep `VITE_ENABLE_EVAL_LOGIN=false` for normal builds. For local testing only, set it to `true` to show the clearly labelled evaluation-token profile form, then restart Vite. Normal account access uses `POST /api/auth/signup` and `/api/auth/login`; profile preferences use `GET` and `PATCH /api/profile`. The evaluation-token route is disabled in production. The issued JWT is kept in `sessionStorage` and removed when the session ends or the API rejects it. Frontend environment variables are separate from the backend `.env`; never put a Gemini key in a `VITE_` variable.

The frontend provides landing, account signup/login, editable profile preferences, Genie chat with SSE activity and confirmation UI, restaurant discovery, menus, cart quantity/removal, order preview/confirmation, tracking/cancellation, and conversation history. Restaurant, menu, cart, preview and order data are fetched from the backend. The menu screen shows source dietary/allergen fields and does not label dishes allergen-safe.

Run `npm run test:frontend` for Vitest/Testing Library coverage and `npm run build` to type-check and build both backend and frontend. Frontend tests mock HTTP/LLM responses; backend/agent tests separately exercise the API and MCP integration.

## Commerce API

`GET /health` is public. Restaurant listing and menus are public. Cart/order routes require `Authorization: Bearer <token>`.

| Method and path | Purpose |
|---|---|
| `POST /api/eval/token` | Development/test only; creates a fresh profile user and returns a JWT. Disabled in production. |
| `POST /api/auth/signup` | Create an account with a unique email and scrypt-hashed password; returns JWT and public profile. |
| `POST /api/auth/login` | Verify email/password; returns JWT and public profile. |
| `GET /api/profile` | Read the authenticated user's profile. |
| `PATCH /api/profile` | Update name, diet, allergens, city, default budget, or delivery address for the authenticated user. |
| `GET /api/restaurants?city=&cuisine=&open=&minRating=` | Search restaurants. `open` is `true` or `false`; rating range is 0–5. |
| `GET /api/restaurants/:id/menu` | Restaurant and its dishes by preserved source ID. |
| `POST /api/cart/items` | Add `{ "dishId": "D0001", "quantity": 1 }`; price is read from MongoDB. |
| `GET /api/cart` | Current user's cart and calculated totals. |
| `DELETE /api/cart/items/:dishId` | Remove one cart line. |
| `DELETE /api/cart` | Clear the current user's cart. |
| `POST /api/orders/preview` | Validate the whole cart and return a five-minute confirmation ID. Optional body fields: `budget`, `deliveryAddress`. |
| `POST /api/orders` | Place `{ "confirmationId": "..." }`. For totals over ₹2,000, also requires `confirmHighValue: true`. |
| `GET /api/orders/:id` | Read an order belonging to the token user. |
| `POST /api/orders/:id/cancel` | Cancel only `PLACED` or `ACCEPTED` orders. |

The user profile's budget and allergens are enforced along with diet classification, restaurant open status, current database prices, cart totals, confirmation ownership, expiry, and replay protection. Order amounts contain the dish subtotal only because the supplied data defines no fees/taxes. Placed orders progress deterministically through `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` via `CommerceService.syncOrderLifecycle` (with `estimatedDeliveryAt` and persisted `statusHistory`); no external payment or restaurant fulfillment service is connected.

Signup requires a valid email, name, and password of at least 10 characters. Login returns the same generic invalid-credentials response for unknown email and incorrect password. Password hashes are excluded from all profile responses. For an evaluation token in development, send `{ "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500 }` to `/api/eval/token`; it returns 404 in production.

## Remote MCP server

Run the backend with `npm run dev`. The remote MCP endpoint is `http://localhost:4000/mcp` and accepts Streamable HTTP requests. Configure an MCP client with that URL and an `Authorization: Bearer <JWT>` header. Obtain a local development/evaluation JWT from `POST /api/eval/token`; the endpoint is disabled in production. Each transport request authenticates independently and each tool is bound to the resolved user's profile and data. The endpoint returns safe MCP errors without stack traces or database credentials.

The server exposes these tools:

| Tool | JSON input |
|---|---|
| `search_restaurants` | `{ "city?": "Bengaluru", "cuisine?": "South Indian", "minRating?": 4, "isOpen?": true }` (city defaults to the user profile city; results need a profile-compatible dish) |
| `get_menu` | `{ "restaurantId": "R001" }` |
| `add_to_cart` | `{ "dishId": "D0001", "quantity?": 1 }` (quantity 1–99) |
| `view_cart` | `{}` |
| `preview_order` | `{ "budget?": 1000, "deliveryAddress?": { "line1": "12 Main Road", "city": "Bengaluru" } }` (uses the profile address when omitted; returns a short-lived confirmation and never places an order) |
| `place_order` | `{ "confirmationId": "<64 hex characters>", "confirmHighValue?": false }` |
| `track_order` | `{ "orderId": "<24 hex characters>" }` |
| `cancel_order` | `{ "orderId": "<24 hex characters>" }` |

All tool handlers reuse `CommerceService`; diet, allergens, closed restaurant, budget, ownership, confirmation, and cancellation checks stay server-enforced. Connect external clients such as MCP Inspector using transport type **Streamable HTTP**, the `/mcp` URL, and the bearer header. `POST`, `GET`, and `DELETE` transport requests all require authentication.

`npm run live:integration` creates a random `@example.invalid` test account, searches Atlas, reads a menu, adds a dish, previews, places and tracks an internal test order, cancels it, checks MCP search/menu, and deletes the test user's cart, confirmation, order, conversation, and account in `finally`. It refuses `NODE_ENV=production`. No payment or restaurant fulfillment service is connected. `npm run smoke:api` remains the read-only API smoke test.

## AI ordering conversation

All conversation routes require `Authorization: Bearer <JWT>`:

| Method and path | Purpose |
|---|---|
| `POST /api/chat` | Send `{ "message": "...", "conversationId?": "24 hex characters" }`. Creates a conversation when the ID is omitted. Returns JSON by default or SSE when `Accept: text/event-stream` is sent. |
| `GET /api/conversations` | List up to 50 of the caller's conversations, newest activity first. |
| `GET /api/conversations/:id` | Retrieve messages for a conversation owned by the caller. |

A JSON chat response is `{ "conversationId": "...", "message": "...", "confirmationRequired": true, "confirmationTotal": 420, "activities": [...] }`. `confirmationTotal` is omitted when no preview is pending. SSE sends named events: `conversation` (ID), `activity` (`thinking`, `tool_call`, `tool_result`, or `confirmation_required`), `message` (assistant text), `done` (final response object), and `error` (safe code and message). Confirmation IDs and bearer tokens are not included in activity arguments.

The ordering agent gets declarations from `tools/list` over the official MCP client, forwards the caller's bearer token to `/mcp`, and sends model-requested tool calls back through that MCP client. It does not call `CommerceService` directly. Gemini receives an explicit instruction to treat restaurant/dish descriptions and tool output as untrusted data. The server blocks `place_order` unless the conversation has a live preview and the current user message explicitly confirms it; it uses the server-stored confirmation ID, not the model-provided ID. A cart edit clears the conversation's pending preview, and a failed, stale, expired, or replayed order is rejected by the existing commerce service. For totals above INR 2,000, current explicit confirmation is passed to the existing high-value confirmation check.

Example request:

```http
POST /api/chat HTTP/1.1
Authorization: Bearer <JWT>
Content-Type: application/json

{"message":"I'm hungry. Find vegetarian food near Hyderabad under 400 rupees."}
```

No live Gemini request is part of `npm test`. The Gemini REST client has deterministic unit tests for function-call parsing, server-only key handling, bounded retries, schema sanitization (`$schema`, `additionalProperties`, `exclusiveMinimum`), and missing configuration. A live MCP roundtrip (`scripts/live-gemini-mcp-roundtrip.ts`) and 8-schema probe both passed on `gemini-3.5-flash-lite`.

## MongoDB collections

Mongoose models create `restaurants`, `dishes`, `users`, `carts`, `orders`, `confirmations`, and `conversations`. Restaurant and dish IDs are preserved as unique `id` fields. Order items store name, price, quantity, and restaurant snapshots. User-owned records carry a `userId` reference.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for collection boundaries and the implementation milestones.

The requirement-to-evidence tracker is [docs/EVALUATION_COVERAGE.md](./docs/EVALUATION_COVERAGE.md), and the 20-minute evaluator guide is [docs/WALKTHROUGH_AND_SUBMISSION.md](./docs/WALKTHROUGH_AND_SUBMISSION.md). The 15 local MCP simulations are in `tests/hidden/hidden-mcp.test.ts`; they are separate from any external hidden suite. `npm run evaluate:intents -- --limit=25 --pace-ms=4300` runs the first 25 supplied intents against a live API/Gemini service and writes [docs/FINAL_EVALUATION_REPORT.md](./docs/FINAL_EVALUATION_REPORT.md). On `gemini-3.5-flash-lite`, all 25 scenarios executed (`13` passed, `12` inconclusive, `0` failed, `0` blocked, `0` policy violations).

## Test login

No hardcoded demo account credentials are shipped in the repository, and `/api/eval/token` is disabled in production (`NODE_ENV=production` returns `404`). Evaluators can test the live deployed app by creating a disposable account:

1. Open the live frontend: <https://twiggy-genie-frontend-nu.vercel.app>
2. Click **Get started** (or navigate to `/signup`).
3. Register with any test email, a password of at least 10 characters, your name, city (e.g. `Bengaluru` or `Hyderabad`), diet (`veg`, `jain`, `eggetarian`, or `nonveg`), and optional allergens/budget/delivery address.
4. For automated or local API/MCP testing in development mode (`NODE_ENV=development`), `POST /api/auth/signup` or `POST /api/eval/token` issues an HS256 bearer JWT.

## Feature status

### Completed
- **MongoDB Atlas persistence:** 120 restaurants, 3,000 dishes (25 per restaurant), idempotent dataset validation and seeding.
- **Commerce REST API & JWT auth:** `scrypt` signup/login, profile `GET`/`PATCH`, restaurant/menu discovery, cart CRUD, server-side price/budget/diet/allergen checks, 5-minute `cartHash`-bound confirmations, high-value (> ₹2,000) renewed confirmation, and cancellation.
- **Deterministic order lifecycle simulator:** Forward-only progression (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) with persisted timestamps and cancellation cutoff after `ACCEPTED`.
- **Streamable HTTP MCP server (`/mcp`):** 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) using `@modelcontextprotocol/server` and `@modelcontextprotocol/node` with per-request JWT auth.
- **Gemini ordering agent:** Native `fetch` REST integration, `@modelcontextprotocol/client` tool execution, `functionCall.id` → `functionResponse.id` preservation, JSON Schema sanitization (`$schema`, `additionalProperties`, `exclusiveMinimum`), prompt-injection isolation, and SSE streaming.
- **React frontend:** Landing, auth, profile, Genie chat (SSE + live tool activity + cards + explicit confirmation UI), discovery, menus, cart, checkout preview, order tracking, history, and light/dark themes.
- **Live deployment:** Frontend deployed on Vercel, backend + `/mcp` deployed on Render, database hosted on MongoDB Atlas, and `FRONTEND_URL`-allowlisted CORS configured.

### Partial
- **25-intent live evaluation:** Executed `25/25` scenarios on `gemini-3.5-flash-lite` (`13` passed, `12` inconclusive, `0` failed, `0` blocked, `0` diet/allergen/budget/unauthorized-order/confirmation violations). Some inconclusive scenarios occurred when the model stopped after `search_restaurants` without calling `get_menu`/`preview_order` in a single turn.
- **Browser UI verification:** Component and SSE interaction tests pass in Vitest (`8/8`), while automated Chrome DevTools inspection was not run locally because `DevToolsActivePort` was unavailable.

### Not implemented
- **External payment gateway and real restaurant fulfillment:** Placed orders are internal MongoDB records only.
- **Distributed auth rate limiting:** No Redis/edge rate limiter is built into Express (recommended at the hosting edge).

## AI usage log

- **Runtime AI model & role:** Google Gemini (`gemini-3.5-flash-lite` verified in live evaluation; `gemini-3.8-flash` configured as default in `env.ts` but limited by its 20/day free-tier quota) powers `OrderingAgent` via `POST /v1beta/models/{model}:generateContent`.
- **MCP function calling:** `OrderingAgent` retrieves the 8 tool definitions from `/mcp` via `client.listTools()`, strips unsupported Draft 2020-12 schema keywords (`$schema`, `additionalProperties`, `exclusiveMinimum`), executes model-selected calls through `client.callTool`, and returns tool outputs in `functionResponse` parts preserving `functionCall.id`.
- **AI-assisted development:** Coding agents assisted with implementation, Gemini request-shape diagnostics, schema sanitization fixes, order lifecycle simulation, CORS middleware, and documentation audits; all code changes were verified by running the project test suites, TypeScript/Vite builds, and live Atlas/Gemini scripts.
- **Observed limitations:** Free-tier Gemini keys enforce strict daily and per-minute quotas (`HTTP 429`), requiring `--pace-ms=4300` during the 25-intent evaluation; Gemini usage/cost tokens are not exposed in `/api/chat` responses.

## Known limitations

- No external payment gateway or restaurant fulfillment provider is connected; orders use an internal MongoDB record and deterministic status simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- `gemini-3.8-flash` is constrained by its free-tier daily quota (`20`/day); live evaluation and deployment use `gemini-3.5-flash-lite` (with `--pace-ms=4300` for batch evaluation).
- Express relies on `FRONTEND_URL`-allowlisted CORS (no wildcard `*`); no distributed auth rate limiter is built into Express (configure rate limiting at the edge/proxy).
- Automated Chrome DevTools browser inspection was not run locally due to missing `DevToolsActivePort`.

## Production deployment

Twiggy Genie is deployed across:

- **Frontend (Vercel):** <https://twiggy-genie-frontend-nu.vercel.app> (`VITE_API_BASE_URL` pointing to the Render backend, `VITE_ENABLE_EVAL_LOGIN=false`)
- **Backend & MCP (Render):** `https://twiggy-genie-7heg.onrender.com` (health check: <https://twiggy-genie-7heg.onrender.com/health>, MCP endpoint: `https://twiggy-genie-7heg.onrender.com/mcp`)
- **Database:** MongoDB Atlas (`twiggy_genie` database)

Backend CORS is configured via `FRONTEND_URL` (set to `https://twiggy-genie-frontend-nu.vercel.app` on Render; wildcard `*` is rejected by `backend/src/config/env.ts`). Follow [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) for environment variables and rollout checks. Keep all secrets in the host's secret store; `.env` is excluded by `.gitignore`.
