# Deployment guide

This guide prepares the current app for a production host. No service has been deployed from this workspace.

## Backend

Use a managed Node.js host that supports Node 20 or newer, outbound TLS to MongoDB Atlas and Gemini, long-lived HTTP requests for SSE, and an externally reachable HTTPS origin. Build from the project root with `npm ci` and `npm run build`; start the backend with `npm start`. The backend listens on `PORT` and only starts after the MongoDB connection succeeds.

Set these values in the hosting platform's secret/environment settings:

| Variable | Required | Purpose |
|---|---|---|
| `NODE_ENV` | Yes | Set to `production`; this disables `/api/eval/token`. |
| `PORT` | Usually injected | Backend listener port. |
| `MONGODB_URI` | Yes | Atlas connection URI; the app selects the `twiggy_genie` database. |
| `JWT_SECRET` | Yes | Random secret with at least 32 characters; keep stable across instances. |
| `GEMINI_API_KEY` | For chat | Server-only Gemini credential. |
| `GEMINI_MODEL` | Optional | Model name, default `gemini-3.8-flash`; verify availability with the provider before release. |
| `GEMINI_FALLBACK_MODELS` | Optional | Comma-separated models tried after transient primary failures. This project verified `gemini-3.5-flash-lite` for function calling and an actual MCP search/menu roundtrip. |
| `GEMINI_TIMEOUT_MS` | Optional | 1,000–120,000 ms, default 20,000. |
| `MCP_SERVER_URL` | Optional | Internal URL the agent uses for MCP, for example the backend service's internal `/mcp` URL. |
| `FRONTEND_URL` | For cross-origin UI | Comma-separated allowed frontend origins (e.g. `https://twiggy-genie.vercel.app`) for CORS. Wildcard `*` is rejected. |
| `LOG_LEVEL` | Optional | Pino level; use `info` or stricter in production. |
| `DATASET_DIR` | Optional | Dataset folder for maintenance scripts; not required for serving an already seeded database. |

Never put any of these secrets in frontend build variables, source control, logs, or public issue reports. Use the hosting provider's secret manager. Do not copy a local `.env` file into an image or deployment artifact.

## MongoDB Atlas

Use a dedicated database user with the least privilege required for the `twiggy_genie` database. Allow network access only from the backend host's stable egress addresses where the provider supports it. Use TLS and rotate credentials through the hosting secret store. The seed script requires write access; the serving application also writes carts, confirmations, orders, users, and conversations. Avoid sharing a personal Atlas database user with unrelated apps.

## Frontend

Build the static site with `npm run build:frontend`; publish `frontend/dist` to a static host. Set `VITE_API_BASE_URL` to the public same-origin base if needed. Do not set `VITE_ENABLE_EVAL_LOGIN=true` for a production build. Every `VITE_*` value is public and embedded into the browser bundle.

The recommended edge setup serves the frontend and reverse-proxies these paths to the backend on the same origin:

- `/api/*` → backend
- `/mcp` → backend, forwarding `POST`, `GET`, and `DELETE`
- `/health` → backend

Keep request buffering disabled for `/api/chat` SSE and MCP Streamable HTTP. Configure adequate idle/read timeouts for streaming. For separate frontend/backend deployments (such as Vercel + Render), set `FRONTEND_URL` on the backend to your exact Vercel origin(s) and set `VITE_API_BASE_URL` on the frontend to your Render backend URL. The backend reflects only allowlisted origins (never `*`), allows `Authorization`, `Content-Type`, `Accept`, and MCP headers, and permits `http://localhost:*` / `http://127.0.0.1:*` only when `NODE_ENV !== 'production'`.

## Public MCP clients

Expose the public HTTPS endpoint as `https://<host>/mcp`. External MCP clients must use Streamable HTTP and send `Authorization: Bearer <JWT>` on each request. Obtain tokens from the real account signup/login APIs; do not make `/api/eval/token` public in production. The server authenticates each transport request and scopes all tools to the token's user. Keep the JWT in the client secret store and use TLS end to end.

## Health and rollout

Use `GET /health` for readiness. It returns 200 only while Mongoose is connected and 503 when the database connection is unavailable. The process does not expose a separate liveness route. Before traffic is enabled:

1. Set `NODE_ENV=production` and verify `/api/eval/token` returns 404.
2. Confirm `MONGODB_URI`, JWT secret, and (when enabling AI) Gemini key are present without printing values.
3. Confirm the Atlas dataset has 120 restaurants and 3,000 dishes using an operator-controlled read-only check.
4. Run `npm test`, `npm run test:frontend`, `npm run test:agent`, `npm run smoke:mcp`, `npm run test:hidden`, and `npm run build` in CI.
5. Use a disposable account for any live write test. The provided `npm run live:integration` refuses `NODE_ENV=production`, cancels its internal test order, and deletes the temporary account and owned records.
6. Enable the host's HTTPS redirect, security headers, request limits, log retention controls, and alerting.

## Current limitations

- No deployment target, domain, TLS certificate, or platform account was configured or used.
- Set `FRONTEND_URL` in production when hosting the frontend on a separate origin (e.g. Vercel) from the backend (e.g. Render).
- The app has no rate limiter for signup/login. Add a distributed rate limit at the edge before public launch.
- No external payment, restaurant dispatch, or delivery provider is connected; order placement writes an internal order record and uses a deterministic status simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- Live Gemini MCP roundtrip and the 25-intent evaluation (`13` passed, `12` inconclusive, `0` failed, `0` policy violations) are verified on `gemini-3.5-flash-lite`; `gemini-3.8-flash` remains limited by its 20/day free-tier quota. See `docs/FINAL_EVALUATION_REPORT.md` and `docs/GEMINI_REQUEST_DIAGNOSTIC.md`.
- The current project workspace has no `.git` directory, so Git history and tracked-secret history could not be examined.
