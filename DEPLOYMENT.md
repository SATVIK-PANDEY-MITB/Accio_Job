# Deployment

**Status: not deployed yet.** You need your own accounts for the steps below. The production build was started locally in production mode against a real Postgres server and checked. The Docker image has not been built, because Docker is not installed on the development machine. CI builds and starts it on the first push.

## What the host must support

One always-running Node 22 process, long HTTP responses (SSE) and outbound HTTPS. Serverless functions do not fit: the order clock and live streams need a process that stays up.

## Recommended: Render + Neon

| Part | Plan | Limit that matters |
|---|---|---|
| Render web service | Free | Sleeps after 15 minutes without requests, then needs about a minute to wake |
| Neon Postgres | Free | 100 compute hours a month, sleeps after 5 idle minutes, data does not expire |

Do **not** use Render's own free Postgres: it expires after 30 days. Limits were read from the providers' documentation on 23 December 2026, so check them again.

**A sleeping free service can time out an automated grader.** Use a paid Render instance (`plan: 0.5c-512mb` in `render.yaml`) from submission until 31 January 2027.

### Steps

1. **Repository.** Create a GitHub repository and push this folder. `.env` is ignored by Git.
2. **Database.** In Neon, create a project in Singapore and copy the pooled connection string. It must end with `sslmode=require`.
3. **LLM keys.** Create a Gemini key (main) and a Groq key (backup). Set a monthly spending limit with each provider.
4. **Service.** In Render choose New, Blueprint, and select the repository. Enter:
   - `DATABASE_URL`: the Neon string
   - `LLM_API_KEY`: your Gemini key
   - `LLM_FALLBACK_API_KEY`: your Groq key
   - `PUBLIC_URL`: the service address, such as `https://twiggy-genie.onrender.com`
5. **First start.** Tables are created and the catalogue is loaded automatically.
6. **Check it.** Run the smoke test below, then place one order in the browser.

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
