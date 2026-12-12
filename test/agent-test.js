'use strict';
// Checks the agent against scripted stand-ins for the model APIs (Anthropic format and the OpenAI-compatible format
// that Groq, Ollama and others use). It proves the tool loop, validation, retries, hosts and digest work.
// It does not prove how a real model behaves.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { analyze } = require('../lib/roster'); const { runAgent, basePlan } = require('../lib/agent');
const { resolveLLM } = require('../lib/llm'); const { handle } = require('../lib/handler'); const { runDigest, diff } = require('../lib/digest'); const { fileState } = require('../lib/state');
const CSV = fs.readFileSync(__dirname + '/../samples/sample-rollout.csv', 'utf8'); const R = analyze(CSV);
let n = 0; const t = async (name, f) => { await f(); n++; console.log('ok  ' + name); };
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
function serve(fn) { const seen = []; const s = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { const body = b ? JSON.parse(b) : null; seen.push({ url: req.url, headers: req.headers, body }); const r = fn(seen.length - 1, req, body); res.statusCode = r.status || 200; if (r.headers) Object.entries(r.headers).forEach(([k, v]) => res.setHeader(k, v)); res.setHeader('content-type', 'application/json'); res.end(typeof r.json === 'string' ? r.json : JSON.stringify(r.json || {})); }); }); return { s, seen }; }
const PLAN = { headline: 'Switch on 5 Juniper stores first.', actions: [{ title: 'Switch on ready stores', why: 'Nothing blocks them.', owner: 'Meadow customer success', stores: ['Juniper Grill J104', 'Juniper Grill J108', 'Ghost Brand X999'] }], watch: ['Lantern Noodle Bar L108', 'Nope Z1'] };
const anth = (...blocks) => ({ json: { content: blocks, usage: { input_tokens: 100, output_tokens: 50 } } });
const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const oa = (...calls) => ({ json: { choices: [{ message: { role: 'assistant', content: null, tool_calls: calls.map(([id, name, input]) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(input) } })) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } } });
const noSleep = () => Promise.resolve();
(async () => {
  await t('settings: groq key picks groq with a current model; local endpoint needs no key; nothing set means off', () => {
    const g = resolveLLM({ GROQ_API_KEY: 'k' }); assert.equal(g.provider, 'groq'); assert.equal(g.model, 'openai/gpt-oss-120b'); assert(/groq\.com\/openai\/v1$/.test(g.base));
    assert.equal(resolveLLM({ LLM_BASE_URL: 'http://localhost:11434/v1', LLM_MODEL: 'llama3.1' }).enabled, true);
    assert.equal(resolveLLM({}).enabled, false); assert.equal(resolveLLM({ ANTHROPIC_API_KEY: 'k' }).provider, 'anthropic'); assert.equal(resolveLLM({ LLM_PROVIDER: 'groq', LLM_API_KEY: 'k', LLM_MODEL: 'x/y' }).model, 'x/y');
  });
  await t('anthropic format: tools run, results go back, plan is validated', async () => {
    const { s, seen } = serve(i => [anth(use('a1', 'get_summary', {}), use('a2', 'list_stores', { status: 'ready', brand: 'Juniper Grill' })), anth(use('b1', 'revenue_if_fixed', { issue_code: 'POS_NO_DATA' })), anth(use('c1', 'submit_plan', PLAN))][i]);
    const base = await listen(s); const out = await runAgent({ result: R, llm: { provider: 'anthropic', key: 'test-key', base, model: 'm', label: 'a' }, sleep: noSleep }); s.close();
    assert.equal(seen.length, 3); assert.equal(seen[0].headers['x-api-key'], 'test-key'); assert.equal(seen[0].url, '/v1/messages');
    const tr = seen[2].body.messages.slice(-1)[0].content[0]; assert.equal(tr.type, 'tool_result'); assert.equal(tr.tool_use_id, 'b1'); assert(JSON.parse(tr.content).monthly_revenue_unlocked > 0);
    assert.match(seen[0].body.messages[0].content, /Starting summary/);
    assert.deepEqual(out.plan.actions[0].stores, ['Juniper Grill J104', 'Juniper Grill J108']); assert.equal(out.plan.actions[0].dropped, 1);
    assert.equal(out.plan.actions[0].fee, R.stores.filter(x => x.brand === 'Juniper Grill' && ['J104', 'J108'].includes(x.id)).reduce((a, x) => a + x.fee, 0));
    assert.deepEqual(out.plan.watch, ['Lantern Noodle Bar L108']); assert.equal(out.plan.emails.length, 3); assert.equal(out.usage.input, 300);
  });
  await t('openai-compatible format (Groq, Ollama): tool calls parsed, results sent as tool messages', async () => {
    const { s, seen } = serve(i => [oa(['c1', 'list_stores', { status: 'blocked', limit: 3 }]), oa(['c2', 'submit_plan', PLAN])][i]);
    const base = await listen(s); const out = await runAgent({ result: R, llm: { provider: 'groq', key: 'gsk_test', base, model: 'openai/gpt-oss-120b', label: 'groq' }, sleep: noSleep }); s.close();
    assert.equal(seen[0].url, '/chat/completions'); assert.equal(seen[0].headers.authorization, 'Bearer gsk_test');
    assert.equal(seen[0].body.messages[0].role, 'system'); assert.equal(seen[0].body.tools[0].type, 'function'); assert.equal(seen[0].body.reasoning_effort, 'low');
    const m = seen[1].body.messages; const toolMsg = m[m.length - 1]; assert.equal(toolMsg.role, 'tool'); assert.equal(toolMsg.tool_call_id, 'c1'); assert.equal(JSON.parse(toolMsg.content).shown, 3);
    assert.equal(m[m.length - 2].role, 'assistant'); assert(m[m.length - 2].tool_calls.length === 1);
    assert.equal(out.plan.source, 'agent'); assert.equal(out.trace.length, 2);
  });
  await t('no key header is sent to a local endpoint that needs none', async () => { const { s, seen } = serve(() => oa(['c', 'submit_plan', PLAN])); const base = await listen(s); await runAgent({ result: R, llm: { provider: 'openai', key: '', base, model: 'llama3.1', label: 'o' }, sleep: noSleep }); s.close(); assert.equal(seen[0].headers.authorization, undefined); });
  await t('rate limit (429) is retried and then succeeds', async () => { const { s, seen } = serve(i => i === 0 ? { status: 429, headers: { 'retry-after': '0' }, json: { error: 'slow down' } } : oa(['c', 'submit_plan', PLAN])); const base = await listen(s); const out = await runAgent({ result: R, llm: { provider: 'groq', key: 'k', base, model: 'm', label: 'g' }, sleep: noSleep }); s.close(); assert.equal(seen.length, 2); assert.equal(out.plan.source, 'agent'); });
  await t('a 400 about reasoning_effort is retried without it', async () => { const { s, seen } = serve(i => i === 0 ? { status: 400, json: { error: 'unsupported' } } : oa(['c', 'submit_plan', PLAN])); const base = await listen(s); await runAgent({ result: R, llm: { provider: 'groq', key: 'k', base, model: 'openai/gpt-oss-20b', label: 'g' }, sleep: noSleep }); s.close(); assert.equal(seen[0].body.reasoning_effort, 'low'); assert.equal(seen[1].body.reasoning_effort, undefined); });
  await t('bad key gives a plain error', async () => { const { s } = serve(() => ({ status: 401, json: { error: 'bad' } })); const base = await listen(s); await assert.rejects(runAgent({ result: R, llm: { provider: 'groq', key: 'bad', base, model: 'm', label: 'g' }, sleep: noSleep }), /failed \(401\)/); s.close(); });
  await t('an agent that never submits falls back to the rule-based plan', async () => { const { s } = serve(() => oa()); const base = await listen(s); const out = await runAgent({ result: R, llm: { provider: 'groq', key: 'k', base, model: 'm', label: 'g' }, maxTurns: 3, sleep: noSleep }); s.close(); assert.equal(out.plan.source, 'rules'); assert(out.plan.actions.length > 3); });
  await t('unknown tools and bad lookups return errors, not crashes', async () => { const { s, seen } = serve(i => [oa(['x', 'get_store', { brand: 'Nobody', id: '1' }], ['y', 'nonsense', {}]), oa(['z', 'submit_plan', { headline: 'h', actions: [] }])][i]); const base = await listen(s); const out = await runAgent({ result: R, llm: { provider: 'groq', key: 'k', base, model: 'm', label: 'g' }, sleep: noSleep }); s.close(); assert.equal(out.plan.source, 'agent'); const msgs = seen[1].body.messages.filter(m => m.role === 'tool'); assert(/No such store/.test(msgs[0].content)); assert(/Unknown tool/.test(msgs[1].content)); });
  await t('question is passed through and answer returned', async () => { const { s, seen } = serve(() => oa(['q', 'submit_plan', { headline: 'h', answer: 'Call Juniper Grill first.', actions: [] }])); const base = await listen(s); const out = await runAgent({ result: R, question: 'Who should CS call first?', llm: { provider: 'groq', key: 'k', base, model: 'm', label: 'g' }, sleep: noSleep }); s.close(); assert(/Who should CS call first/.test(seen[0].body.messages[1].content)); assert.equal(out.plan.answer, 'Call Juniper Grill first.'); });
  await t('rule-based plan ranks by revenue and covers every brand', () => { const p = basePlan(R); for (let i = 1; i < p.actions.length; i++) assert(p.actions[i - 1].fee >= p.actions[i].fee); assert.equal(p.emails.length, 3); });
  await t('handler: ping, no-model fallback, access code, size limit, key never exposed', async () => {
    let r = await handle({ method: 'GET' }, {}); assert.equal(r.body.enabled, false);
    r = await handle({ method: 'GET' }, { GROQ_API_KEY: 'secret-key', ACCESS_CODE: 'x' }); assert.equal(r.body.provider, 'groq'); assert.equal(r.body.needsCode, true); assert(!JSON.stringify(r.body).includes('secret-key'));
    r = await handle({ method: 'POST', body: { csv: CSV } }, {}); assert.equal(r.status, 200); assert.equal(r.body.mode, 'rules');
    r = await handle({ method: 'POST', body: { csv: CSV } }, { GROQ_API_KEY: 'k', ACCESS_CODE: 'sesame' }); assert.equal(r.status, 401);
    r = await handle({ method: 'POST', body: { csv: 'x'.repeat(1000001) } }, {}); assert.equal(r.status, 413);
    r = await handle({ method: 'POST', body: { csv: 'a,b\n1,2' } }, {}); assert.equal(r.status, 400);
  });
  await t('handler: a failing model falls back to the rule-based plan with the error shown', async () => { const { s } = serve(() => ({ status: 401, json: {} })); const base = await listen(s); const r = await handle({ method: 'POST', body: { csv: CSV }, headers: { 'x-forwarded-for': '9.9.9.9' } }, { LLM_PROVIDER: 'openai', LLM_BASE_URL: base, LLM_API_KEY: 'bad', LLM_MODEL: 'm' }, { sleep: noSleep }); s.close(); assert.equal(r.status, 200); assert.equal(r.body.mode, 'rules'); assert(/failed \(401\)/.test(r.body.error)); });
  await t('handler: per-address run limit', async () => { const env = { RUNS_PER_HOUR: '2', LLM_BASE_URL: 'http://127.0.0.1:1', LLM_PROVIDER: 'openai', LLM_MODEL: 'm' }; let last; for (let i = 0; i < 3; i++) last = await handle({ method: 'POST', body: { csv: CSV }, headers: { 'x-forwarded-for': '7.7.7.7' } }, env, { sleep: noSleep }); assert.equal(last.status, 429); });
  await t('digest: fetches the roster, posts to Slack, then reports changes since last run', async () => {
    let roster = CSV; const slack = []; const state = fileState(path.join(os.tmpdir(), 'mr-state-' + process.pid + '.json')); try { fs.unlinkSync(state.file); } catch (e) {}
    const { s } = serve((i, req, body) => req.url === '/roster.csv' ? { json: roster } : (slack.push(body), { json: 'ok' })); // note: roster served as JSON string
    s.removeAllListeners('request'); s.on('request', (req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { if (req.url === '/roster.csv') { res.setHeader('content-type', 'text/csv'); return res.end(roster); } slack.push(JSON.parse(b)); res.end('ok'); }); });
    const base = await listen(s); const env = { ROSTER_URL: base + '/roster.csv', SLACK_WEBHOOK_URL: base + '/hook' };
    const a = await runDigest({ env, state }); assert.equal(a.posted, true); assert.equal(a.changes, null); assert(/First run/.test(slack[0].text)); assert(/Drafts only/.test(slack[0].text));
    roster = CSV.replace(/^(.*J106.*),Pending,/m, '$1,Live,').replace(/^(Juniper Grill,J104,.*?),Installed,/m, '$1,Live,');
    const b = await runDigest({ env, state }); s.close(); assert(b.changes.newlyLive.length >= 1, JSON.stringify(b.changes)); assert(/newly live/.test(slack[1].text));
  });
  await t('digest: bad roster URL and webhook errors are reported', async () => { await assert.rejects(runDigest({ env: {} }), /ROSTER_URL/); await assert.rejects(runDigest({ env: { ROSTER_URL: 'http://x' }, fetchImpl: async () => ({ ok: false, status: 404 }) }), /404/); });
  await t('digest endpoint needs its token', async () => { let r = await handle({ method: 'POST', headers: {}, route: 'digest' }, {}); assert.equal(r.status, 503); r = await handle({ method: 'POST', headers: { 'x-digest-token': 'no' }, route: 'digest' }, { DIGEST_TOKEN: 'yes', ROSTER_URL: 'http://x' }); assert.equal(r.status, 401); });
  await t('cloudflare worker: routes the API, falls through to assets', async () => {
    const w = require('../worker.js'); const assets = { fetch: async () => new Response('<html>board</html>') };
    let r = await w.fetch(new Request('https://x.dev/api/agent'), { ASSETS: assets, GROQ_API_KEY: 'k' }); const j = await r.json(); assert.equal(j.provider, 'groq');
    r = await w.fetch(new Request('https://x.dev/api/agent', { method: 'POST', body: JSON.stringify({ csv: CSV }) }), { ASSETS: assets }); assert.equal((await r.json()).mode, 'rules');
    r = await w.fetch(new Request('https://x.dev/'), { ASSETS: assets }); assert.match(await r.text(), /board/);
  });
  await t('self-hosted server: serves the board and the API', async () => {
    const { server } = require('../server.js'); const base = await listen(server); let r = await fetch(base + '/'); assert.equal(r.status, 200); assert.match(await r.text(), /Rollout board/);
    r = await fetch(base + '/api/agent'); assert.equal((await r.json()).enabled, false); r = await fetch(base + '/api/agent', { method: 'POST', body: JSON.stringify({ csv: CSV }) }); assert.equal((await r.json()).mode, 'rules');
    r = await fetch(base + '/../package.json'); assert.equal(r.status, 404); r = await fetch(base + '/healthz'); assert.equal(await r.text(), 'ok'); server.close();
  });
  await t('diff reports new stores and ignores unchanged ones', () => { const prev = { statuses: { 'Juniper Grill J101': 'live' } }; const d = diff(prev, R); assert(d.newStores > 50); assert.equal(d.newlyLive.length, 0); });
  console.log(n + ' agent tests passed');
})().catch(e => { console.error(e); process.exit(1); });
