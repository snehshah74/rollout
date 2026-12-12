'use strict';
const assert = require('assert'); const { handle } = require('../lib/handler'); let n = 0; const t = async (name, f) => { await f(); n++; console.log('ok  ' + name); };
(async () => {
  const logs = []; const deps = { log: l => logs.push(JSON.parse(l)) };
  await t('a visit is logged with a clean tag and the rough place', async () => { const r = await handle({ method: 'POST', route: 'track', body: { evt: 'visit', r: 'Max Sim!<x>' }, headers: {}, meta: { country: 'US', region: 'Washington' } }, {}, deps); assert.equal(r.status, 204); const l = logs.pop(); assert.equal(l.evt, 'visit'); assert.equal(l.r, 'maxsimx'); assert.equal(l.where, 'US/Washington'); });
  await t('an upload logs only a row count', async () => { await handle({ method: 'POST', route: 'track', body: JSON.stringify({ evt: 'upload', r: 'brad', n: 19, csv: 'SECRET-CONTENT' }), headers: {} }, {}, deps); const l = logs.pop(); assert.equal(l.evt, 'upload'); assert.equal(l.n, 19); assert(!JSON.stringify(l).includes('SECRET')); });
  await t('unknown events and wrong methods are refused and not logged', async () => { const before = logs.length; assert.equal((await handle({ method: 'POST', route: 'track', body: { evt: 'x' }, headers: {} }, {}, deps)).status, 400); assert.equal((await handle({ method: 'GET', route: 'track', headers: {} }, {}, deps)).status, 405); assert.equal(logs.length, before); });
  await t('no tag becomes none and counts are bounded', async () => { await handle({ method: 'POST', route: 'track', body: { evt: 'upload', n: 9e12 }, headers: {} }, {}, deps); const l = logs.pop(); assert.equal(l.r, 'none'); assert(l.n <= 1e6); });
  await t('an agent request is logged with its tag, status and no body content', async () => { await handle({ method: 'POST', route: 'agent', body: { r: 'dragos', csv: 'SECRET-CONTENT' }, headers: {} }, {}, deps); const l = logs.pop(); assert.equal(l.evt, 'run'); assert.equal(l.r, 'dragos'); assert.equal(typeof l.status, 'number'); assert(!JSON.stringify(l).includes('SECRET')); });
  await t('a page ping is not logged as a run', async () => { const before = logs.length; await handle({ method: 'GET', route: 'agent', headers: {} }, {}, deps); assert.equal(logs.length, before); });
  await t('a logging failure never breaks a request', async () => { const r = await handle({ method: 'POST', route: 'track', body: { evt: 'visit' }, headers: {} }, {}, { log: () => { throw new Error('boom'); } }); assert.equal(r.status, 204); });
  console.log(n + ' tracking tests passed');
})().catch(e => { console.error(e); process.exit(1); });
