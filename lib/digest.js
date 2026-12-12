'use strict';
// End-to-end watch: pull the roster from the customer's own export URL, run the agent, compare with the last run,
// and post a short digest to Slack. Nothing is sent to customers; the digest goes to an internal channel only.
const { analyze, money } = require('./roster');
const { runAgent, basePlan } = require('./agent');
const { resolveLLM } = require('./llm');
const key = s => s.brand + ' ' + s.id;

function snapshot(R) { const st = {}; R.stores.forEach(s => (st[key(s)] = s.status)); return { asOf: R.asOf, ranAt: new Date().toISOString(), statuses: st }; }
function diff(prev, R) {
  if (!prev || !prev.statuses) return null;
  const d = { newlyLive: [], wentQuiet: [], newlyReady: [], newlyBlocked: [], newStores: 0 };
  R.stores.forEach(s => { const was = prev.statuses[key(s)]; if (!was) { d.newStores++; return; } if (was === s.status) return;
    if (s.status === 'live' && was !== 'live_down') d.newlyLive.push(key(s)); else if (s.status === 'live_down') d.wentQuiet.push(key(s)); else if (s.status === 'ready') d.newlyReady.push(key(s)); else if (s.status === 'blocked') d.newlyBlocked.push(key(s)); });
  return d;
}
function format(R, plan, d, llmLabel) {
  const L = [];
  L.push('*Rollout digest, ' + R.asOf + '*'); L.push(plan.headline);
  if (d) { const bits = [];
    if (d.newlyLive.length) bits.push(d.newlyLive.length + ' newly live (' + d.newlyLive.slice(0, 6).join(', ') + (d.newlyLive.length > 6 ? ', ...' : '') + ')');
    if (d.wentQuiet.length) bits.push(d.wentQuiet.length + ' stopped reporting (' + d.wentQuiet.slice(0, 6).join(', ') + ')');
    if (d.newlyReady.length) bits.push(d.newlyReady.length + ' newly ready');
    if (d.newlyBlocked.length) bits.push(d.newlyBlocked.length + ' newly blocked');
    L.push('Since last run: ' + (bits.length ? bits.join('; ') : 'no status changes') + '.'); }
  else L.push('First run, so there is no comparison yet.');
  L.push(''); L.push('*Do first*');
  plan.actions.slice(0, 3).forEach((a, i) => L.push((i + 1) + '. ' + a.title + ' (' + a.stores.length + ' ' + (a.stores.length === 1 ? 'store' : 'stores') + (a.fee ? ', ' + money(a.fee) + '/mo' : '') + '). Owner: ' + a.owner + '.'));
  L.push(''); L.push('_' + (plan.source === 'agent' ? 'Plan by ' + llmLabel : 'Rule-based plan') + '. Drafts only: nothing was sent to customers._');
  return L.join('\n').slice(0, 3500);
}
async function runDigest(o) {
  const env = o.env || {}; const f = o.fetchImpl || fetch;
  if (!env.ROSTER_URL) throw new Error('ROSTER_URL is not set.');
  const headers = {}; if (env.ROSTER_AUTH) headers.authorization = env.ROSTER_AUTH;
  const r = await f(env.ROSTER_URL, { headers }); if (!r.ok) throw new Error('Could not fetch the roster (' + r.status + ').');
  const text = await r.text(); const R = analyze(text, {}); if (R.error) throw new Error('Roster problem: ' + R.error);
  const llm = resolveLLM(env); let plan, usedAgent = false;
  if (llm.enabled && R.stores.length <= 500) { try { plan = (await runAgent({ result: R, llm, fetchImpl: o.fetchImpl, sleep: o.sleep })).plan; usedAgent = plan.source === 'agent'; } catch (e) { plan = basePlan(R); } } else plan = basePlan(R);
  const prev = o.state ? await o.state.get() : null; const d = diff(prev, R);
  const msg = format(R, plan, d, llm.label);
  let posted = false;
  if (env.SLACK_WEBHOOK_URL) { const p = await f(env.SLACK_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: msg }) }); if (!p.ok) throw new Error('Slack webhook rejected the message (' + p.status + ').'); posted = true; }
  if (o.state) await o.state.set(snapshot(R));
  return { ok: true, asOf: R.asOf, totals: R.totals, changes: d, agent: usedAgent, posted, message: msg };
}
module.exports = { runDigest, diff, snapshot, format };
