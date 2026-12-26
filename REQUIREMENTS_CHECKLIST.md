# Requirements checklist

**Done** means built and covered by a test or a check that was run. Test names are in `tests/`.

## Mandatory

| Requirement | State | Where | Evidence |
|---|---|---|---|
| **M1** Signup, login, logout, hashing, sessions | Done | `auth/users.ts`, `app.ts` | `rest.test.ts` "signs up, logs out and logs back in" |
| Profile, several allergens, default budget | Done | `auth/users.ts`, `Account.tsx` | `rest.test.ts` "validates and stores the profile" |
| Order history, isolation between users | Done | `commerce/orders.ts` | `guardrails.test.ts` "keeps orders private", `people.spec.ts` |
| MCP tokens: create and revoke | Done | `auth/users.ts`, `Connect.tsx` | `rest.test.ts`, `people.spec.ts` |
| Validation, rate limiting | Done | `app.ts` | Production start: 10 of 40 logins refused at a limit of 30 |
| `POST /api/eval/token` | Done | `createEvalToken` | `mcp.test.ts` "gives every call its own user" |
| **M2** Dataset seeded, original ids | Done | `db/seed.ts` | `mcp.test.ts` "has 120 restaurants, 3,000 dishes and six cities" |
| Search, menus, cart, preview, checkout, tracking, cancel | Done | `commerce/*` | `mcp.test.ts`, `rest.test.ts` |
| Closed restaurants cannot take orders | Done | `cart.ts`, `checkout.ts` | `guardrails.test.ts`, two tests |
| **M3** `/mcp` over Streamable HTTP, bearer auth | Done | `mcp/server.ts` | `mcp.test.ts`, SDK v1 and v2 |
| Eight required tools with schemas | Done | `mcp/schemas.ts` | "lists the eight required tools", Inspector 2.20 |
| Confirmation: missing, invented, reused, expired, stale, other user | Done | `checkout.ts` | Six tests in `mcp.test.ts` |
| One order from simultaneous checkouts | Done | `checkout.ts` | Ten parallel calls, on real Postgres |
| Second confirmation above ₹2,000 | Done | `secondConfirmationReasons` | `mcp.test.ts`, `checkout.spec.ts` |
| **M4** Agent uses MCP, several steps and turns | Done | `agent/genie.ts` | `agent.test.ts` |
| Works well with a live LLM | Done with Gemini | `agent/llm.ts` | [EVAL_REPORT.md](EVAL_REPORT.md). The Groq backup passed 3 real chats only |
| **M5** Diet, allergens, budget | Done | `guardrails.ts` | `guardrails.test.ts`, 0 violations in the offline evaluation |
| Prompt injection | Done | `untrusted.ts` | "strips injections from every flagged restaurant" |
| **M6** `npm run eval`, JSON and Markdown | Done | `evals/` | [EVAL_REPORT.md](EVAL_REPORT.md) |
| At least 25 intents end to end | Done offline | `evals/run.ts` | 40/40, no LLM |
| Success rate, latency and cost with a live LLM | Done with Gemini | `evals/results/` | [EVAL_REPORT.md](EVAL_REPORT.md) |

## Good to have

| Requirement | State | Evidence |
|---|---|---|
| **G1** Streaming and expandable tool trace | Done | `order.spec.ts` |
| **G2** Preference memory | Done | `agent.test.ts` "learns the usual from delivered orders" |
| **G3** Live tracking in chat | Done | `order.spec.ts`, `rest.test.ts` SSE test |

## Bonus

| Requirement | State | Evidence |
|---|---|---|
| Voice | Done, one gap | `people.spec.ts` with a stand-in recogniser. A real microphone was not tested |
| Hinglish and Hindi | Done | `agent.test.ts`, `language.test.ts` |
| Group ordering | Done | `rest.test.ts`, `people.spec.ts` |
| Time-of-day suggestions | Done | `commerce/recommend.ts`, `meals.ts` |

## Signature and advanced features

| Feature | State | Evidence |
|---|---|---|
| Living Thali: tap, drag, words, budget rim, undo, live sync | Done | `features.spec.ts` "the thali, the cart and the server are the same plate" |
| What-if Explorer: calculated, no change before a choice | Done | `features.spec.ts`, `meals.test.ts` |
| How Genie found this: real counts, tools and times | Done | `order.spec.ts`, `meals.test.ts` |
| Saved plates and reorder, checked again on return | Done | `features.spec.ts`, `meals.test.ts` |
| Surprise me, comparison, swaps, cravings | Done | `features.spec.ts`, `meals.test.ts` |
| Taste profile: view, forget, switch off | Done | `meals.test.ts` |
| Groups: QR, votes, budget, split, Something for everyone, privacy | Done | `features.spec.ts` "group votes, budget, QR code and bill split" |
| Dark mode, installable, offline notice, no private data stored | Done | `features.spec.ts`, `screens.spec.ts` |

## Interface and engineering

| Requirement | State | Evidence |
|---|---|---|
| 15 screens, phone and desktop, light and dark | Done | `screens.spec.ts` checks accessibility (axe, WCAG A and AA) and width |
| Production build | Done | Started in production mode on real Postgres, survived a restart with an active order |
| Download my data, delete my account, privacy page | Done | `rest.test.ts` "exports your own data", `features.spec.ts` |
| CI workflow | Done | `.github/workflows/ci.yml` passed on GitHub on 24 December 2026 |
| Dockerfile | Done | CI builds the image, starts it on Postgres and checks its health |
| Public deployment until 31 January 2027 | Live | https://twiggy-genie-sesh.onrender.com. Checked: health, a full order, 14 MCP tools. Keep it running, see [DEPLOYMENT.md](DEPLOYMENT.md) |
| Documentation | Done | This folder |

## Before you submit

1. Try voice once with a real microphone.
2. Complete the AI usage log in the README.
