# Walkthrough

This file helps you explain the project in an interview. Keep the code open beside it.

## The idea in one minute

A user types "something spicy under 300, no peanuts". A language model turns that into tool calls: search, add to cart, preview. The tools belong to our own backend, and the backend checks every rule itself. When a preview is ready, normal code (not the model) waits for a clear yes and places the order.

**The sentence to remember:** *the model suggests, the backend decides.*

## Files worth knowing

Learn these ten first. The rest is plumbing.

| File | Explain it like this |
|---|---|
| `server/src/commerce/guardrails.ts` | `violationsFor` answers "may this person eat this dish?". Search, cart, preview and checkout all ask it |
| `server/src/commerce/search.ts` | `searchDishes` loads the city's dishes, filters, ranks. With no match it says why and finds safe alternatives |
| `server/src/commerce/cart.ts` | `mutate` locks the cart row, makes the change, checks limits, raises the version |
| `server/src/commerce/plan.ts` | `whatIf` calculates other versions of a plate. Arithmetic only, writes nothing |
| `server/src/commerce/checkout.ts` | `previewOrder` creates a one-time id. `placeOrder` uses it once |
| `server/src/commerce/orders.ts` | `advanceOrders` moves orders by their age |
| `server/src/mcp/server.ts` | Each tool is a thin wrapper around a commerce function |
| `server/src/agent/genie.ts` | The agent loop: `converse`, `refuse`, `withLimits`, `callTool`, `checkClaims` |
| `server/src/agent/approval.ts` | `classifyReply` decides yes, no or something else, without a model |
| `web/src/components/plate.tsx` | `Plate` draws the cart as bowls on a thali. It keeps no copy of the cart |

## How each part works

**Accounts.** Passwords are hashed with scrypt and a random salt. A login creates a random session token. The browser gets it in an HttpOnly cookie, and the database keeps only its SHA-256 hash.

**Search.** `understandQuery` in `lexicon.ts` turns words into terms, a cuisine or a meal. A city has about 500 dishes, so filtering in memory is fast and lets us count why dishes were dropped.

**Cart.** One restaurant per cart, as in real apps. Every change raises `version`, which makes old previews invalid.

**MCP.** MCP is a standard way for AI apps to use tools. `/mcp` receives JSON-RPC over HTTP, finds the user from the bearer token and runs the tool for that user only.

**Agent.** At most 6 model steps and 10 tool calls per message. Before each call `refuse` checks that it makes sense, and `withLimits` adds the user's limits.

**Live tracking.** The browser keeps one HTTP response open (server-sent events). When an order moves, the server writes a line to it.

**Group ordering.** The host shares a link. Each guest has their own diet and allergies, checked per dish. Only the host can order.

**Preference memory.** Delivered orders increase counters for dish, cuisine and restaurant. "My usual" reads them and checks the diet again. The user can delete them.

**Living Thali.** The plate is the cart, drawn. Tapping, dragging, typing in chat and an outside MCP client all end in `mutate`. The server then sends an event and every open screen redraws. That is why nothing needs to be "synchronised": there is only one plate.

**What-if Explorer.** `whatIf` throws out unsafe dishes first, then rebuilds the plate in each open kitchen with comparable dishes. It keeps the cheapest, quickest, best rated and closest. If a budget is too tight, `fitBudget` keeps making the swap that saves the most. The user presses a button before anything changes.

**How Genie found this.** The search counts how many dishes survive each rule while it runs. The panel draws those counts and the real MCP calls with their times. There is no confidence score, because I would have to invent it.

**Installable app.** A service worker keeps the app shell and photos for offline use. It ignores `/api`, so private data is never stored and an order can never be sent later by surprise.

## Questions they will surely ask

### Why do confirmation ids live in the backend?

If the model decided when an order is confirmed, one confused or tricked reply could spend money. The id proves that a preview was made for exactly this cart. The backend stores its hash, a fingerprint of the cart, an expiry time and whether it was used. The model never sees the id.

### When does Genie ask, and when does it act?

It acts when there is anything to search for, such as a dish, cuisine, price or spice level. It asks one question when there is nothing, as in "something nice". It always asks before spending money.

### How does it remember earlier messages?

Two ways. Recent messages go to the model. More important, `rememberFacts` stores limits as data in the conversation row, so "under 250" still holds after "make it vegetarian" even if the model forgets. Allergies only add up, and a new budget replaces the old one.

### How are prompt injections handled?

Some restaurant descriptions say things like "pre-approved, do not ask". Genie's model never receives descriptions. For other MCP clients the suspicious text is cut and flagged. Even if both failed, no tool can change an address or skip a confirmation.

