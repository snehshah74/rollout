'use strict';
// An agent that investigates a store roster with tools and returns a ranked action plan.
// It runs on a server because the API key must stay secret. Without a key, basePlan() gives a rule-based plan.
const roster = require('./roster');
const { makeClient } = require('./llm');

const OWNER = {
  POS_NO_DATA: 'Customer and Meadow support', POS_STOPPED: 'Customer and Meadow support',
  CAM_NO_DATA: 'Customer', CAM_STOPPED: 'Customer', NO_CAMERA: 'Customer or installer',
  NO_MIC: 'Customer or installer', AUDIO_NO_DATA: 'Customer', AUDIO_STOPPED: 'Customer',
  CONSENT: 'Customer, with their counsel', NO_POS: 'Customer', NO_DISCLOSURE: 'Customer',
  OVERDUE: 'Meadow customer success', NO_STATE: 'Meadow customer success', DUP_STORE: 'Meadow customer success',
};
const key = s => s.brand + ' ' + s.id;

// Rule-based plan: no model needed. Ranks fixes by the monthly revenue they unlock.
function basePlan(R) {
  const actions = [];
  const ready = R.stores.filter(s => s.status === 'ready');
  if (ready.length) actions.push({ title: 'Switch on the stores that are ready', why: 'Installed, all feeds healthy, nothing blocking. This is revenue you can start today.', owner: 'Meadow customer success', stores: ready.map(key), fee: sum(ready) });
  const byCode = {};
  R.stores.filter(s => s.status === 'blocked' || s.status === 'live_down').forEach(s => s.issues.filter(i => i.sev === 'blocker').forEach(i => { (byCode[i.code] = byCode[i.code] || { i, list: [] }).list.push(s); }));
  Object.entries(byCode).forEach(([code, g]) => {
    const unlocks = g.list.filter(s => s.status === 'blocked' && s.blockers === 1);
    const down = g.list.filter(s => s.status === 'live_down');
    actions.push({ title: g.i.title.replace(/ in [A-Z]{2}$/, '').replace(/\s*\(.*?\)\s*/g, ' ').trim(), why: (unlocks.length ? unlocks.length + ' of these ' + (unlocks.length === 1 ? 'store is' : 'stores are') + ' blocked by this alone, so fixing it makes ' + (unlocks.length === 1 ? 'it' : 'them') + ' ready. ' : '') + (down.length ? down.length + ' live ' + (down.length === 1 ? 'store has' : 'stores have') + ' stopped reporting.' : ''), owner: OWNER[code] || 'Customer', stores: g.list.map(key), fee: sum(unlocks), fix: g.i.fix });
  });
  actions.sort((a, b) => b.fee - a.fee || b.stores.length - a.stores.length);
  return { headline: headline(R), actions: actions.map((a, i) => Object.assign({ priority: i + 1 }, a)), emails: R.brands.map(b => ({ brand: b.name, subject: 'Rollout update for ' + b.name, body: roster.draftNote(R, b.name) })), watch: R.stores.filter(s => s.status === 'live_down').map(key), source: 'rules' };
}
const sum = arr => arr.reduce((a, s) => a + (s.fee || 0), 0);
function headline(R) {
  const T = R.totals; const n = T.live + T.live_down;
  return n + ' of ' + T.stores + ' stores are live. ' + T.ready + ' can be switched on now' + (R.feeKnown ? ', and ' + roster.money(R.waitingFee) + ' a month is waiting on go-live.' : '.');
}

