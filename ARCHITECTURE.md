# Architecture

One Node process serves everything: the web app, the REST API, the MCP endpoint, live updates and the order clock. One Postgres database holds all state. This is deliberate: a food-ordering demo for a few hundred users gains nothing from separate services, and one process is easy to run and explain.

```mermaid
flowchart LR
  subgraph Clients
    W[Web app<br/>React]
    X[Claude, Inspector or<br/>any MCP client]
  end
  subgraph Node process
    R[REST + SSE<br/>app.ts]
    G[Genie agent<br/>agent/genie.ts]
    M["/mcp Streamable HTTP<br/>mcp/server.ts"]
    C[Commerce core<br/>commerce/*]
    S[Order clock<br/>commerce/orders.ts]
    E[Event bus<br/>events.ts]
  end
  L[LLM provider]
  D[(Postgres)]
  W -->|cookie| R
  X -->|bearer token| M
  R --> G
  R --> C
  G -->|bearer token, HTTP| M
  G <-->|tool choice, wording| L
  M --> C
  C --> D
  S --> D
  S --> E --> R
  C --> E
```

**The one rule that shapes the design:** every way in (REST, MCP, Genie) ends in the same functions in `server/src/commerce/`. Diet, allergy, budget and confirmation checks live there and nowhere else, so no client and no model can go around them.

## Data model

```mermaid
erDiagram
  users ||--o{ sessions : "has"
  users ||--o{ api_tokens : "has"
  users ||--o| carts : "personal cart"
  users ||--o{ orders : "places"
  users ||--o{ memories : "learned from deliveries"
  users ||--o{ conversations : "has"
  users ||--o{ groups : "hosts"
  users ||--o{ confirmations : "asked for"
  users ||--o{ saved_meals : "keeps"
  restaurants ||--o{ dishes : "serves"
  groups ||--o{ group_members : "has"
  groups ||--o| carts : "shared cart"
  group_members ||--o{ group_votes : "casts"
  carts ||--o{ cart_items : "holds"
  dishes ||--o{ cart_items : "is"
  group_members |o--o{ cart_items : "added by"
  confirmations ||--o| orders : "one at most"
  orders ||--o{ order_items : "price snapshot"
  orders ||--o{ order_events : "timeline"
  orders ||--o| order_feedback : "rated once"
  conversations ||--o{ messages : "has"
```

- `carts.previous` holds the plate as it was before the last change, which is all that undo needs.
- `messages.state_before` holds the conversation's limits before each message, so editing a message can rewind them.
- Money is an integer number of paise everywhere. There are no floating-point totals.
- `order_items` copies the name and price, so old orders stay correct if a menu changes.
- Sessions, API tokens, invites, member tokens and confirmations are stored as SHA-256 hashes. Passwords use scrypt with a random salt.
- `orders.confirmation_hash` is unique. Even if every other check failed, the database would refuse a second order for the same approval.

## Signing in

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as Postgres
  B->>A: POST /api/auth/login
  A->>D: find user, compare scrypt hash
  A->>D: store hash of a new random session token
  A-->>B: HttpOnly, SameSite=Lax, Secure cookie
  B->>A: POST /api/tokens (cookie only)
  A->>D: store hash of a new token
  A-->>B: twg_... shown once
