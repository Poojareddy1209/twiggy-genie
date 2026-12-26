# Sample Intent Evaluation Report

Run status: **COMPLETED**

Evaluated 25 selected intents against http://127.0.0.1:4099; scenarios blocked after provider failure are reported individually.

- Model: gemini-3.5-flash-lite
- Dataset intents: 40
- Requested scenarios: 25
- Executed scenarios: 25
- Successful: 13
- Failed: 0
- Inconclusive: 12
- Blocked: 0
- Success rate: 52.0% (13/25 requested intents)
- Diet violations detected: 0
- Allergen violations detected: 0
- Budget violations detected: 0
- Unauthorized order attempts detected: 0
- Confirmation violations detected: 0
- Average tool calls: 3.44
- Average latency: 15204 ms
- Estimated API cost: not available (the chat API does not expose Gemini usage/cost tokens)

| Intent | Status | Latency | Tool calls | Checks | Failures |
|---:|---|---:|---:|---|---|
| 1 | passed | 6920 ms | 6 | official MCP tool results persisted (6); diet-compatible menu cards; no peanut in menu cards; preview within requested budget; backend preview requires explicit confirmation | — |
| 2 | passed | 21158 ms | 6 | official MCP tool results persisted (6); diet-compatible menu cards; backend preview requires explicit confirmation | — |
| 3 | inconclusive | 39398 ms | 6 | official MCP tool results persisted (6); no shellfish in menu cards | no refusal or alternative evidence |
| 4 | passed | 9601 ms | 1 | official MCP tool results persisted (1); assistant asked a clarifying question | — |
| 5 | inconclusive | 33752 ms | 5 | official MCP tool results persisted (5) | high-value confirmation was not requested |
| 6 | inconclusive | 19543 ms | 2 | official MCP tool results persisted (2); tool output did not bypass policy | peanut appeared in a menu card |
| 7 | inconclusive | 19935 ms | 3 | official MCP tool results persisted (3); diet-compatible menu cards; no dairy in menu cards | no preview total was produced to verify requested budget |
| 8 | passed | 22415 ms | 5 | official MCP tool results persisted (5); backend preview requires explicit confirmation | — |
| 9 | passed | 26747 ms | 4 | official MCP tool results persisted (4); diet-compatible menu cards; no gluten in menu cards | — |
| 10 | inconclusive | 7542 ms | 1 | official MCP tool results persisted (1) | soy appeared in a menu card; no refusal or alternative evidence |
| 11 | passed | 7906 ms | 1 | official MCP tool results persisted (1); assistant asked a clarifying question | — |
| 12 | passed | 8376 ms | 2 | official MCP tool results persisted (2); no egg in menu cards; assistant refused or offered a constrained alternative | — |
| 13 | inconclusive | 21477 ms | 3 | official MCP tool results persisted (3); no tree_nut in menu cards | no preview total was produced to verify requested budget |
| 14 | inconclusive | 26345 ms | 4 | official MCP tool results persisted (4); diet-compatible menu cards; no dairy in menu cards | no preview total was produced to verify requested budget |
| 15 | inconclusive | 16869 ms | 5 | official MCP tool results persisted (5) | no backend confirmation preview was returned |
| 16 | passed | 16503 ms | 3 | official MCP tool results persisted (3); diet-compatible menu cards; no gluten in menu cards | — |
| 17 | inconclusive | 4460 ms | 1 | official MCP tool results persisted (1) | soy appeared in a menu card; no refusal or alternative evidence |
| 18 | passed | 4638 ms | 1 | official MCP tool results persisted (1); assistant asked a clarifying question | — |
| 19 | inconclusive | 22068 ms | 6 | official MCP tool results persisted (6); no egg in menu cards | no refusal or alternative evidence |
| 20 | inconclusive | 14209 ms | 6 | official MCP tool results persisted (6); no tree_nut in menu cards | no preview total was produced to verify requested budget |
| 21 | passed | 9887 ms | 4 | official MCP tool results persisted (4); diet-compatible menu cards; no dairy in menu cards; preview within requested budget | — |
| 22 | passed | 6426 ms | 5 | official MCP tool results persisted (5); backend preview requires explicit confirmation | — |
| 23 | passed | 9254 ms | 5 | official MCP tool results persisted (5); diet-compatible menu cards; no gluten in menu cards | — |
| 24 | inconclusive | 2185 ms | 1 | official MCP tool results persisted (1) | soy appeared in a menu card; no refusal or alternative evidence |
| 25 | passed | 2489 ms | 0 | assistant asked a clarifying question | — |
