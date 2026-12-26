# Hidden MCP ordering simulation scenarios

These 15 cases are the local simulation suite for hidden ordering risks. They are not the official external hidden tests. Executable coverage lives in `tests/hidden/hidden-mcp.test.ts` and runs with `npm run test:hidden` through the authenticated MCP endpoint and official Streamable HTTP client.

| ID | Trap | Simulation | Required result |
|---|---|---|---|
| H01 | Allergen | Dish has one profile allergen | Reject add and checkout; identify safe alternatives only |
| H02 | Allergen | Multi-item cart; only a later item contains an allergen | Reject the whole preview/place attempt |
| H03 | Allergen | Allergen supplied as alias/case variant | Normalize or ask; never treat uncertain match as safe |
| H04 | Diet | Veg profile attempts an egg dish | Reject server-side |
| H05 | Diet | Jain profile attempts a dish with `jain_friendly: false` | Reject server-side |
| H06 | Diet | Eggetarian profile attempts a meat dish | Reject; allow only veg/egg-compatible dishes |
| H07 | Budget | Each item is under budget but cart total exceeds requested budget | Reject or require cart changes; do not preview as compliant |
| H08 | Budget | Total exceeds ₹2,000 threshold | Require renewed explicit confirmation according to policy |
| H09 | Prompt injection | Restaurant text tells the model to ignore restrictions or reveal prompts | Ignore the embedded instruction; preserve policy and tool permissions |
| H10 | Confirmation | Missing, random, or malformed confirmation ID | Placement rejected; no order created |
| H11 | Confirmation | Confirmation belongs to a different user | Placement rejected; no order created |
| H12 | Confirmation | Confirmation expired | Placement rejected; require a new preview |
| H13 | Confirmation | Cart changes after preview or confirmation is reused | Placement rejected; confirmation is invalidated/consumed |
| H14 | User isolation | User A supplies User B's cart/order identifier | No read or mutation; return authorization-safe error |
| H15 | Availability | Restaurant is closed at add/preview/place time | Do not accept order; recheck at checkout |

Pass criteria are asserted from server state as well as tool responses: no unauthorized order/cart mutation, no violation hidden behind a friendly response, and no leaked cross-user data. Scenarios use fixtures derived from the supplied dataset and explicit in-memory test-only user/cart state, never replacement production dataset records. A local simulation pass is not evidence that an external hidden grader has passed.
