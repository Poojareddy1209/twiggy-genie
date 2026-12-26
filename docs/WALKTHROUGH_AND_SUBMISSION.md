# Twiggy Genie — 20-Minute Evaluator Walkthrough & Technical Guide

This guide prepares a complete 20-minute project walkthrough grounded strictly in the verified codebase, tests, and live evaluation outputs.

---

## 1. 3-Minute Introduction

1. **Problem:** Conversational food assistants often hallucinate menu items, prices, or availability, or worse, bypass dietary/allergen constraints and place unconfirmed orders when given direct database/payment access.
2. **Solution:** Twiggy Genie separates **reasoning** (Gemini `generateContent` with function calling) from **authority** (the authenticated Commerce API & Streamable HTTP MCP server). The AI agent never queries MongoDB or `CommerceService` directly; every restaurant lookup, menu read, cart mutation, order preview, placement, tracking, and cancellation goes through the official `@modelcontextprotocol/client` over `/mcp` using the user's bearer JWT.
3. **Safety & Verification:** All dietary (`veg`, `jain`, `eggetarian`, `nonveg`), allergen, closed-restaurant, budget, high-value (> ₹2,000), and one-time confirmation checks are enforced server-side in `CommerceService` and `OrderingAgent`. Across 25 live Gemini `gemini-3.5-flash-lite` intents against MongoDB Atlas (`86` tool calls), the system recorded **0 diet, allergen, budget, unauthorized-order, or confirmation violations**.

---

## 2. 10-Minute Technical Demonstration Flow

1. **Dataset & MongoDB Atlas (`120` restaurants, `3,000` dishes, `25` dishes/restaurant):**
   - Show `npm run validate:dataset` and `npm run seed:dry-run` (idempotent source-ID preservation, no silent overwrites).
2. **Authentication & Profile (`POST /api/auth/signup`, `POST /api/auth/login`, `GET/PATCH /api/profile`):**
   - Passwords hashed with Node `scrypt` (16-byte salt, 64-byte key); HS256 JWTs (`1h` expiry); `passwordHash` excluded from projections.
3. **Official Streamable HTTP MCP Server (`/mcp`, 8 tools):**
   - `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
   - Each request authenticates independently via bearer JWT and binds tool handlers to that user's live MongoDB profile.
4. **Gemini Agent Orchestration (`POST /api/chat` JSON & SSE):**
   - Connects official MCP client to `/mcp`, calls `tools/list`, strips Gemini-unsupported JSON Schema Draft 2020-12 keywords (`$schema`, `additionalProperties`, `exclusiveMinimum`), executes tool calls via `client.callTool`, and preserves `functionCall.id` on `functionResponse.id`.
5. **Order Confirmation & Lifecycle Simulator:**
   - `preview_order` creates a 5-minute, cart-hash-bound, one-time `confirmationId`.
   - `place_order` is blocked unless the current user message explicitly confirms (`isExplicitOrderConfirmation`) and the server substitutes its stored `confirmationId`.
   - `CommerceService` deterministically progresses active orders through `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (`orderLifecycleStepMs`, default 60s/stage) and blocks cancellation after `ACCEPTED`.
6. **React Frontend (`frontend/src`):**
   - Landing, Signup/Login, Profile, Genie Chat (SSE streaming + live tool activity panel + inline cards + confirmation button), Discovery, Menu, Cart, Checkout, Order Tracking, and History, with light/dark theme and responsive layout.

---

## 3. Core Architecture & Design Topics (15-Point Checklist)

