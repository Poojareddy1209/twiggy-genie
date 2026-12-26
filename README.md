# Twiggy Genie

Twiggy Genie is a React food-ordering frontend with an Express/TypeScript commerce API, MongoDB Atlas persistence, authenticated Streamable HTTP MCP server, and Gemini-backed ordering agent.

## Problem & solution

- **Problem:** Conversational ordering assistants often hallucinate dish availability/prices or bypass dietary, allergen, budget, and checkout-confirmation rules when coupled directly to databases.
- **Solution:** Twiggy Genie routes all AI actions through an authenticated Model Context Protocol (`/mcp`) server backed by `CommerceService` and MongoDB Atlas. The agent never touches `CommerceService` directly; every search, menu read, cart edit, preview, placement, tracking, and cancellation is server-validated.

## Technology stack

- **Backend:** Node.js 20+, TypeScript, Express 4, Mongoose 9 (MongoDB Atlas), Zod 4, Pino, HS256 JWT + `scrypt` password hashing.
- **MCP & AI:** `@modelcontextprotocol/server`, `@modelcontextprotocol/node`, `@modelcontextprotocol/client` (Streamable HTTP), Gemini `generateContent` REST API (`gemini-3.5-flash-lite` verified).
- **Frontend:** React 19, Vite 8, TypeScript, Tailwind CSS 4, React Router 7, Lucide icons, Vitest + Testing Library.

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

For AI chat, set `GEMINI_API_KEY` in the project-root `.env`. It is optional for startup and required only by `POST /api/chat`. `GEMINI_MODEL` defaults to `gemini-3.8-flash`; the comma-separated `GEMINI_FALLBACK_MODELS` setting is optional and the example config uses the function-call-verified `gemini-3.5-flash-lite`. `GEMINI_TIMEOUT_MS` defaults to `20000` and is bounded to 1–120 seconds. The provider client retries transient errors at most once per configured model with exponential backoff and jitter, uses Google retry hints when available, and does not retry permanent 4xx request errors. `MCP_SERVER_URL` is optional and defaults to `http://127.0.0.1:<PORT>/mcp`; set it when the MCP endpoint is hosted at another internal URL. The API key is sent from the server in the provider request header and is never returned to clients. The observed Gemini 3.8 daily free-tier quota and the verified fallback workflow are documented in the diagnostic report.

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

The agent tests inject deterministic mocked Gemini responses and still execute MCP calls through the official client and real Streamable HTTP endpoint. They do not need `GEMINI_API_KEY` or a paid provider request. `npm run test:agent` runs just those tests. Live Gemini behavior was attempted; the current provider response is documented in the evaluation report.

## React frontend

Install project dependencies with `npm install`. In one terminal start the Express backend with `npm run dev`; in another start Vite with `npm run dev:frontend`. Vite serves the frontend at `http://127.0.0.1:5173` and proxies `/api`, `/mcp`, and `/health` to `http://127.0.0.1:4000` by default. Set `VITE_PROXY_TARGET` in `frontend/.env.local` if the backend is on another local URL. `VITE_API_BASE_URL` is empty by default so API requests use the same frontend origin; deployed setups should serve the frontend and proxy the API on the same origin, or configure backend CORS separately.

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

The user profile's budget and allergens are enforced along with diet classification, restaurant open status, current database prices, cart totals, confirmation ownership, expiry, and replay protection. Order amounts contain the dish subtotal only because the supplied data defines no fees/taxes. No ETA or delivery-state simulator is included in this milestone.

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

## Known limitations

- No external payment gateway or restaurant fulfillment provider is connected; orders use an internal MongoDB record and deterministic status simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- `gemini-3.8-flash` is currently limited by its free-tier daily quota (`20`/day); evaluation uses `gemini-3.5-flash-lite` with RPM pacing.
- No cross-origin CORS middleware or distributed auth rate limiter is included in Express (use the documented same-origin reverse proxy and edge rate limiting).
- No public cloud host is deployed yet, and interactive Chrome DevTools browser inspection was not run (see [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)).

## Production deployment

Follow [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md). The project is prepared for deployment but has not been published. Use HTTPS, keep all secrets in the backend host's secret store, and proxy `/api`, `/mcp`, and `/health` through the same public origin as the frontend. The `/health` endpoint returns 503 when the MongoDB connection is down. The workspace `.env` is ignored by Git, but this folder has no `.git` metadata, so tracked-secret history could not be inspected here.
