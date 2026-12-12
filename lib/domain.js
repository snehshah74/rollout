'use strict';
// Launch runway: stores moving toward go-live. Each store has a stage (0 to 6 steps done), a target go-live date, a monthly revenue
// figure and, when stuck, a blocker with a category and the date it began. Dates are YYYY-MM-DD. Browser and server.
const STAGES = ['Hardware shipped', 'Installed', 'Network check', 'Staff trained', 'Recording rules set', 'Live'];
const CATS = {
  customer_it: { label: 'Customer IT', owner: 'Customer IT', fix: 'Ask the customer to open the network ports and allow-list the devices', ask: 'Could your IT team open the ports and allow-list the devices listed in the setup guide for these stores?' },
  hardware: { label: 'Hardware', owner: 'Hardware ops', fix: 'Chase the shipment and offer a loaner kit', ask: 'We are chasing the shipment for these stores. Can we send a loaner kit so installs are not held up?' },
  training: { label: 'Training', owner: 'Customer success', fix: 'Book the staff training sessions', ask: 'Could we book a 45-minute training session with each store manager this week?' },
  legal: { label: 'Contract or legal', owner: 'Customer legal', fix: 'Get the data-recording consent signed off', ask: 'The recording consent form is still open for these stores. Who can sign it off on your side?' },
  other: { label: 'Other', owner: 'Deployment lead', fix: 'Find out what is blocking these stores', ask: 'Can you tell us what is holding these stores up so we can help?' },
};
const CIDS = Object.keys(CATS), MS = 86400000;
const dn = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / MS : null; };
const ds = n => new Date(n * MS).toISOString().slice(0, 10);
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const TODAY = '2026-12-11';
function makeSample(seed) {
  const R = rng(seed || 20261211), today = dn(TODAY), stores = [];
  const brands = [['Harbor Burgers', 9, 'Harbor'], ['Bluebird Pizza', 7, 'Bluebird'], ['Juniper Cafe', 6, 'Juniper']];
  const BLK = { 'Harbor Burgers': { n: 5, cat: 'customer_it', text: 'Customer IT has not opened the network ports', since: '2026-11-14' }, 'Bluebird Pizza': { n: 3, cat: 'hardware', text: 'Camera shipment delayed at the carrier', since: '2026-12-01' }, 'Juniper Cafe': { n: 2, cat: 'training', text: 'Staff training not yet scheduled', since: '2026-11-26' } };
  const cities = ['Reno', 'Dayton', 'Tulsa', 'Fresno', 'Akron', 'Boise', 'Mesa', 'Salem', 'Provo'];
  brands.forEach(([brand, n]) => { const b = BLK[brand]; for (let i = 0; i < n; i++) {
    const id = brand.split(' ')[0].slice(0, 3).toUpperCase() + '-' + String(i + 1).padStart(2, '0'), mrr = Math.round((6 + R() * 8) * 10) * 100, name = cities[(i + brand.length) % 9] + ' ' + (100 + Math.floor(R() * 800));
    let stage, target, blocker = null, live = null;
    if (i < b.n) { stage = brand === 'Harbor Burgers' ? 2 : brand === 'Bluebird Pizza' ? 0 : 3; target = ds(today - 6 + Math.floor(R() * 16)); blocker = { cat: b.cat, text: b.text, since: b.since }; }
    else if (i === b.n) { stage = 3; target = ds(today - 8); }
    else if (i < b.n + 2 && brand !== 'Juniper Cafe') { stage = 6; live = ds(today - 3 - Math.floor(R() * 30)); target = live; }
    else if (i === n - 1 && brand === 'Juniper Cafe') { stage = 6; live = ds(today - 12); target = live; }
    else { stage = 3 + Math.floor(R() * 2); target = ds(today + 4 + Math.floor(R() * 40)); }
    stores.push({ id, brand, name, mrr, stage, target, blocker, live }); } });
  return { today: TODAY, stores };
}
function analyze(stores, todayStr) {
  const today = dn(todayStr) != null ? dn(todayStr) : dn(TODAY), out = stores.map(s => {
    const live = s.stage >= 6 || !!s.live, tgt = dn(s.target), over = tgt != null ? Math.max(0, today - tgt) : 0, daysTo = tgt != null ? tgt - today : null, since = s.blocker && dn(s.blocker.since) != null ? today - dn(s.blocker.since) : null;
    let status = live ? 'live' : s.blocker ? 'blocked' : over > 0 ? 'late' : (daysTo != null && daysTo <= 7 && s.stage < 4) ? 'at_risk' : 'on_track';
    return Object.assign({}, s, { live, status, over, daysTo, blockedDays: s.blocker ? since : null, waiting: live ? 0 : s.mrr });
  });
  const waiting = out.reduce((t, s) => t + s.waiting, 0), g = {};
  out.filter(s => s.status === 'blocked').forEach(s => { const k = s.brand + '|' + s.blocker.cat + '|' + s.blocker.text, x = g[k] = g[k] || { id: k, brand: s.brand, cat: CATS[s.blocker.cat] ? s.blocker.cat : 'other', text: s.blocker.text, stores: [], waiting: 0, oldest: 0 }; x.stores.push(s.id); x.waiting += s.mrr; x.oldest = Math.max(x.oldest, s.blockedDays || 0); });
  const groups = Object.values(g).sort((a, b) => b.waiting - a.waiting).map(x => Object.assign(x, { escalate: x.oldest >= 21, label: CATS[x.cat].label, owner: CATS[x.cat].owner, fix: CATS[x.cat].fix, ask: CATS[x.cat].ask }));
  const by = st => out.filter(s => s.status === st).length;
  return { today: ds(today), stores: out, groups, waiting, counts: { live: by('live'), blocked: by('blocked'), late: by('late'), at_risk: by('at_risk'), on_track: by('on_track') }, total: out.length, blockedWaiting: groups.reduce((t, x) => t + x.waiting, 0) };
}
function simulateClear(A, ids) { const gs = A.groups.filter(g => ids.includes(g.id)); const w = gs.reduce((t, g) => t + g.waiting, 0); return { groups: gs.length, stores: gs.reduce((t, g) => t + g.stores.length, 0), unlocked: w, remaining: A.waiting - w }; }
const money = n => '$' + Math.round(n).toLocaleString('en-US');
function splitLine(l, d) { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (ch === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (ch === d && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; }
function parseStores(csv) {
  const lines = String(csv || '').split(/\r?\n/).filter(l => l.trim()); if (lines.length < 2) return { error: 'The file needs a header row and at least one store.' };
  const d = [',', '\t', ';', '|'].sort((a, b) => lines[0].split(b).length - lines[0].split(a).length)[0], norm = s => s.toLowerCase().replace(/[^a-z]/g, '');
  const head = lines[0].split(d).map(norm), col = ns => head.findIndex(h => ns.includes(h));
  const c = { id: col(['store', 'storeid', 'location', 'id']), brand: col(['brand', 'customer', 'account']), mrr: col(['mrr', 'monthlyrevenue', 'revenue', 'arr']), stage: col(['stage', 'step', 'progress', 'status']), target: col(['golivetarget', 'target', 'golive', 'targetdate', 'launchdate']), blk: col(['blocker', 'blockedby', 'blockreason']), cat: col(['blockercategory', 'category', 'blockertype']), since: col(['blockedsince', 'since', 'blockerstart']) };
  const miss = ['id:a store column', 'brand:a brand or customer column', 'stage:a stage column'].filter(x => c[x.split(':')[0]] < 0).map(x => x.split(':')[1]); if (miss.length) return { error: 'Missing ' + miss.join(', ') + '. Found: ' + lines[0] + '.' };
  const stores = []; let skipped = 0, today = 0;
  lines.slice(1).forEach(l => { const p = splitLine(l, d).map(s => s.trim()); if (!p[c.id] || !p[c.brand]) { skipped++; return; }
    const sv = (p[c.stage] || '').toLowerCase(); let stage = /^\d+$/.test(sv) ? Math.min(+sv, 6) : /live|complete|done/.test(sv) ? 6 : STAGES.findIndex(x => sv.includes(x.toLowerCase().split(' ')[0])) + 1; if (stage < 0) stage = 0;
    const bt = c.blk >= 0 ? p[c.blk] : '', cat = c.cat >= 0 ? norm(p[c.cat]) : '', cid = CIDS.find(k => cat.includes(k.replace('_', ''))) || (/network|port|firewall|it\b|vpn|wifi/i.test(bt) ? 'customer_it' : /ship|camera|hardware|device|carrier/i.test(bt) ? 'hardware' : /train/i.test(bt) ? 'training' : /legal|contract|consent|sign/i.test(bt) ? 'legal' : 'other');
    const since = c.since >= 0 && dn(p[c.since]) != null ? p[c.since] : null; if (since) today = Math.max(today, dn(since));
    if (c.target >= 0 && dn(p[c.target]) != null) today = Math.max(today, 0);
    stores.push({ id: p[c.id], brand: p[c.brand], name: p[c.id], mrr: c.mrr >= 0 ? Math.round(parseFloat(p[c.mrr].replace(/[^0-9.]/g, '')) || 0) : 0, stage, target: c.target >= 0 && dn(p[c.target]) != null ? p[c.target] : '', blocker: bt && stage < 6 ? { cat: cid, text: bt, since: since || '' } : null, live: stage >= 6 ? 'yes' : null }); });
  if (!stores.length) return { error: 'No stores could be read.' }; if (stores.length > 400) return { error: 'More than 400 stores.' };
  return { stores, skipped };
}
module.exports = { STAGES, CATS, CIDS, TODAY, dn, ds, money, makeSample, analyze, simulateClear, parseStores,
  prepare(body) { const rows = body && body.stores; if (!Array.isArray(rows) || !rows.length) return { error: 'Send stores as a list of {id, brand, mrr, stage, target, blocker}.' }; if (rows.length > 400) return { error: 'The agent takes up to 400 stores.' };
    const stores = []; for (const r of rows) { if (!r || !r.id || !r.brand) return { error: 'Each store needs an id and a brand.' }; const st = Math.min(Math.max(Math.round(+r.stage) || 0, 0), 6), b = r.blocker && r.blocker.text ? { cat: CIDS.includes(r.blocker.cat) ? r.blocker.cat : 'other', text: String(r.blocker.text).slice(0, 120), since: String(r.blocker.since || '') } : null; stores.push({ id: String(r.id), brand: String(r.brand), name: String(r.name || r.id), mrr: Math.max(+r.mrr || 0, 0), stage: st, target: String(r.target || ''), blocker: st >= 6 ? null : b, live: st >= 6 ? 'yes' : null }); }
    const today = dn(body.today) != null ? body.today : TODAY; return { ctx: { stores, today, rules: analyze(stores, today) } }; } };