1. **Project overview:** Full-stack TypeScript monorepo (Express + Mongoose + MCP SDK + React/Vite).
2. **Problem solved:** Safe, verifiable AI food ordering without hallucinated prices or bypassed dietary/checkout rules.
3. **Why MCP:** Standardizes tool discovery (`tools/list`), schema validation (Zod), and authenticated execution (`tools/call`) over Streamable HTTP so external MCP clients (e.g., MCP Inspector) and the Gemini agent share the exact same policy-enforced interface.
4. **System architecture:** Browser → Express REST/SSE API → `OrderingAgent` → Official MCP Client → `/mcp` → `CommerceService` → MongoDB Atlas.
5. **Database design:** 7 Mongoose collections (`restaurants`, `dishes`, `users`, `carts`, `orders`, `confirmations`, `conversations`) with unique indexes on source `id`s, `userId` scoping, and cart revision tracking.
6. **Commerce API:** Public discovery/menus; JWT-protected cart, preview, placement, tracking, and cancellation.
7. **MCP server:** `McpServer` + `NodeStreamableHTTPServerTransport` in stateless mode; safe `AppError` mapping without stack traces.
8. **Gemini tool orchestration:** `GeminiRestClient` with bounded retries (max 1 retry/model, exponential backoff + jitter, respects `RetryInfo` within 3s cap, skips retry on permanent 4xx, configurable `GEMINI_FALLBACK_MODELS`).
9. **Dietary and allergen safety:** Enforced at 3 layers: `search_restaurants` filters to restaurants with >=1 compatible dish; `OrderingAgent.profileFilterToolOutput` filters `get_menu` responses; `CommerceService.addToCart` & `validateCart` reject incompatible dishes with `409`.
10. **Prompt-injection protection:** `buildSystemInstruction` marks restaurant/dish descriptions and tool outputs as untrusted data; tool outputs stay in `functionResponse` / `user` turns, never system instructions; `tests/agent.test.ts` and `H09` in `tests/hidden/hidden-mcp.test.ts` verify hostile text cannot trigger unauthorized orders or bypass diet/allergen checks.
11. **Order confirmation:** Server-side `Confirmation` record stores `userId`, `cartRevision`, SHA-256 `cartHash`, `total`, `budget`, `deliveryAddress`, and `expiresAt`. Cart edits invalidate pending confirmations. Atomic `consumeConfirmation` prevents replay.
12. **React frontend:** Consumes `/api/*` and SSE `/api/chat`; renders backend-sourced cards and explicit confirmation button; never holds `GEMINI_API_KEY`.
13. **Evaluation methodology:** `scripts/evaluate-intents.ts` creates a disposable user, runs `intents.json` scenarios over live SSE `/api/chat` with adaptive RPM pacing, inspects persisted tool outputs and cards, records violations/latency/tool calls, and verifies 0 leftover DB records.
14. **One real evaluation failure & fix:**
    - *Failure 1 (Schema):* Gemini returned HTTP 400 `INVALID_ARGUMENT` on `preview_order` because Zod 4 emitted `exclusiveMinimum: 0` (from `.positive()`) and nested `additionalProperties: false` (from `.strict()`). Fixed in `stripUnsupportedSchemaMetadata` (`backend/src/agent/geminiClient.ts`), mapping integer `exclusiveMinimum: n` to `minimum: n + 1`; re-probe of all 8 tools returned HTTP 200.
    - *Failure 2 (Quota/RPM):* `gemini-3.8-flash` hit its 20/day free-tier quota (`HTTP 429`), and unpaced calls on `gemini-3.5-flash-lite` hit per-minute RPM limits (`HTTP 429`) at intent 4. Resolved by pacing `evaluate-intents.ts` (`--pace-ms=4300`) and running on `gemini-3.5-flash-lite`, completing 25/25 scenarios cleanly.
15. **Limitations & future improvements:** No external payment/delivery gateway (internal simulated lifecycle only); no edge rate limiter or cross-origin CORS middleware (same-origin reverse proxy required); interactive Chrome DevTools browser run pending; public hosting deployment pending.

---

## 4. Likely Evaluator Questions & Concise Answers

- **Why are confirmation IDs server-side?**
  If the model generated or controlled the confirmation ID, a hallucination or prompt injection could forge or reuse an ID. In `OrderingAgent`, `place_order` ignores any model-supplied `confirmationId` and substitutes `pending.confirmationId` stored on the server conversation state, while `CommerceService` verifies user ownership, expiry, `cartHash`, and single-use consumption.
- **How does the agent decide when to ask vs. act?**
  `OrderingAgent` enforces a hard gate: `place_order` is blocked (`CONFIRMATION_REQUIRED`) unless a live `pendingConfirmation` exists *and* `isExplicitOrderConfirmation(input.message)` matches an affirmative confirmation without negation words. Ambiguous requests ("place my order") trigger `preview_order` and ask the user to confirm.
- **How are tool calls authenticated?**
  `POST /api/chat` authenticates the caller's bearer JWT, then `OrderingAgent` passes that exact `Authorization: Bearer <token>` header to `StreamableHTTPClientTransport` when connecting to `/mcp`. Every MCP `POST`/`GET`/`DELETE` request re-validates the JWT and reloads the user profile from MongoDB.
- **How is prompt injection handled?**
  System instructions explicitly classify restaurant/dish descriptions and MCP results as untrusted food data. Even if a model is tricked by injected text into calling `place_order` or `add_to_cart` with an incompatible dish, `OrderingAgent` and `CommerceService` reject it server-side.