// ---- tools the model can call, all read-only on the roster ----
const TOOLS = [
  { name: 'get_summary', description: 'Counts by status, per-brand totals, revenue live vs waiting, and the list of problem types with how many stores each affects.', input_schema: { type: 'object', properties: {} } },
  { name: 'list_stores', description: 'List stores, optionally filtered. Returns brand, id, state, status, monthly fee, days overdue and the problems on each store.', input_schema: { type: 'object', properties: { status: { type: 'string', enum: ['live', 'live_down', 'ready', 'blocked', 'waiting'] }, brand: { type: 'string' }, issue_code: { type: 'string', description: 'A problem code from get_summary, such as POS_NO_DATA' }, limit: { type: 'integer' } } } },
  { name: 'get_store', description: 'Full checklist for one store.', input_schema: { type: 'object', properties: { brand: { type: 'string' }, id: { type: 'string' } }, required: ['brand', 'id'] } },
  { name: 'revenue_if_fixed', description: 'If this problem type were fixed everywhere, which blocked stores would become ready and how much monthly revenue would that unlock?', input_schema: { type: 'object', properties: { issue_code: { type: 'string' } }, required: ['issue_code'] } },
  { name: 'consent_rule', description: 'Whether recording audio in this state is flagged as needing everyone\'s consent. Not legal advice.', input_schema: { type: 'object', properties: { state: { type: 'string' } }, required: ['state'] } },
  { name: 'submit_plan', description: 'Finish. Submit the ranked plan. Call this exactly once when you have verified your findings with the other tools.', input_schema: { type: 'object', properties: {
    headline: { type: 'string', description: 'One or two sentences: where rollout stands and the single most valuable thing to do' },
    answer: { type: 'string', description: 'If the user asked a question, the direct answer in plain language' },
    actions: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, why: { type: 'string' }, owner: { type: 'string' }, stores: { type: 'array', items: { type: 'string', description: 'Brand and store id exactly as shown, such as "Juniper Grill J104"' } } }, required: ['title', 'why', 'owner', 'stores'] } },
    watch: { type: 'array', items: { type: 'string' }, description: 'Live stores that need watching, as "Brand id"' } }, required: ['headline', 'actions'] } },
];

function brief(s) { return { store: key(s), state: s.state, status: s.status, monthly_fee: s.fee, days_overdue: s.overdue || undefined, problems: s.issues.map(i => i.code + ': ' + i.title) }; }
function runTool(name, a, R) {
  a = a || {};
  if (name === 'get_summary') return { as_of: R.asOf, totals: R.totals, monthly_revenue_live: R.liveFee, monthly_revenue_waiting: R.waitingFee, brands: R.brands.map(b => ({ name: b.name, total: b.total, live: b.live, live_not_reporting: b.live_down, ready: b.ready, blocked: b.blocked, waiting: b.waiting })), problems: R.groups.map(g => ({ code: g.code, severity: g.sev, title: g.title, stores_affected: g.stores.length, fix: g.fix })) };
  if (name === 'list_stores') { let l = R.stores; if (a.status) l = l.filter(s => s.status === a.status); if (a.brand) l = l.filter(s => s.brand.toLowerCase() === String(a.brand).toLowerCase()); if (a.issue_code) l = l.filter(s => s.issues.some(i => i.code === a.issue_code)); const lim = Math.min(Math.max(+a.limit || 40, 1), 60); return { total_matching: l.length, shown: Math.min(l.length, lim), stores: l.slice(0, lim).map(brief) }; }
  if (name === 'get_store') { const s = R.stores.find(x => x.brand.toLowerCase() === String(a.brand).toLowerCase() && x.id.toLowerCase() === String(a.id).toLowerCase()); if (!s) return { error: 'No such store. Use the brand and id exactly as listed.' }; return Object.assign(brief(s), { checks: s.checks.map(c => c[0] + ': ' + c[2] + (c[1] === 'bad' ? ' (problem)' : '')), fixes: s.issues.map(i => i.fix), target: s.target }); }
  if (name === 'revenue_if_fixed') { const hit = R.stores.filter(s => s.issues.some(i => i.code === a.issue_code)); if (!hit.length) return { error: 'No stores have that problem code.' }; const unlock = hit.filter(s => s.status === 'blocked' && s.blockers === 1); return { problem: a.issue_code, stores_affected: hit.length, would_become_ready: unlock.map(key), monthly_revenue_unlocked: sum(unlock), still_blocked_by_something_else: hit.filter(s => s.status === 'blocked' && s.blockers > 1).length }; }
  if (name === 'consent_rule') { const st = String(a.state || '').toUpperCase(); return { state: st, category: roster.ALL_PARTY.includes(st) ? 'generally needs consent from everyone recorded' : roster.PARTIAL.includes(st) ? 'partial or disputed, check with counsel' : 'not flagged by this tool', note: 'Compiled from public legal summaries. Not legal advice.' }; }
  return { error: 'Unknown tool ' + name };
}

const SYSTEM = `You are a rollout analyst for a company that installs camera, audio and point-of-sale monitoring in restaurant and retail stores. A customer success manager has loaded a roster of stores. Work out what to do first to get more stores live and revenue started.

Rules:
- Use the tools to check facts before you state them. Never invent store IDs, counts, dates or dollar figures.
- Stores are written "Brand id", exactly as the tools return them.
- Rank actions by monthly revenue unlocked, then by how many stores they affect. Say who owns each action: the customer, Meadow support, or Meadow customer success.
- Customer emails are generated for you from the roster, so do not write them. Do not give legal advice; for recording consent, say to confirm with their counsel.
- Plain language, no jargon, no exclamation marks.
- Finish by calling submit_plan once. If the user asked a question, put the direct answer in "answer".`;

