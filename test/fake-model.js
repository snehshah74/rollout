'use strict';
// Scripted stand-in for an OpenAI-compatible model API. For browser tests only. Not a real model.
const http = require('http');
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const H = 'Harbor Burgers|customer_it|Customer IT has not opened the network ports', B = 'Bluebird Pizza|hardware|Camera shipment delayed at the carrier', J = 'Juniper Cafe|training|Staff training not yet scheduled';
http.createServer((req, res) => { let body = ''; req.on('data', c => body += c); req.on('end', () => {
  const m = JSON.parse(body), q = /Question from/.test(m.messages[1].content), nt = m.messages.filter(x => x.role === 'assistant').length;
  const steps = [[call('t1', 'get_summary', {}), call('t1b', 'list_blockers', {})], [call('t2', 'get_store', { store: 'HAR-03' }), call('t2b', 'simulate_clear', { groups: [H, B] })],
    [call('t3', 'submit_plan', { order: [{ group: J, reason: 'Fastest to fix.' }, { group: 'Made Up|x|y', reason: 'x' }, { group: B, reason: 'Loaner kits unblock installs.' }], summary: 'Training first, then hardware.', answer: q ? 'Harbor stays first because it has been open 27 days.' : '' })]];
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: steps[Math.min(nt, 2)] } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
}); }).listen(+process.env.FAKE_PORT || 5702);
