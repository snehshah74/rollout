'use strict';
// Shared request logic for every host (Vercel, Node/Render/Docker, Cloudflare Workers).
// A tool plugs in lib/domain.js (prepare) and lib/agent.js (basePlan, runAgent); nothing else here is tool-specific.
const D = require('./domain'); const A = require('./agent'); const { resolveLLM } = require('./llm');
const hits = new Map(); const MAX_BODY = 1800000;
// Tracking: only a short tag from the link (?r=name), the event type, a row count and the rough place. Never file contents, never an address.
const SAFE_TAG = s => String(s || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
const where = req => { const m = (req && req.meta) || {}; return [m.country, m.region].filter(Boolean).join('/').slice(0, 40); };
function track(deps, o) { try { const line = JSON.stringify(Object.assign({ track: 1 }, o)); ((deps && deps.log) || console.log)(line); } catch (e) { /* tracking never breaks a request */ } }
const asObj = b => { if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } } return b && typeof b === 'object' ? b : {}; };
async function handle(req, env, deps) {
  const t0 = Date.now(); const out = await handleCore(req, env, deps);
  try { if ((req.route || 'agent') === 'agent' && req.method === 'POST') track(deps, { evt: 'run', r: SAFE_TAG(asObj(req.body).r) || 'none', status: out.status, mode: (out.body && out.body.mode) || null, error: !!(out.body && out.body.error), ms: Date.now() - t0, where: where(req) }); } catch (e) { /* ignore */ }
  return out;
}
async function handleCore(req, env, deps) {
  env = env || {}; deps = deps || {};
  const route = req.route || 'agent', llm = resolveLLM(env), codeOn = !!env.ACCESS_CODE;
  if (req.method === 'OPTIONS') return { status: 204, body: null };
  if (route === 'track') {
    if (req.method !== 'POST') return { status: 405, body: { error: 'Use POST.' } };
    const tb = asObj(req.body), ev = tb.evt === 'upload' ? 'upload' : tb.evt === 'visit' ? 'visit' : null;
    if (!ev) return { status: 400, body: { error: 'Unknown event.' } };
    track(deps, { evt: ev, r: SAFE_TAG(tb.r) || 'none', n: Math.max(0, Math.min(1e6, Math.floor(+tb.n || 0))), where: where(req) });
    return { status: 204, body: null };
  }
  if (route === 'feed') { // latest data from a URL you set, for example an export your own job refreshes
    if (!env.DATA_URL) return { status: 404, body: { error: 'No live feed is set up. Set DATA_URL on the server.' } };
    if (!codeOn) return { status: 503, body: { error: 'Set ACCESS_CODE on the server to protect the live feed.' } };
    if ((req.headers || {})['x-access-code'] !== env.ACCESS_CODE) return { status: 401, body: { error: 'Enter the access code to load the latest data.' } };
    try { const f = deps.fetchImpl || fetch; const h = {}; if (env.DATA_AUTH) h.authorization = env.DATA_AUTH; const r = await f(env.DATA_URL, { headers: h }); if (!r.ok) return { status: 502, body: { error: 'The live feed answered with ' + r.status + '.' } }; const text = await r.text(); if (text.length > MAX_BODY) return { status: 413, body: { error: 'The live feed is larger than 1.8 MB. Send a smaller export.' } }; return { status: 200, body: { csv: text, source: 'live' } }; }
    catch (e) { return { status: 502, body: { error: 'Could not reach the live feed: ' + String(e.message || e).slice(0, 160) } }; }
  }
  if (req.method === 'GET') return { status: 200, body: { enabled: llm.enabled, provider: llm.provider || null, model: llm.enabled ? llm.model : null, needsCode: codeOn, feed: !!(env.DATA_URL && codeOn) } };
  if (req.method !== 'POST') return { status: 405, body: { error: 'Use POST.' } };
  let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } } body = body || {};
  if (JSON.stringify(body).length > MAX_BODY) return { status: 413, body: { error: 'That input is too large for the agent (limit about 1.8 MB).' } };
  const p = D.prepare(body); if (p.error) return { status: 400, body: { error: p.error } };
  const ctx = p.ctx;
  if (!llm.enabled) return { status: 200, body: { plan: A.basePlan(ctx), trace: [], mode: 'rules', note: 'No model is configured on the server, so this is the rule-based result.' } };
  if (codeOn && body.code !== env.ACCESS_CODE) return { status: 401, body: { error: 'Enter the access code to run the agent.' } };
  const ip = String((req.headers || {})['x-forwarded-for'] || (req.headers || {})['cf-connecting-ip'] || 'x').split(',')[0].trim(); const now = Date.now();
  const h = (hits.get(ip) || []).filter(t => now - t < 3600e3); if (h.length >= (+env.RUNS_PER_HOUR || 12)) return { status: 429, body: { error: 'Too many agent runs from this address. Try again in an hour.' } }; h.push(now); hits.set(ip, h);
  try { const out = await A.runAgent({ ctx, question: body.question ? String(body.question) : '', llm, fetchImpl: deps.fetchImpl, sleep: deps.sleep }); return { status: 200, body: { plan: out.plan, trace: out.trace, usage: out.usage, mode: out.plan.source, model: out.model || null } }; }
  catch (e) { return { status: 200, body: { error: String(e.message || e).slice(0, 300), plan: A.basePlan(ctx), mode: 'rules', trace: [] } }; }
}
module.exports = { handle };
