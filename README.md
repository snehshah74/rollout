# Launch runway

Every store's path to go-live on one timeline. Each row is a store: dots show the steps done (of six), the diamond is its target go-live date, and a red bar shows how long a blocker has held it. Blockers are grouped by customer and cause, with the monthly revenue waiting behind each, the owner, the fix, and a message to copy to the customer. An optional AI agent reads the rollout with tools, sizes each option and ranks the blockers.

The sample (22 stores, three customers) is invented from a fixed seed. Paste your own store list: store, brand, stage (0 to 6 or a stage name), and optionally mrr, go-live target, blocker, blocker category, blocked since (YYYY-MM-DD). Uploaded dates are compared with the sample's date (Dec 11, 2026).

Rules: a store with a blocker is blocked; one past target with no blocker is late; blockers open 21 days or longer always stay on top of the plan. The agent can only rank blockers the rules found, owners/fixes/messages come from a fixed table, and revenue is calculated from the roster.

```
npm test   # 15 engine tests, 13 agent/server tests
npm start
```
Page: GitHub Pages (`main`, `/docs`). Backend: Cloudflare Worker or Render; set `GROQ_API_KEY` and `ACCESS_CODE` only in the host's secret settings, then open the page once with `?api=https://your-backend`.

Not proven: real model runs, real customer rosters, real deploys.
