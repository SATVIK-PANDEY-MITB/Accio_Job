# Deployment

**Status: live at https://twiggy-genie-sesh.onrender.com since 26 December 2026.** The free database must be upgraded or replaced before 25 January 2027. The production build was started locally in production mode against a real Postgres server and checked. CI builds the Docker image, starts it on Postgres and checks its health on every push.

## What the host must support

One always-running Node 22 process, long HTTP responses (SSE) and outbound HTTPS. Serverless functions do not fit: the order clock and live streams need a process that stays up.

## Recommended: Render, later with Neon

| Part | Plan | Limit that matters |
|---|---|---|
| Render web service | Free | Sleeps after 15 minutes without requests, then needs about a minute to wake |
| Neon Postgres | Free | 100 compute hours a month, sleeps after 5 idle minutes, data does not expire |

The blueprint starts with Render's own free Postgres because it needs no copied password. It expires after 30 days, so step 5 matters. Limits were read from the providers' documentation on 23 December 2026, so check them again.

**A sleeping free service can time out an automated grader.** Use a paid Render instance (`plan: 0.5c-512mb` in `render.yaml`) from submission until 31 January 2027.

### Steps

1. **Service and database.** In Render choose New, Blueprint, and select the repository. Both are created together, and the database address is passed on automatically.
2. **First start.** Tables are created and the catalogue is loaded automatically. The app reads its own address from Render.
3. **Gemini key.** On the service's Environment page add `LLM_API_KEY`. Until then the offline engine answers.
4. **Check it.** Run the smoke test below, then place one order in the browser.
5. **Before 30 days pass,** upgrade the database, or create a Neon project in Singapore and set `DATABASE_URL` to its pooled connection string with `sslmode=require`. A new database starts without the old accounts and orders.

**Optional Groq backup.** In the service's Environment page set `LLM_FALLBACK_PROVIDER` to `openai`, `LLM_FALLBACK_MODEL` to `openai/gpt-oss-120b`, `LLM_FALLBACK_BASE_URL` to `https://api.groq.com/openai/v1` and `LLM_FALLBACK_API_KEY` to your key.

For another provider change `LLM_MODEL` and `LLM_BASE_URL`. `.env.example` explains every variable.

### Smoke test

```powershell
$u = "https://YOUR-SERVICE.onrender.com"
```
```powershell
Invoke-RestMethod "$u/api/health"
```
```powershell
npm run eval -- --url=$u --only=1,2,3
```

`/api/health` must report `database: ok` and the engine you configured. If it says `rules`, no LLM is in use. The eval command uses your LLM key and costs a little.

## Anywhere else

```powershell
docker build -t twiggy-genie .
```
```powershell
docker run -p 8787:8787 --env-file .env.production twiggy-genie
```

Put HTTPS in front of it. Session cookies are `Secure` in production, so plain HTTP logins fail. The app expects exactly one proxy in front (`trust proxy` in `app.ts`).

## Running it

- **Logs** contain error messages only, never chat text, tokens or SQL parameters.
- **Restarting** is safe at any time. Active orders continue from their placing time.
- **One instance only**, because live events are in memory.
- **Rollback:** redeploy the previous commit. There are two migrations. The second only adds tables and columns, so the older version keeps working with it.
- **App updates:** the service worker always asks the network for pages first, so users get a new version on their next visit.
- **Leaked key:** replace it at the provider and in Render. A leaked MCP token is revoked on the Connect screen.
