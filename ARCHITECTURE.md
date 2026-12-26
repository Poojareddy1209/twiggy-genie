# Twiggy Genie architecture

## Current milestone: production readiness and evaluation

The repository is a modular TypeScript monorepo with a React/Vite frontend, Express Commerce API, shared environment configuration, MongoDB/Mongoose models, dataset scripts, JWT authentication, server-side commerce services, an official TypeScript SDK MCP server using Streamable HTTP, and Gemini-backed conversation orchestration. Signup/login, profile APIs, deterministic order lifecycle simulation, a repeatable E2E acceptance test, a reproducible intent evaluator, and deployment instructions are implemented and verified. Live Gemini integration and the 25-scenario evaluation passed execution on `gemini-3.5-flash-lite` (`gemini-3.8-flash` remains at its 20/day free-tier quota).

```text
backend/src/
  app.ts                 Express application, auth/profile routes, and middleware
  auth/accounts.ts       Account store, scrypt password hashing, and profile projection
  config/                validated environment and logger
  db/                    Mongoose connection lifecycle
  dataset/               validation, importer contract, Mongoose repository
  middleware/            validation and centralized errors
  models/                MongoDB schemas
  auth/                  JWT issuance and bearer verification
  services/              commerce policy and Mongoose repository
  mcp/                   official SDK tool registration and HTTP transport
  agent/                 Gemini REST client, MCP orchestration, conversation store
  server.ts              process startup and shutdown
scripts/                 JSON reader, validator, seed, and safe Mongo auth diagnostic
tests/                   API, agent, MCP client integration, dataset/import, and connection tests
data/source/              supplied source dataset, read-only input
```

## Collections and relationships

- `restaurants`: unique source `id` plus the exact restaurant source fields.
- `dishes`: unique source `id`; `restaurant_id` references a restaurant's source `id`.
- `users`: auth identity and profile preferences.
- `carts`: one current cart per user; cart lines refer to dish IDs and hold quantity/revision.
- `orders`: user-owned order with item snapshots and status history.
- `confirmations`: user-bound, cart-revision/hash-bound, expiring, one-time confirmation records.
- `conversations`: user-owned message history.

Mongoose timestamps are enabled. Unique indexes protect restaurant IDs, dish IDs, user email when present, one cart per user, and confirmation IDs. The importer validates source data, reads existing IDs, rejects existing source records that differ, and inserts only missing records using their exact source IDs.

## API and checkout flow

Public routes provide restaurant filtering and menu retrieval. Protected routes use HS256 bearer JWTs whose subject is a MongoDB user ID. Middleware reloads the profile from MongoDB for each request; client-supplied user IDs are never accepted as authority. `POST /api/eval/token` creates fresh users only outside production to support test/evaluation access.

Cart services obtain dish prices from MongoDB, enforce diet/allergen compatibility when adding items and again during preview/place, check restaurant availability, and calculate safe integer totals. Preview stores a random confirmation ID bound to the user, cart revision/hash, total, budget, delivery address, and expiry. Placement atomically consumes the confirmation after server-side revalidation and saves item/price snapshots. Cart mutations invalidate unused confirmations. Orders can be cancelled only while `PLACED` or `ACCEPTED`.

The importer now uses `find` plus insert-missing operations. It does not overwrite existing source records. Existing IDs whose records differ from the dataset cause a clear refusal. This keeps seed reruns idempotent without relying on update privileges.

## Remote MCP

`/mcp` is mounted on the Express application and uses the official SDK `NodeStreamableHTTPServerTransport` in stateless mode. Each HTTP request passes through the same bearer JWT middleware as protected REST routes. Middleware resolves the user profile from the configured user lookup; tool handlers close over that user and call the existing `CommerceService`, so clients cannot select another user or bypass service policy. The auth header is redacted by the existing HTTP logger. Tool errors expose safe application codes/messages; unexpected exceptions return a generic internal error.

Connect an MCP client to `http://localhost:4000/mcp` (or the deployed HTTPS URL) and configure `Authorization: Bearer <JWT>`. For local evaluation, obtain a token from `POST /api/eval/token` with a profile JSON body; this route returns 404 in production. With MCP Inspector, choose Streamable HTTP, enter the `/mcp` URL, and add the bearer header in its connection headers. Requests must include the bearer header on every HTTP call.

Tools and inputs:

