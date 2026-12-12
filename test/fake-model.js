'use strict';
// Scripted stand-in for an OpenAI-compatible model API (the format Groq uses). For browser tests only. Not a real model.
const http = require('http'); let i = 0;
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => {
  const body = JSON.parse(b); const q = /Question from/.test(body.messages[1].content);
  const steps = [
    [call('t1', 'list_stores', { status: 'ready', brand: 'Juniper Grill' })],
    [call('t2', 'revenue_if_fixed', { issue_code: 'POS_NO_DATA' })],
    [call('t3', 'submit_plan', { headline: 'Switch on five Juniper Grill stores today, then chase POS data for six stores.', answer: q ? 'Call Juniper Grill first: five stores are ready and worth $4,900 a month.' : '', actions: [
      { title: 'Switch on the ready Juniper Grill stores', why: 'All feeds are healthy and nothing blocks them.', owner: 'Meadow customer success', stores: ['Juniper Grill J104', 'Juniper Grill J108', 'Juniper Grill J109', 'Juniper Grill J112', 'Juniper Grill J117'] },
      { title: 'Get POS data flowing', why: 'Six stores are connected but send no data.', owner: 'Customer and Meadow support', stores: ['Juniper Grill J111', 'Juniper Grill J126', 'Lantern Noodle Bar L105'] }], watch: ['Lantern Noodle Bar L108'] })],
  ];
  const step = steps[Math.min(body.messages.filter(m => m.role === 'tool').length, 2)];
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: step } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })); }); }).listen(4555, () => console.log('fake model on 4555'));