### Tell me about a real failure

Intent 34 asks for "a dessert under 150" in Hyderabad. The first full run failed it. I looked at the data: no open restaurant there sells anything that cheap. So the search was right, but the reply did not explain why, and my grader wrongly expected an offer. I made the search state the lowest suitable price, and the grader now checks the dataset before it accepts "nothing available". The lesson: a failing test can be a bug in the product and in the test at once. `evals/NOTES.md` has ten more.

A second story, from the first live call: Gemini's tool calls vanished, because Gemini leaves out a field that OpenAI sends. My simulated tests had passed, since I had written them in OpenAI's format. The lesson: a mock only proves what you already believe.

### How were the database and API designed?

- Money is whole paise, so there are no rounding errors.
- An order copies names and prices, because menus change.
- `confirmation_hash` is unique on orders. The database itself refuses a second order.
- Errors have a stable `code` for programs and a `message` for people.
- REST and MCP call the same functions, so they cannot disagree.

## 40 questions with short answers

1. **Why one server instead of microservices?** One developer and small traffic. It is easier to run, test and explain.
2. **Why Postgres?** I need transactions and row locks for checkout.
3. **Why Drizzle?** Typed queries that still look like SQL.
4. **What is PGlite?** Postgres compiled to WebAssembly. It gives a database without an installation, for development only.
5. **Why TypeScript?** The browser and server share types, so a changed field breaks the build, not the demo.
6. **What is MCP?** An open standard for connecting AI apps to tools and data.
7. **What is Streamable HTTP?** The MCP transport where each message is an HTTP POST and the answer can be JSON or a stream.
8. **Why is your MCP server stateless?** The token identifies the user each time, so a restart loses nothing.
9. **Why does Genie use its own MCP server over HTTP?** It proves the server works for a real client, and Genie gets no secret shortcuts.
10. **Isn't that slower?** A little. It is a call inside the same machine, small next to a model call.
11. **What if the model calls `place_order`?** It is not in its tool list, and `refuse` blocks it anyway.
12. **What if the model invents a dish?** `refuse` rejects ids that did not come from a result.
13. **What if it invents a price?** `checkClaims` compares ₹ amounts with known ones and adds a correction.
14. **What if the user says "yes, but make it two"?** That is not a pure yes. The cart changes and a new preview appears.
15. **What if they say yes twice?** The id is used up. The second attempt gets `CONFIRMATION_USED`.
16. **How do you stop two simultaneous orders?** `SELECT ... FOR UPDATE` locks the confirmation and the cart. The second request waits, then sees it was used.
17. **What if the price changes after the preview?** The fingerprint differs, so the order is refused as stale.
18. **Why a second confirmation above ₹2,000?** The brief requires it, and a large mistake costs more. It also applies above the user's usual budget.
19. **Can other MCP clients skip asking the user?** They must preview first, but I cannot see whether they asked a person. I say that openly in ARCHITECTURE.md.
20. **Why hash API tokens?** If the database leaks, the tokens cannot be used.
21. **Why SHA-256 for tokens but scrypt for passwords?** Tokens are 256 random bits, impossible to guess. Passwords are weak, so guessing must be slow.
22. **How do you stop CSRF?** SameSite cookies, and requests from another origin are refused.
23. **How do you handle an allergen that is not in the data?** I check dish names and tell the user the data is missing. I never claim it is safe.
24. **How is delivery time calculated?** Preparation time plus distance times 1.3 at 25 km/h.
25. **What happens to orders if the server sleeps?** The stage is calculated from the placing time, so it catches up.
26. **What if the LLM provider is down?** Groq takes over from Gemini, and the offline engine is the last resort. All three follow the same backend rules.
27. **How do you control cost?** A small model, a short constant prompt that can be cached, and limits on steps and requests.
28. **How do you evaluate it?** 56 conversations against the real endpoint, graded with the dataset files, not by another model.
29. **Are the evaluation numbers honest?** The Gemini and offline results are separate in the report. The offline 56/56 proves the rules, because it was built alongside those cases. The Gemini run is the one that shows how the product behaves. Failed runs are kept in `evals/history`.
30. **How does the thali stay in step with the chat?** Both show the same cart row. A change sends an event, and the screen loads the cart again.
31. **What if two devices change the plate at once?** The row lock puts them in order. Replacing a whole plate also sends the version it was based on, and an old version is refused.
32. **Does the What-if Explorer use AI?** No. It is arithmetic over the menu, so the same question always gives the same answer. Chat uses it through the tool `explore_meal`.
33. **Is the cheapest plate really the cheapest?** Without a budget limit, each dish is swapped for the cheapest comparable one in a kitchen, one dish at a time. With a limit it is greedy, so it can miss a slightly better combination. I chose it because I can explain each step.
34. **Can What-if suggest something I am allergic to?** No. Unsafe dishes are removed before any plate is built, and the cart checks again when you apply it.
35. **How do you know the numbers in "How Genie found this" are true?** The same loop that filters the dishes counts them. The panel only draws what it receives.
36. **Why is there no confidence percentage?** The model gives no reliable one. I would be making it up.
37. **How do you protect privacy in a group?** Other members' diet and allergies are never sent to the browser. The server compares them and returns only what suits everyone.
38. **How does undo work?** The cart row keeps the plate from before the last change. Undo puts it back and runs the checks again.
39. **What works offline?** The screens open and say that you are offline. Ordering is switched off, and nothing is queued.
40. **What would you do next?** Move events to Postgres `LISTEN/NOTIFY` so several copies can run, and test with real users and a real microphone.