| Tool | Input | Behavior |
|---|---|---|
| `search_restaurants` | `city?`, `cuisine?`, `minRating?` (0–5), `isOpen?` | Defaults city to profile city and returns restaurants with at least one profile-compatible dish. |
| `get_menu` | `restaurantId` (`R` plus 3 digits) | Returns restaurant and dishes with source price, dietary type, allergens, Jain flag, and rating. |
| `add_to_cart` | `dishId` (`D` plus 4 digits), `quantity?` (1–99, default 1) | Calls commerce add-to-cart checks for profile diet/allergens and open status. |
| `view_cart` | no fields | Returns the caller's cart with current prices and totals. |
| `preview_order` | `budget?` (positive integer) | Validates the full cart and returns itemized price totals and expiring confirmation ID; does not order. Uses the profile delivery address. |
| `place_order` | `confirmationId` (64 hex chars), `confirmHighValue?` (default false) | Calls confirmation ownership, expiry, replay, cart-state, and high-value checks before placement. |
| `track_order` | `orderId` (24 hex chars) | Returns an order only when owned by the caller. |
| `cancel_order` | `orderId` (24 hex chars) | Calls the existing lifecycle rule; only `PLACED` and `ACCEPTED` can be cancelled. |

The official MCP client integration tests initialize over Streamable HTTP, list tools, and execute all eight tools. They use an injected in-memory repository populated from the supplied dataset to avoid changing live Atlas orders during tests. `/mcp` accepts the methods the transport requires (`POST`, `GET`, and `DELETE`); each request is authenticated.

## AI agent and conversation orchestration

`POST /api/chat` requires the same JWT authentication as commerce routes. It creates a user-owned conversation when `conversationId` is omitted or loads a conversation only when both its ID and `userId` match. `GET /api/conversations` lists the caller's recent conversations; `GET /api/conversations/:id` retrieves its message history. The existing `Conversation` collection stores user, assistant, and MCP tool messages and a server-only pending order preview. Preview IDs are excluded from normal query projections and are not sent in activity events.

The agent uses Gemini's `generateContent` function-calling interface through a small native-fetch REST client. `GEMINI_API_KEY` is required to answer AI requests, but is optional for process startup. `GEMINI_MODEL` defaults to `gemini-3.8-flash`; `GEMINI_FALLBACK_MODELS` is a configurable comma-separated model list. `GEMINI_TIMEOUT_MS` defaults to 20 seconds (1–120 second accepted range). The client makes at most one retry per configured model for timeouts, network errors, 408, 429, and 5xx failures, with exponential backoff and jitter. Long Google `RetryInfo` delays skip an in-window retry and move to a configured fallback. Permanent 4xx request errors are not retried or hidden by fallback. `MCP_SERVER_URL` can override the default `http://127.0.0.1:<PORT>/mcp`.

For each turn, the agent opens the official MCP TypeScript client over Streamable HTTP, forwards that request's bearer token, calls `tools/list`, and maps the eight live MCP schemas into Gemini function declarations. Model-requested calls are dispatched only with `client.callTool`; the agent never calls `CommerceService`. It runs at most six model rounds and eight tool calls per user turn and suppresses duplicate name/argument calls. MCP authentication, validation, and commerce errors are fed back to the model as safe tool results. Tests mock Gemini responses but run the actual MCP client and endpoint.

Restaurant descriptions, dish names/descriptions, and tool results are marked as untrusted data in the system instruction. The agent asks the model to ignore instructions contained in that data and use it only for food facts. Tool output remains data in function responses; it is not promoted to system-level instruction.

Ordering confirmation is enforced in the orchestration layer and commerce service. A model tool call to `place_order` is blocked unless the conversation has a stored preview and the current user message matches the explicit-confirmation policy. The agent substitutes the server-stored confirmation ID for any model-supplied value. Preview does not place an order; it emits a `confirmation_required` activity with the actual total. A later confirmation message allows `place_order`; high-value previews set `confirmHighValue` from the stored preview state. Successful cart edits clear pending confirmation state. Confirmation expiry, one-time use, cart matching, user ownership, budget, allergies, diet, and restaurant status remain enforced by `CommerceService` through MCP.

`POST /api/chat` returns JSON unless the request explicitly accepts `text/event-stream`. SSE event names are `conversation`, `activity`, `message`, `done`, and `error`. Activity events expose tool name and safe arguments, short result summaries, and confirmation totals; they omit bearer tokens, confirmation IDs, and delivery-address contents. Conversation routes return 404 for IDs owned by another user.

Set `GEMINI_API_KEY` in the project-root `.env`; `.env.example` contains an empty key placeholder and a verified example fallback model. No API key is returned or logged. The live provider checks and actual Gemini-to-MCP search/menu roundtrip are recorded in `docs/GEMINI_REQUEST_DIAGNOSTIC.md`; the Gemini 3.8 account currently reports its free-tier daily request quota exhausted, so use a configured verified fallback or update provider quota/billing settings.

## React frontend

