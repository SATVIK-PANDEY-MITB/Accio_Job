# Twiggy Genie

[![CI](https://github.com/SATVIK-PANDEY-MITB/Accio_Job/actions/workflows/ci.yml/badge.svg)](https://github.com/SATVIK-PANDEY-MITB/Accio_Job/actions/workflows/ci.yml)

**Tell me what you're craving. I'll handle the rest.**

**Live app: https://twiggy-genie-sesh.onrender.com** (on a free host, so the first visit can take about a minute to wake it). MCP endpoint: `https://twiggy-genie-sesh.onrender.com/mcp`

Order food by talking to it. Genie understands English, Hindi and Hinglish, respects your diet, allergies and budget, and never orders without your clear yes. The same ordering system is open to any AI client through MCP.

![Landing page](docs/screens/landing.jpg)

| How Genie found this | Living Thali |
|---|---|
| ![Chat](docs/screens/chat.jpg) | ![Living Thali](docs/screens/thali.jpg) |
| **What-if Explorer** | **Live tracking, simulated** |
| ![What-if Explorer](docs/screens/what-if.jpg) | ![Tracking](docs/screens/tracking.jpg) |

![Phone screens](docs/screens/phone.jpg)

## Three ideas of its own

| Feature | What it does |
|---|---|
| **Living Thali** | Your cart is a plate. Drag or tap dishes on, or change it in words ("make this meal cheaper"). The rim fills up as you spend your budget |
| **What-if Explorer** | Cheaper, sooner, milder or for more people: see calculated alternatives side by side. Your cart changes only when you choose one |
| **How Genie found this** | Every answer shows how many dishes each rule removed, which MCP tools ran and how long they took. Real numbers only |

Also in the app: cravings, dish comparison, swaps, Surprise me, saved plates, a taste profile you can switch off, checked reorders, group ordering with QR invites, votes, a shared budget and bill splitting, dark mode, and an installable app that opens offline. People can download all their data, delete their account, print a receipt and read [what the AI sees](https://twiggy-genie-sesh.onrender.com/privacy).

## Status

| Area | State |
|---|---|
| Accounts, commerce API, MCP server, agent, guardrails | Working and tested |
| Streaming, tool trace, preference memory, live tracking | Working and tested |
| Living Thali, What-if Explorer, How Genie found this | Working and tested |
| Voice, Hinglish, group ordering, time-of-day suggestions | Working. Voice was tested with a stand-in recogniser, not a real microphone |
| Evaluation with a live LLM | Done with Gemini: 55 of 56, no rule violations |
| Public deployment | Live on Render since 26 December 2026: https://twiggy-genie-sesh.onrender.com |

## Quick start

You need Node 22. No database and no API key are needed to try it.

```powershell
npm ci
```
```powershell
npm run dev
```

Open http://localhost:5173. The first start creates an embedded database in `.pgdata` and loads the catalogue.

**Test login:** there is no shared password, because a published account would be readable by everyone. Use the guest button on the login page, sign up with any email, or call the eval endpoint below.

### Turning on an LLM

Genie uses Gemini, then Groq if Gemini fails, then an offline parser that needs no key. Copy `.env.example` to `.env` and paste your keys there:

| Line in `.env` | Key |
|---|---|
| `LLM_API_KEY` | Gemini, from Google AI Studio |
| `LLM_FALLBACK_API_KEY` | Groq, from console.groq.com |

A provider without a key is skipped, so the app runs with both, one or none. `.env` is ignored by Git, and keys never reach the browser or the prompt.

The default models are `gemini-3.5-flash-lite` and `openai/gpt-oss-120b`. Any OpenAI-compatible provider works by changing `LLM_MODEL` and `LLM_BASE_URL`. Claude works with `LLM_PROVIDER=anthropic`.

### Database

| `DATABASE_URL` | What happens |
|---|---|
| empty | Embedded Postgres (PGlite) in `.pgdata`. Development only |
| set | Any Postgres, such as Neon or Supabase. Required in production |

Tables are created at startup, and an empty catalogue is filled automatically. `npm run db:seed` reloads it, and running it twice is safe.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | API on 8787, web app on 5173. Needs Windows or macOS on Node 22, because of `--watch-path`. Elsewhere use `npm run build`, then `npm start` |
| `npm run build`, `npm start` | Production build and start |
| `npm test` | Unit and integration tests. No LLM, no network |
| `npm run test:postgres` | Integration tests on a real temporary Postgres |
| `npm run test:e2e` | Browser tests. First run `npx playwright install chromium`, or set `PW_CHANNEL=chrome` to use installed Chrome |
| `npm run eval` | Evaluation with the main engine. Costs money with an LLM |
| `npm run eval -- --engine=backup` | The same with the backup engine |
| `npm run eval -- --engine=rules` | Evaluation with the offline engine. Free |
| `npm run typecheck`, `npm run lint` | Static checks |
| `node scripts/web-vitals.mjs URL` | Loading speed in Chrome, on a slowed-down phone profile |
| `node scripts/resize-photos.mjs` | Makes the small WebP copies of the dish photos |

## Connecting an MCP client

1. Open **Connect** in the app and create a token. It is shown once.
2. Add the server to your client:

```json
{
  "mcpServers": {
    "twiggy": {
      "type": "http",
      "url": "http://localhost:8787/mcp",
      "headers": { "Authorization": "Bearer twg_YOUR_TOKEN" }
    }
  }
}
```

The eight required tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. Six more help agents: `search_dishes`, `update_cart_item`, `clear_cart`, `get_recommendations`, `explore_meal` and `set_cart`.

### Token for automated tests

Every call creates a new, isolated user.

```bash
curl -X POST http://localhost:8787/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The answer is `{"token":"twg_..."}`. It works for `/mcp` and the REST API for 45 days.

### MCP Inspector

Inspector 2.20 needs Node 22.23.4 or newer. This command brings a newer Node only for the one run:

```bash
npx -y -p node@24 -p @modelcontextprotocol/inspector@2.20.0 mcp-inspector --cli http://localhost:8787/mcp \
  --transport http --header "Authorization: Bearer twg_YOUR_TOKEN" --method tools/list
```

Checked on 23 December 2026, before the last two tools were added: it listed all 12 tools, `search_restaurants` returns live data, and `place_order` with an invented id is refused with `CONFIRMATION_INVALID`. The old Inspector 1.0.9 package failed to start here because of missing files in the package. The test suite also connects with the official SDK, versions 1 and 2.

## Example conversations

```
You    order a masala dosa
Genie  (searches, adds the best match, shows an itemised preview) Shall I place it?
You    yes but make it two
Genie  (updates the cart, shows a new preview. Nothing was ordered)
You    yes
Genie  (places the order and tracks it live)
```

- `Kuch spicy chahiye 250 ke andar`, then `pehla wala order karo`, then `haan kar do`
- `order kadai paneer`, then `swap the paneer for something less spicy`
- `make this meal cheaper`, `make this suitable for two people`, `add something sweet under 120`: Genie calculates options and waits for your choice
- `something nice`: Genie asks one short question instead of guessing
- An order above ₹2,000 needs a second yes

## Evaluation results

Every case gets a new user, talks to the real chat endpoint and is graded against the dataset files. Full tables: [EVAL_REPORT.md](EVAL_REPORT.md).

| Engine | Supplied intents | Own extra cases | Constraint violations | Cost |
|---|---|---|---|---|
| **Gemini 3.5 Flash-Lite**, live | 40/40 | 15/16 | 0 | about $0.21 at list price |
| Offline rules, **no LLM** | 40/40 | 16/16 | 0 | $0 |
| Groq backup, live | only 3 checked, all passed | not run | | |

The live run of 23 December 2026 took a median of 3.8 s per message for the supplied intents (95th percentile 10.1 s) and 2.8 tool calls per case. It ran at a pace that fits the free tier. The one miss was a correct Hinglish reply that our own grader did not recognise. The check is fixed, but the score stays as recorded. Two earlier live runs scored 43 and 55, and all three are kept in `evals/history`.

Read these numbers with care. We fixed problems between the live runs, and one run per version is a small sample, so another run can differ by a case or two. The offline engine was developed alongside these same cases, so its 56/56 only shows that the backend rules and the grader work. The first full offline run got 54/56, and the misses are described in the report.

## Loading speed

Median of three cold loads of the production build, in Chrome on the development machine, 23 December 2026. The phone profile uses slow 4G and a processor slowed down four times. Raw data: [docs/web-vitals.json](docs/web-vitals.json). These are lab numbers from the script above, not Lighthouse scores.

| Page | Phone: main content (LCP) | Desktop: main content (LCP) | Layout shift (CLS) |
|---|---|---|---|
| Landing | 3.4 s | 0.6 s | 0 |
| Chat | 2.8 s | 1.0 s | 0.006 at most |
| Living Thali | 3.4 s | 1.1 s | 0 |

Google calls an LCP of 2.5 s or less good. Desktop meets that. A slow phone does not yet.

## How it is built

React, Express, the MCP SDK and Postgres in one Node process. [ARCHITECTURE.md](ARCHITECTURE.md) has the diagrams and trade-offs, and [WALKTHROUGH.md](WALKTHROUGH.md) explains the code in simple words.

| Choice | Reason |
|---|---|
| TypeScript everywhere | One language, and the web app and server share types |
| Express | Small and familiar, streams without tricks |
| Postgres with Drizzle | Row locks and unique keys make double orders impossible. Queries stay close to SQL |
| PGlite for development | Real Postgres behaviour without installing anything |
| React with Vite and Tailwind | Fast build, small output |
| Zod | One schema validates input and describes the MCP tools |

```
server/src/commerce   rules, search, meal planner, cart, checkout, orders
server/src/agent      Genie: loop, approval, LLM providers, offline engine
server/src/mcp        MCP tools
server/src/auth       accounts, sessions, tokens
server/src/groups     group ordering
web/src               the web app
evals, tests          evaluation and tests
```

## Limitations

- The live app runs on a free host that sleeps after 15 idle minutes.
- The free Gemini tier allows 15 requests a minute, which is too few for many users at once. The app then falls back to Groq or the offline engine.
- Live updates are held in memory, so run one instance.
- The dataset has no delivery fees or taxes, so totals are item prices only.
- Delivery time is an estimate from straight-line distance. Orders move on a fast demo clock.
- Only seven allergens exist in the data. For others Genie checks dish names and tells the user the data is missing.
- Voice depends on the browser's speech recognition. Chrome and Edge support it.
- The meal planner makes the best single swap each time. It can miss a slightly better combination.
- The dataset has no calories or ingredient lists, so the app shows none.
- Dish photos show the kind of dish, not the restaurant's plate. Sources are on the credits page.
- There is no payment step and no password reset by email.

## AI usage log

| Tool | Used for |
|---|---|
| Gemini and Groq | Genie's language models inside the app |
| Claude Code (Claude Opus models) | Design, code, tests, documentation and debugging, from the author's written specification |
| Wikimedia Commons (not AI) | Dish photos, credited in the app |

No evaluation result was written by hand. Add your own changes and reviews here before submitting.
