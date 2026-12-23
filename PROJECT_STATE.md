# Project state

Last updated 23 December 2026.

## Done

- Commerce core, accounts, MCP server, Genie agent, guardrails, group ordering, preference memory
- Web app redesigned: original design system, dark mode, Genie mascot, installable, voice in and out
- Signature features: Living Thali, What-if Explorer, "How Genie found this"
- Cravings, substitutes, comparison, Surprise me, saved plates, taste profile, checked reorder, limits bar
- Groups: QR invite, votes, shared budget, bill split, Something for everyone, private food rules
- Unit, integration, real-Postgres and browser tests. Offline evaluation
- Dockerfile, CI workflow, Render blueprint, documentation

## Last verified, 23 December 2026

| Check | Result |
|---|---|
| Unit and integration tests | 149 of 149 |
| Integration tests on real Postgres | 89 of 89 |
| Browser tests, desktop and phone, light and dark | 85 of 85 |
| Live evaluation, Gemini | 55 of 56, no rule violations |
| Offline evaluation | 56 of 56 |
| Production mode on a temporary Postgres | Started, restarted, one order from three simultaneous checkouts |

## Not done

| Item | Needs |
|---|---|
| Full evaluation of the backup model | The Groq account allows 100 requests a day, too few for all 56 chats |
| Deployment | Your GitHub, Render and Neon accounts |
| Docker image build | Docker, or the first CI run |
| Voice with a real microphone | A person speaking. Tests replace only the browser's recogniser |
| Git history | You make the commits, as the competition is solo |

## Key decisions

- `is_open` decides whether a restaurant takes orders. Hours only affect ranking.
- A limit stated for an order is hard. The profile budget asks for a second yes.
- Gemini (`gemini-3.5-flash-lite`) is the main model and Groq (`openai/gpt-oss-120b`) the backup, because the Groq account allows only 100 requests a day, the offline engine the last resort.
- The plate is a drawing of the cart row. No screen keeps its own copy.
- The meal planner is arithmetic, not a language model, and it never relaxes diet or allergies.
- `place_order` is hidden from the model. Code calls it after a clear yes.
- No invented fees, taxes or reviews. Chilli Paneer and Veg Hakka Noodles have a drawing, because no fitting photo was found.
- Allergens outside the dataset's seven are matched by dish name, and the user is told about the gap.

## Blockers

None in the code.