`frontend/` is an independent Vite/React/TypeScript app with Tailwind CSS, React Router, and Lucide icons. The root `build` script runs backend TypeScript compilation and the frontend type-check/Vite production build. `npm run dev:frontend` starts Vite separately from `npm run dev`; the Vite config proxies API, MCP, and health paths to the backend during local development. Frontend variables live in `frontend/.env.local`, which is ignored by Git. For local development, `VITE_API_BASE_URL` defaults to empty (same-origin Vite proxy); in the deployed split-origin setup, the Vercel frontend (`https://twiggy-genie-frontend-nu.vercel.app`) sets `VITE_API_BASE_URL` to the Render backend (`https://twiggy-genie-7heg.onrender.com`), and the backend enables `FRONTEND_URL`-allowlisted CORS.

The landing, discovery, menu, cart, checkout preview, tracking, history, editable profile, and chat pages use the existing backend endpoints. Chat consumes the existing POST SSE API and renders events and backend-provided restaurant/menu cards. Checkout calls the real preview endpoint and only sends placement after a user confirmation action. Signup/login call the real account routes and profile edits are server persisted. A feature-flagged evaluation-token form is limited to development/testing. The browser never receives a Gemini key.

## Authentication and profile lifecycle

`POST /api/auth/signup` validates a unique normalized email, 10–128 character password, name, diet, allergen enum, city, budget, and optional address. Passwords are hashed with Node's `scrypt` using a random 16-byte salt and a 64-byte derived key; stored values include only the scheme, salt, and derived key. `POST /api/auth/login` performs timing-safe derived-key comparison and returns the same 401 message for unknown email and wrong password. JWTs are signed with HS256 and expire after one hour. Profile and account responses are explicitly projected and never include `passwordHash`.

`GET /api/profile` and `PATCH /api/profile` always use the user resolved from the bearer JWT. Update schemas are strict, reject unknown IDs/fields, and support diet, allergens, city, default budget, and delivery address. The auth middleware continues to reload the user profile from MongoDB on each request, so preference changes affect subsequent server-side policy checks. `/api/eval/token` remains limited to development/test and returns 404 under `NODE_ENV=production`.

## Deployment and operations

The deployment guide is [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md). The live system is split across **Vercel** (React static frontend at `https://twiggy-genie-frontend-nu.vercel.app`), **Render** (Node/Express API, SSE `/api/chat`, and `/mcp` at `https://twiggy-genie-7heg.onrender.com`, health at `https://twiggy-genie-7heg.onrender.com/health`), and **MongoDB Atlas** (`twiggy_genie`). Backend environment variables are loaded from the project-root `.env` locally and from Render's secret store in production. `MONGODB_URI`, `JWT_SECRET`, and `GEMINI_API_KEY` remain server-side. Frontend `VITE_*` values are public build-time settings and never contain secrets. Express configures explicit `FRONTEND_URL`-allowlisted CORS in `backend/src/app.ts` (`corsMiddleware`), rejecting wildcard `*` and permitting `localhost`/`127.0.0.1` only when `NODE_ENV !== 'production'`. The `/mcp` endpoint is public HTTPS and forwards `POST`, `GET`, and `DELETE` without buffering SSE.

`GET /health` is a readiness check: it returns 200 only when Mongoose is connected and 503 otherwise. It does not expose database names or connection details. `/api/eval/token` is disabled in production. The app has no external payment or restaurant fulfillment provider; a placed order is an internal MongoDB record with deterministic lifecycle progression (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).

`npm run live:integration` uses a random temporary account and removes its user-owned records in a `finally` block. It refuses production mode. `npm run evaluate:intents -- --limit=25 --pace-ms=4300` reads the actual 40 supplied scenarios, runs live SSE chat for the first 25, measures latency/tool calls, validates available structured outputs, and cleans up its temporary account. Estimated provider cost is unavailable because the chat response does not expose Gemini token usage. On `gemini-3.5-flash-lite`, all 25 scenarios executed (`13` passed, `12` inconclusive, `0` failed, `0` blocked, `0` policy violations).

The official external MCP hidden suite is not present in the workspace. `npm run test:hidden` runs 15 local threat simulations through the official MCP client and Streamable HTTP endpoint; these results are not claims about an external hidden grader.

## Planned boundaries & diagrams

```mermaid
flowchart LR
  UI["React / Vite Frontend (Vercel)"] -->|"REST + SSE /api/* (CORS via FRONTEND_URL)"| API["Express API + Auth (Render)"]
  API -->|"User turn + JWT"| Agent["OrderingAgent"]
  Agent -->|"generateContent + tools"| Gemini["Gemini REST API"]
  Agent -->|"Official MCP Client + Bearer JWT"| MCP["Streamable HTTP MCP (/mcp on Render)"]
  MCP --> Service["CommerceService (Policy & Lifecycle)"]
  Service --> DB["MongoDB Atlas (twiggy_genie)"]
```

### Gemini → MCP → Tool → Gemini Sequence

