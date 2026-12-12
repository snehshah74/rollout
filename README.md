# Rollout board

Upload a customer's store list and see, for every store, whether it is live, ready to go live, blocked, or waiting on install, what is blocking it, the monthly revenue still waiting on go-live, and a note to send the customer. A built-in agent investigates the list and returns a ranked plan. A daily digest can watch the customer's own export and post changes to Slack.

The sample data is synthetic. Brands, stores and numbers are invented.

## What is in it
| Piece | What it does | Needs a server |
|---|---|---|
| Board | Status for every store, blockers, revenue waiting, note per brand. Any CSV, TSV or pipe file; column names are matched loosely. | No. Runs in the browser. |
| Agent | Uses tools on the roster (summary, list stores, open a store, size what a fix unlocks, check recording rules) and returns a ranked plan with owners. Accepts questions. | Yes, to keep the model key secret. |
| Digest | Fetches the roster from `ROSTER_URL`, runs the agent, compares with the last run, posts to a Slack channel. Never contacts customers. | Yes, plus a schedule. |

How the agent stays honest: store IDs the model invents are dropped, dollar figures are recomputed from the roster, and the customer emails are generated from the roster rather than written by the model. If the model fails or never finishes, you get a rule-based plan instead of an error.

## Pick a model
Set environment variables (see `.env.example`):

- **Groq, free tier:** `GROQ_API_KEY`. Default model is `openai/gpt-oss-120b`. Groq retires models from time to time (it has already retired Llama 3.3 70B), so change it with `LLM_MODEL` if needed. The free tier is rate limited (Groq lists 30 requests and about 8K tokens a minute for gpt-oss), so a run can take a little longer while it waits; the agent retries on rate limits.
- **Your own model, in your own environment:** `LLM_PROVIDER=openai`, `LLM_BASE_URL=http://localhost:11434/v1`, `LLM_MODEL=llama3.1` (Ollama, vLLM or any OpenAI-compatible gateway). No key needed for a local endpoint. Roster data then never leaves your network. The model must support tool calling.
- **Anthropic:** `ANTHROPIC_API_KEY`.

With nothing set, the card still works and gives the rule-based plan.

## Deploy
Put keys in the host's secret settings, never in code, never in the repo. Set `ACCESS_CODE` on anything public so strangers cannot spend your key.

**Render (free web service)**
1. New > Blueprint, pick this repo (it reads `render.yaml`), or New > Web Service with build `node build-pages.js` and start `node server.js`.
2. Add `GROQ_API_KEY` and `ACCESS_CODE` as environment variables.
3. Free services sleep when idle, so for the daily digest use a scheduler: copy `examples/digest-workflow.yml` to `.github/workflows/`, and add repo secrets `APP_URL` and `DIGEST_TOKEN`. Set `ROSTER_URL`, `SLACK_WEBHOOK_URL` and `DIGEST_TOKEN` on Render.

**Cloudflare Workers**
1. `npx wrangler deploy` (reads `wrangler.toml`; static files come from `docs/`).
2. `npx wrangler secret put GROQ_API_KEY`, and the same for `ACCESS_CODE`, and for the digest `ROSTER_URL`, `SLACK_WEBHOOK_URL`.
3. The `[triggers]` cron posts the digest daily. To remember the last run, create a KV namespace and uncomment the `STATE` binding in `wrangler.toml`.
4. Not yet run on Cloudflare. The free Workers plan limits CPU time per request, which may be tight for large rosters; the paid plan or Render avoids that.

**Docker or your own server** (the "inside your environment" option)
`docker build -t rollout-board .` then `docker run -p 3000:3000 --env-file .env rollout-board`. Set `DIGEST_EVERY_HOURS=24` to run the digest from inside the container, and mount a volume at the `STATE_FILE` path to keep "since last run" across restarts.

**Vercel**
Import the repo (reads `vercel.json`). Add the same variables. The digest can be triggered at `/api/digest`, but Vercel has no persistent disk, so "since last run" is not available there.

**GitHub Pages**
Board and rule-based plan only. No agent, no digest (a static site cannot hold a secret).

## Run locally
```
cp .env.example .env     # fill in a key, or point at a local model
node --env-file=.env server.js
npm test
```
`npm run build` rebuilds `docs/`. `npm run samples` regenerates the sample file. `npm run digest` runs one digest from the command line.

## Limits and what is not verified
- Agent runs are capped at 500 stores and about 1 MB; the board has no cap.
- Tested against scripted stand-ins for the Anthropic and OpenAI-compatible APIs (tool loop, retries, validation, fallbacks, digest, Worker and Node hosts). Not yet run against a live model, Groq, Cloudflare or Render.
- The recording-consent list comes from public legal summaries. It is a prompt to check, not legal advice.

## Everything dynamic, on any host
The page does the analysis in the browser on whatever file or live feed you give it. The agent, live data and digest need a small backend, because a model key must never sit in a web page (and Groq does not allow direct browser calls reliably). Pick one:

1. **One host does everything (simplest).** Deploy to Render, Cloudflare or Docker as above. The same address serves the page and the API.
2. **GitHub Pages for the page, a free Worker or Render service for the API.** Deploy the backend, then either edit `docs/config.js` (`apiBase: "https://your-backend"`), or open the Pages site once with `?api=https://your-backend`, or paste the address into the agent card's Connect box. Set `ALLOWED_ORIGIN=https://yourname.github.io` on the backend to lock it to your page.
3. **Live data.** Set `ROSTER_URL` (and `ACCESS_CODE`, which is required for this) on the backend. A "Load live data" button then appears on the start page and pulls the latest export on demand, with no upload. The backend fetches only the address you configured; visitors cannot point it anywhere else.
