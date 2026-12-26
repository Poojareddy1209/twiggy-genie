# Technical walkthrough

## 1. Why does the confirmation ID live in backend code?

The confirmation ID is an authorization capability for a specific checkout. The backend must generate it with a cryptographically secure random source, persist its owner, cart revision/hash, total, expiry, and consumed state, then validate all of those values atomically enough to prevent replay before creating an order. An LLM can request a placement, but it cannot establish that a user confirmed the current cart. Keeping this decision in backend services prevents prompt wording, tool arguments, or a forged model response from bypassing checkout confirmation.

In the current foundation, the `Confirmation` model stores the required state shape. Generation and enforcement are pending until the commerce service milestone.

## 2. How does the agent decide whether to ask a clarifying question or act?

The agent should distinguish required constraints from optional preferences. It can search and prepare a cart when the user, profile, and existing conversation provide enough information to select safe compatible items. It should ask one clear question when a required choice is unresolved (for example, no referent for “make it two,” or a location/address needed to satisfy a delivery-time constraint). It must not guess a safety-critical restriction. After preparing a cart, it should preview the complete order and wait for an explicit confirmation before calling placement. The backend independently enforces all safety and confirmation rules.

The agent and this decision logic are not implemented yet; this describes the acceptance behavior, not a verified feature.

## 3. Describe one evaluation failure and the change made to fix it.

No end-to-end evaluation has run yet, so there is no honest evaluation failure to report. During foundation verification, TypeScript rejected the default `pino-http` import as non-callable. I changed it to the package's named `pinoHttp` export; `npm run build` then passed. This was a build failure, not an evaluation result. Once the sample-intent evaluator exists, record one actual failed case, the observed trace, the code change, and the rerun result here.