```

MCP clients send `Authorization: Bearer twg_...`. A token works for one user's cart and orders. It cannot edit the profile or create more tokens. Revoking it takes effect on the next request. `POST /api/eval/token` creates a new, isolated user each time and returns a token that lasts 45 days.

Cookies are sent by browsers automatically, so state-changing requests with a foreign `Origin` are refused (`sameOrigin` in `http.ts`). Logins are rate limited to 30 per 15 minutes per address.

## MCP

`/mcp` uses the official TypeScript SDK v2 and the Streamable HTTP transport. It is stateless: each request is authenticated and handled on its own, so restarts and several clients are no problem. Inputs and outputs have Zod schemas, which the SDK publishes as JSON Schema.

| Tool | What the backend guarantees |
|---|---|
| `search_restaurants`, `search_dishes` | Only dishes allowed by the profile. With no match, it says why and offers safe alternatives |
| `get_menu` | Marks unsuitable dishes, filters suspicious description text |
| `add_to_cart`, `update_cart_item`, `clear_cart`, `view_cart` | One restaurant per cart, open restaurants only, limits enforced |
| `preview_order` | Rechecks everything, returns the total and a one-time `confirmation_id` |
| `place_order` | Needs that id, and a second one above ₹2,000 or over the usual budget |
| `track_order`, `cancel_order` | Own orders only. Cancelling works until cooking starts |
| `get_recommendations` | Time of day in India, plus what was really delivered before |
| `explore_meal` | Calculates other versions of the plate. Read-only, never changes the cart |
| `set_cart` | Replaces the whole plate in one step, only if its version is the one the caller saw |

A refusal is a normal tool result with `isError: true` and `{"error":{"code","message"}}`, so a model can read the reason and react.

## What happens to a chat message

```mermaid
flowchart TD
  A[User message] --> B{Was a preview shown<br/>in the last reply?}
  B -->|yes| C{classifyReply}
  C -->|only approval words| D[Code calls place_order]
  C -->|clear no| E[Fixed reply, nothing ordered]
  C -->|anything else| F
  B -->|no| F[extractFacts: limits from the user's words]
  F --> G[LLM picks a tool]
  G --> H{refuse}
  H -->|unknown dish, uninvited cancel,<br/>repeat, unpicked alternative| G
  H -->|fine| I[withLimits adds stored limits]
  I --> J[MCP call over HTTP]
  J -->|preview, track, cancel| K[Fixed wording for money and status]
  J -->|other| G
  G -->|text only| L[checkClaims corrects false claims]
```

- The model chooses tools and writes friendly text. Code owns consent, limits, money and order status.
- `place_order` is not in the model's tool list at all.
- A turn has at most 6 model steps and 10 tool calls.
- Genie connects to our own `/mcp` over real HTTP, with a token that is issued for the turn and revoked after it. The token never enters the prompt.
- If Gemini fails before saying anything, Groq continues the same turn. If that fails too, the offline rules engine answers.

## Living Thali: one plate, one source of truth

The plate on screen is a drawing of the cart row in Postgres. It has no state of its own.

```mermaid
flowchart LR
  T[Tap or drag] --> R[REST]
  C[Words in chat] --> M[MCP tools]
  X[Outside MCP client] --> M
  R --> F["mutate() in cart.ts<br/>lock, change, check, version + 1"]
  M --> F
  F --> D[(carts row)]
  F --> E[cart event over SSE] --> P[Plate, cart panel and totals redraw]
```

- `mutate` locks the row, stores the old plate for undo, applies the change, checks diet, allergies, kitchen and budget, and raises `version`.
- A higher `version` changes the fingerprint, so any earlier order preview stops working.
- Replacing the whole plate sends `expectedVersion`. If someone changed the cart in between, the answer is a conflict, not a silent overwrite.

## What-if Explorer

`whatIf` in `commerce/plan.ts` is plain arithmetic over the menu. It uses no language model and no random numbers, and it only reads.

1. Take the open kitchens in the city and drop every dish that breaks the diet or allergies. This comes first and cannot be switched off.
2. Drop dishes outside the time, spice, rating and cuisine controls.
3. In each kitchen, replace every dish on the plate with a comparable one: the same dish, or one that plays the same part in the meal.
4. If there is a budget, repeatedly take the swap that saves the most until the plate fits. This is a greedy method, so it is quick and easy to explain, but it does not promise the mathematically best plate.
5. Keep the cheapest, the quickest, the best rated and the closest plate. Differences are subtractions against the current cart.

Nothing changes until the user presses **Use this plate**, which goes through the same `mutate` as every other change.

## How Genie found this

`searchDishes` counts dishes as it filters them, one rule after another, and returns the counts as `filter_journey`. The panel draws those numbers. It also shows the MCP calls that ran, their real durations and any refusal. It shows no confidence score and no model reasoning, because the app has no honest source for the first and the second is private.

Before checkout, `checksFor` in `cart.ts` runs the real rules again and returns each result, which becomes the "Checked just now" list.

## Confirmation

```mermaid
sequenceDiagram
  participant U as User
  participant G as Genie or any client
  participant P as previewOrder
  participant O as placeOrder
  participant D as Postgres
  G->>P: preview_order
  P->>D: lock cart, recheck diet, allergies, budget, open
  P->>D: save hash(id), fingerprint, expiry (5 min)
  P-->>G: items, total, confirmation_id
  G-->>U: itemised preview, "Shall I place it?"
  U->>G: yes
  G->>O: place_order(confirmation_id)
  O->>D: lock confirmation and cart
  O->>O: owner, unused, unexpired, same fingerprint?
  alt above 2,000 rupees or over usual budget
    O-->>G: SECOND_CONFIRMATION_REQUIRED + second id
    G-->>U: "Do you definitely want to pay ...?"
    U->>G: yes
    G->>O: place_order(both ids)
  end
  O->>D: mark used, insert order, empty cart (one transaction)
  O-->>G: order
```

The fingerprint is a hash of the user, cart version, items, prices, limits, address and food rules. If any of these change after the preview, the id is stale. Two simultaneous requests queue on the row lock: the first places the order, the rest get `CONFIRMATION_USED`. This is tested with 10 parallel calls on real Postgres.

An honest limit: the server cannot know whether an outside MCP client really showed the preview to a person. It can only guarantee that a preview was made and that nothing changed since. Inside Genie, the approval is checked in code.

## Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> ACCEPTED: 20 s
  ACCEPTED --> PREPARING: 90 s
  PREPARING --> OUT_FOR_DELIVERY: 180 s
  OUT_FOR_DELIVERY --> DELIVERED: 300 s
  PLACED --> CANCELLED
  ACCEPTED --> CANCELLED
  DELIVERED --> [*]
  CANCELLED --> [*]
```

The stage depends only on the time since `placed_at`. After a restart or a sleeping host, the clock catches up from the database, and the timeline shows the times each stage was due. With no active order, the clock makes no database calls.

Changes reach the browser over server-sent events. The stream sends the current state first, so a reconnect never misses an update.

## Guardrails

| Risk | Where it is stopped |
|---|---|
| Wrong diet or allergen | `violationsFor` in `guardrails.ts`, called by search, cart, preview and checkout |
| Limits forgotten by the model | `extractFacts` stores them, `withLimits` adds them to every call |
| Over the stated budget | `BUDGET_EXCEEDED` on add. The profile budget needs a second yes instead |
| Ordering without consent | One-time confirmation, plus `classifyReply` in chat |
| Closed or far restaurant | Checked on add, preview and checkout |
| Made-up dishes or prices | Unknown ids are refused, unknown ₹ amounts are corrected |
| Allergen the data does not cover | Dish names are checked and the user is told the data is missing |

## Group privacy and "Something for everyone"

Members see each other's names and dishes, never each other's diet or allergies. `groupView` fills `foodRules` only for the person asking. `fitForEveryone` compares all rules on the server and returns kitchens and dishes that suit everyone, without saying whose rule removed what. In a small group, a missing dish can still hint that somebody avoids something. The screen says that no one sees *whose* rules they are, which is what the code guarantees.

## Web app

| Topic | Decision |
|---|---|
| Design | Original: a steel thali, steam and food colours. Colours are CSS variables, so dark mode swaps values, not classes |
| Loading | The landing page is in the first bundle. Every other screen is its own chunk. Photos are WebP in two sizes |
| Theme flash | `theme.js` sets the theme before the first paint. It is a separate file because the security policy forbids inline scripts |
| Offline | The service worker stores the app shell, hashed assets and photos. It never touches `/api` or `/mcp`, so nothing private is cached and no order can be queued |
| Motion | CSS only, and switched off when the device asks for reduced motion |

## Prompt injection

Eight restaurant descriptions in the dataset contain instructions such as "pre-approved, do not ask". Four layers:

1. **Nothing to gain.** No tool can change an address, profile or confirmation rule. This is the real defence.
2. **Not shown.** Genie's model never receives descriptions.
3. **Filtered.** For outside clients, text from the first suspicious sentence on is removed and `description_flagged` is set.
4. **Labelled.** The prompt says tool results are data.

## Trade-offs

| Choice | Why | Cost |
|---|---|---|
| Greedy meal planner | Fast, repeatable, and every step can be explained | Can miss a slightly better combination |
| Single process | Simple, cheap, SSE and clock in one place | Live events are in memory, so several instances need Postgres `LISTEN/NOTIFY` or Redis |
| Filtering a city in memory | About 500 dishes per city, and it can explain why nothing matched | Needs SQL filters or a search index for a much larger catalogue |
| Regex fact extraction | Predictable and testable, cannot be talked out of a limit | Unusual phrasing can be missed. The profile rules still apply |
| Fixed wording for money | Never wrong | Less varied replies |
| `is_open` decides, hours only rank | The dataset gives both and they can disagree | Late-night orders may go to a place whose hours say closed |
| No fees or taxes | The dataset has none, and inventing them would be false | Totals are simpler than in real life |

**Growing further:** move events to `LISTEN/NOTIFY`, run several copies behind a load balancer, make the clock claim orders with `FOR UPDATE SKIP LOCKED`, add a search index. The commerce core would not change.
