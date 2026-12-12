'use strict';
// The agent reads the rollout, sizes what clearing each blocker unlocks, and orders the blockers. It can only name blockers the rules found.
// Blockers that have been open 21 days or more always stay ahead of newer ones. Owners, fixes and customer messages come from a fixed
// table by blocker category; revenue and store counts are calculated by the server.
const { makeClient } = require('./llm'); const D = require('./domain');
const TOOLS = [
  { name: 'get_summary', description: 'Stores by status, revenue waiting on go-live, and revenue held up by blockers.', input_schema: { type: 'object', properties: {} } },
  { name: 'list_blockers', description: 'Blockers grouped by customer and cause: id, stores affected, monthly revenue waiting, days open, owner.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_store', description: 'One store: stage, target go-live date, status, and blocker.', input_schema: { type: 'object', properties: { store: { type: 'string' } }, required: ['store'] } },
  { name: 'simulate_clear', description: 'Revenue and stores unlocked if the chosen blocker groups were cleared.', input_schema: { type: 'object', properties: { groups: { type: 'array', items: { type: 'string' } } }, required: ['groups'] } },
  { name: 'submit_plan', description: 'Submit once. "order" is a list of {group, reason}, with group an id from list_blockers and reason one plain sentence. "summary" is one plain sentence. If a question was asked, put the answer in "answer".', input_schema: { type: 'object', properties: { order: { type: 'array', items: { type: 'object', properties: { group: { type: 'string' }, reason: { type: 'string' } } } }, summary: { type: 'string' }, answer: { type: 'string' } }, required: ['order', 'summary'] } },
];
const SYSTEM = `You help a deployment lead at a company that installs camera software in restaurant and cafe chains. Stores are moving toward go-live; some are blocked. You decide which blockers to work first.

Rules:
- Read the summary and blockers with the tools before you decide. Size options with simulate_clear.
- Only name blocker groups that list_blockers returned.
- Blockers open 21 days or longer stay at the top whatever their revenue. After those, favour the most monthly revenue per customer ask.
- Revenue figures are monthly and come from the roster. Never estimate a number yourself.
- Plain language, no exclamation marks. Finish by calling submit_plan once.`;
function runTool(name, input, ctx) {
  const A = ctx.rules;
  if (name === 'get_summary') return { as_of: A.today, stores: A.total, counts: A.counts, monthly_revenue_waiting: A.waiting, held_up_by_blockers: A.blockedWaiting };
  if (name === 'list_blockers') return { groups: A.groups.map(g => ({ group: g.id, customer: g.brand, cause: g.text, category: g.label, owner: g.owner, stores: g.stores.length, monthly_revenue_waiting: g.waiting, days_open: g.oldest, open_21_days_or_more: g.escalate })) };
  if (name === 'get_store') { const s = A.stores.find(x => x.id === String(input.store)); return s ? { store: s.id, customer: s.brand, stage: D.STAGES[Math.max(s.stage - 1, 0)] + (s.stage ? ' done' : ' (not started)'), steps_done: s.stage + ' of 6', target_go_live: s.target || 'none', status: s.status, days_past_target: s.over, monthly_revenue: s.mrr, blocker: s.blocker ? s.blocker.text : null } : { error: 'No such store.' }; }
  if (name === 'simulate_clear') { const r = D.simulateClear(A, (Array.isArray(input.groups) ? input.groups : []).map(String)); return { groups: r.groups, stores: r.stores, monthly_revenue_unlocked: r.unlocked, monthly_revenue_still_waiting: r.remaining }; }
  return { error: 'Unknown tool.' };
}
const describe = (n, i, o) => n === 'get_summary' ? 'Read ' + o.stores + ' stores' : n === 'list_blockers' ? 'Listed ' + (o.groups || []).length + ' blockers' : n === 'get_store' ? 'Looked at ' + (i.store || '?') : n === 'simulate_clear' ? 'Sized ' + (o.groups || 0) + ' blockers: ' + D.money(o.monthly_revenue_unlocked || 0) + ' a month' : n;
function assemble(ctx, order, reasons, source, summary, answer) {
  const A = ctx.rules, byId = {}; A.groups.forEach(g => byId[g.id] = g);
  const items = order.map(id => { const g = byId[id]; return { group: g.id, brand: g.brand, cause: g.text, label: g.label, owner: g.owner, fix: g.fix, ask: g.ask, stores: g.stores.length, storeIds: g.stores, waiting: g.waiting, oldest: g.oldest, escalate: g.escalate, reason: reasons[id] || '' }; });
  const sim = D.simulateClear(A, order); return { source, items, unlocked: sim.unlocked, stores: sim.stores, summary, answer };
}
function build(ctx, sub, source) {
  sub = sub || {}; const ids = ctx.rules.groups.map(g => g.id), rank = {}, reasons = {}; (Array.isArray(sub.order) ? sub.order : []).forEach((x, i) => { const id = String(x && x.group); if (ids.includes(id) && rank[id] == null) { rank[id] = i; reasons[id] = String(x.reason || '').slice(0, 200); } });
  const sorted = ctx.rules.groups.slice().sort((a, b) => (b.escalate - a.escalate) || ((rank[a.id] == null ? 999 : rank[a.id]) - (rank[b.id] == null ? 999 : rank[b.id])) || b.waiting - a.waiting).map(g => g.id);
  return assemble(ctx, sorted, reasons, source, String(sub.summary || '').slice(0, 300), String(sub.answer || '').slice(0, 500));
}
function basePlan(ctx) { const ids = ctx.rules.groups.slice().sort((a, b) => (b.escalate - a.escalate) || b.waiting - a.waiting).map(g => g.id); return assemble(ctx, ids, {}, 'rules', '', ''); }
async function runAgent(o) {
  const ctx = o.ctx, client = o.client || makeClient(o.llm, { fetchImpl: o.fetchImpl, sleep: o.sleep }), maxTurns = o.maxTurns || 9;
  client.start(SYSTEM, TOOLS, ctx.rules.total + ' stores as of ' + ctx.rules.today + '; ' + ctx.rules.groups.length + ' blocker groups.\n\n' + (o.question ? 'Question from the deployment lead: ' + String(o.question).slice(0, 400) + '\n\n' : '') + 'Read the rollout with the tools, size your options, then submit your plan.');
  const trace = [], usage = { input: 0, output: 0 }; let sub = null;
  for (let t = 0; t < maxTurns && !sub; t++) {
    const x = await client.step(); usage.input += x.usage.input; usage.output += x.usage.output;
    if (!x.calls.length) { client.nudge('Call submit_plan now.'); continue; }
    const results = [];
    for (const c of x.calls) {
      if (c.name === 'submit_plan') { sub = c.input || {}; trace.push({ tool: 'submit_plan', note: 'Plan submitted' }); results.push({ id: c.id, content: 'Received.' }); continue; }
      const out = runTool(c.name, c.input || {}, ctx); trace.push({ tool: c.name, input: c.input || {}, note: describe(c.name, c.input || {}, out) }); results.push({ id: c.id, content: JSON.stringify(out).slice(0, 4500) });
    }
    client.addResults(results);
  }
  if (!sub) { const b = basePlan(ctx); b.note = 'The agent did not finish, so this is the rule-based plan.'; return { plan: b, trace, usage }; }
  return { plan: build(ctx, sub, 'agent'), trace, usage, model: client.label };
}
module.exports = { TOOLS, SYSTEM, runTool, basePlan, build, runAgent };