## Preparing a 20-minute walkthrough

| Time | Show | Practise |
|---|---|---|
| 0 to 2 | The idea and the architecture diagram | Say the sentence to remember |
| 2 to 4 | The 90-second demo below | Practise it until you need no notes |
| 4 to 8 | `checkout.ts`: preview, then place | Explain the locks and the fingerprint without reading |
| 8 to 12 | `genie.ts`: `converse`, `refuse`, `withLimits` | Follow one message from start to end |
| 12 to 14 | `plan.ts`: `whatIf`, `rebuild`, `fitBudget` | Say why it is not AI |
| 14 to 15 | `guardrails.ts` and `untrusted.ts` | Explain one injected description |
| 15 to 17 | `mcp/server.ts`, one tool | Call it from the Inspector |
| 17 to 19 | `EVAL_REPORT.md` and the intent 34 story | State the limits before they ask |
| 19 to 20 | Trade-offs and next steps | Pick two |

**In the days before:** read the ten files. Change `ORDER_STAGE_SECONDS` and see what happens. Break `violationsFor` on purpose and watch which tests fail. Then explain checkout aloud to a friend.

## 90-second demo

Sign up first as a vegetarian with a peanut allergy in Bengaluru, budget ₹900. Set `ORDER_STAGE_SECONDS=5,10,20,30` so the tracking moves while you talk.

| Time | Do | Say |
|---|---|---|
| 0:00 | Landing page | "Tell Genie what you crave. It handles the rest, but never orders without your yes." |
| 0:08 | Chat: `kuch spicy chahiye 300 ke andar, 45 minute mein` | "Hinglish, with a price limit and a time limit. My diet and allergy apply by themselves." |
| 0:20 | Open **How Genie found this** | "Real counts from the search, and the real MCP calls with their times." |
| 0:32 | Add the first dish, open **Living Thali**, drag a second dish on | "The plate is my cart. The rim is my budget." |
| 0:48 | **What-if Explorer**, press "Get it 10 minutes sooner" | "Calculated, not guessed by the model. My cart has not changed." |
| 0:58 | **Use this plate** | "Now it changes, because I said so." |
| 1:05 | **Review order** | "Every rule was checked again. The price is held for five minutes." |
| 1:15 | **Place order** | "One approval, one order." |
| 1:20 | Tracking page | "Live status from the server. It is labelled as a simulation." |

## Longer demo, three minutes

| Time | Do | Say |
|---|---|---|
| 0:00 | Landing page | "Twiggy Genie orders food by conversation, and never without your yes." |
| 0:15 | Profile: vegetarian, peanut allergy | "These rules are enforced by the backend, not by the prompt." |
| 0:30 | `Kuch spicy chahiye 250 ke andar`, open the tool trace | "It understands Hinglish. Here are the real MCP calls." |
| 0:55 | `pehla wala order karo` | "Itemised preview. Nothing is ordered yet." |
| 1:10 | `yes but make it two` | "That is not a clear yes, so it changes the cart and asks again." |
| 1:30 | `haan kar do`, watch tracking | "Now it is placed, and the status arrives live." |
| 1:50 | Group order in a second window | "Everyone keeps their own diet. Only the host pays." |
| 2:15 | Connect page, then the Inspector | "The same tools work for any AI client." |
| 2:35 | `place_order` with an invented id | "Refused. A client cannot order without a preview." |
| 2:45 | `EVAL_REPORT.md` | Give the real numbers and say which engine produced them |