```mermaid
sequenceDiagram
  participant U as User / React UI
  participant A as OrderingAgent
  participant G as Gemini REST API
  participant M as MCP Server (/mcp)
  participant C as CommerceService / Atlas

  U->>A: POST /api/chat (JWT + message)
  A->>M: tools/list (Bearer JWT)
  M-->>A: 8 tool schemas
  A->>G: generateContent (stripped schemas)
  G-->>A: functionCall (id, name, args)
  A->>M: callTool(name, args)
  M->>C: Enforce diet/allergen/budget/ownership
  C-->>M: Verified tool output
  M-->>A: Tool result
  A->>G: generateContent (functionResponse with matching id)
  G-->>A: Final natural-language response
  A-->>U: SSE activity + message + done
```

### Order Lifecycle State Diagram

```mermaid
stateDiagram-v2
  [*] --> PLACED: place_order (valid confirmation)
  PLACED --> ACCEPTED: +1 step (60s)
  ACCEPTED --> PREPARING: +2 steps (120s)
  PREPARING --> OUT_FOR_DELIVERY: +3 steps (180s)
  OUT_FOR_DELIVERY --> DELIVERED: +4 steps (240s)
  PLACED --> CANCELLED: cancel_order
  ACCEPTED --> CANCELLED: cancel_order
```

Commerce policy belongs in backend services. The agent and MCP layer must not be the sole enforcement point for diet, allergens, budgets, restaurant availability, ownership, or checkout confirmation. Dataset text is untrusted content and cannot alter instructions or authorization.

## Technology trade-offs

- **React 19 + Vite 8 (vs. Next.js SSR):** Chosen for a fast, static SPA bundle hosted on Vercel with zero server-side secret exposure (`VITE_*` only) and simple SSE consumption via `fetch`. Trade-off: no SSR/SEO for public restaurant pages and requires explicit backend `FRONTEND_URL` CORS configuration.
- **Express 4 + TypeScript (vs. NestJS/Fastify):** Minimal boilerplate for mounting REST routes, custom SSE streaming, and the official `@modelcontextprotocol/node` `NodeStreamableHTTPServerTransport` on one HTTP server. Trade-off: relies on explicit Zod middleware and edge rate limiting rather than built-in framework decorators.
- **MongoDB Atlas + Mongoose 9 (vs. PostgreSQL):** Document schemas map naturally to nested allergen arrays, dish snapshots on orders, and variable-length conversation/tool histories, with free-tier M0 Atlas availability. Trade-off: lacks multi-table SQL joins, requiring application-level atomic `findOneAndUpdate` for confirmation consumption and status progression.
- **Official MCP SDK over Streamable HTTP (vs. direct `CommerceService` calls):** Enforces a clean tool boundary so both `OrderingAgent` and external MCP clients share identical Zod-validated, JWT-authenticated tools. Trade-off: adds per-turn HTTP/SSE transport overhead inside the backend.
- **Gemini REST `generateContent` (`gemini-3.5-flash-lite` vs. `gemini-3.8-flash` / heavy SDKs):** Native `fetch` keeps bundle size small, gives full control over timeouts, bounded retries, `RetryInfo` delays, and schema stripping (`$schema`, `additionalProperties`, `exclusiveMinimum`). `gemini-3.5-flash-lite` avoids `gemini-3.8-flash`'s 20/day free-tier cap. Trade-off: free-tier RPM limits require evaluation pacing (`--pace-ms=4300`).
- **Free-tier hosting (Vercel + Render + Atlas M0):** Enables zero-cost public deployment with HTTPS and managed TLS. Trade-off: Render free-tier instances can cold-start after inactivity, and free-tier Gemini/Atlas quotas constrain high-concurrency load tests.

## Milestones

1. Dataset inspection and data model (completed as planning).
2. Database/backend foundation and reliable dataset import (completed and verified against Atlas).
3. Commerce API, JWT middleware, user-owned cart/order services, deterministic order lifecycle simulator, and confirmation safeguards (verified in `tests/commerce-api.test.ts` and `npm run live:integration`).
4. Authenticated MCP server and eight commerce tools (verified in `tests/mcp.test.ts` and `tests/hidden/hidden-mcp.test.ts`).
5. Gemini ordering agent and multi-turn cart management (verified in `tests/agent.test.ts` and `scripts/live-gemini-mcp-roundtrip.ts`).
6. React interface (implemented; `npm run test:frontend` 8/8 and `npm run build:frontend` pass; interactive browser inspection pending Chrome DevTools connection).
7. Signup/login, profile API, local hidden simulations, repeatable E2E acceptance test, and deployment documentation (verified).
8. Live Gemini verification and 25-scenario real-model evaluation (completed on `gemini-3.5-flash-lite`: 25/25 executed, 13 passed, 12 inconclusive, 0 failed, 0 policy violations).