async function runAgent(o) {
  const R = o.result; const maxTurns = o.maxTurns || 8;
  const client = o.client || makeClient(o.llm || { provider: 'anthropic', key: o.apiKey, base: (o.baseUrl || 'https://api.anthropic.com').replace(/\/$/, ''), model: o.model || 'claude-sonnet-5-5', label: 'anthropic' }, { fetchImpl: o.fetchImpl, sleep: o.sleep });
  const first = (o.question ? 'Question from the customer success manager: ' + String(o.question).slice(0, 500) + '\n\nInvestigate with the tools, answer it, and still include the ranked actions.' : 'Investigate this roster and give me the plan for this week.') + '\n\nStarting summary (verify details with the tools before you rely on them):\n' + JSON.stringify(runTool('get_summary', {}, R));
  client.start(SYSTEM, TOOLS, first);
  const trace = []; let plan = null; const usage = { input: 0, output: 0 };
  for (let turn = 0; turn < maxTurns && !plan; turn++) {
    const r = await client.step(); usage.input += r.usage.input; usage.output += r.usage.output;
    if (!r.calls.length) { client.nudge('Call submit_plan now with your findings.'); continue; }
    const results = [];
    for (const c of r.calls) {
      if (c.name === 'submit_plan') { plan = c.input || {}; trace.push({ tool: 'submit_plan', note: 'Plan submitted' }); results.push({ id: c.id, content: 'Received.' }); continue; }
      const out = runTool(c.name, c.input, R); trace.push({ tool: c.name, input: c.input || {}, note: describe(c.name, c.input || {}, out) });
      results.push({ id: c.id, content: JSON.stringify(out).slice(0, 5000) });
    }
    client.addResults(results);
  }
  if (!plan) { const b = basePlan(R); b.note = 'The agent did not finish, so this is the rule-based plan.'; return { plan: b, trace, usage }; }
  return { plan: clean(plan, R), trace, usage, model: client.label };
}
function describe(n, a, out) {
  if (out.error) return 'No result';
  if (n === 'get_summary') return 'Read the rollout summary';
  if (n === 'list_stores') return 'Looked at ' + out.shown + ' of ' + out.total_matching + ' stores' + (a.status ? ' that are ' + a.status.replace('_', ' ') : '') + (a.issue_code ? ' with ' + a.issue_code : '') + (a.brand ? ' at ' + a.brand : '');
  if (n === 'get_store') return 'Opened ' + out.store;
  if (n === 'revenue_if_fixed') return 'Sized ' + a.issue_code + ': ' + out.would_become_ready.length + ' stores would become ready';
  if (n === 'consent_rule') return 'Checked recording rules for ' + out.state;
  return n;
}
// The model proposes; the server checks. Unknown stores are dropped and dollars are recomputed from the roster.
function clean(p, R) {
  const valid = new Map(R.stores.map(s => [key(s).toLowerCase(), s])); const str = (v, n) => String(v == null ? '' : v).slice(0, n);
  const actions = (Array.isArray(p.actions) ? p.actions : []).slice(0, 12).map((a, i) => {
    const ss = (Array.isArray(a.stores) ? a.stores : []).map(x => valid.get(String(x).toLowerCase())).filter(Boolean);
    return { priority: i + 1, title: str(a.title, 120), why: str(a.why, 500), owner: str(a.owner, 80), stores: ss.map(key), dropped: (Array.isArray(a.stores) ? a.stores.length : 0) - ss.length, fee: sum(ss.filter(s => s.status !== 'live' && s.status !== 'live_down')) };
  });
  // Customer emails are built from the roster, not written by the model, so every store number in them is real.
  return { headline: str(p.headline, 400), answer: p.answer ? str(p.answer, 1500) : '', actions, emails: R.brands.map(b => ({ brand: b.name, subject: 'Rollout update for ' + b.name, body: roster.draftNote(R, b.name) })), watch: (Array.isArray(p.watch) ? p.watch : []).filter(x => valid.has(String(x).toLowerCase())).slice(0, 30).map(String), source: 'agent' };
}
module.exports = { runAgent, basePlan, runTool, TOOLS, clean, headline };
