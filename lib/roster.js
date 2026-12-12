'use strict';
// Reads a store roster (CSV, TSV, pipe or semicolon) and works out, for every store,
// whether it is live, ready to go live, blocked, or still waiting on install.
// Column names are matched loosely so a customer's own export works without renaming.

const SYN = {
  brand: 'brand customer account chain company client banner concept',
  store_id: 'storeid store storenumber storeno storenum locationid location site siteid unit storecode',
  store_name: 'storename name locationname sitename',
  state: 'state st stateprovince statecode',
  pos: 'pos possystem posvendor posprovider posplatform',
  pos_seen: 'possynced poslastseen poslastsync posfeed lastpos lastposdata posseen poslastdata poslastsyncat',
  cameras: 'cameras cameracount cams numcameras camcount camerasregistered',
  cam_seen: 'cameralastseen camlastseen camfeed videolastseen lastvideo videoseen cameraseen cameralastdata',
  audio_on: 'audio audioenabled audioon audiorequired micsenabled',
  mics: 'mics micrcount microphones miccount nummics',
  audio_seen: 'audiolastseen miclastseen lastaudio audioseen audiofeed',
  install_date: 'installdate installed installeddate hardwareinstalled hardwareinstalldate',
  golive_target: 'golivetarget targetgolive plannedgolive targetdate golivedate plannedlaunch launchtarget',
  status: 'status stage rolloutstatus golivestatus rollout phase',
  disclosure: 'disclosuresigned staffdisclosure disclosure employeedisclosure staffnotice staffnoticesigned',
  signage: 'signage signageposted consentsignage customersignage noticeposted',
  fee: 'monthlyfee mrr fee monthlyrevenue monthlyprice',
  arr: 'arr annualfee annualrevenue annualvalue',
};
const MAP = {}; Object.entries(SYN).forEach(([k, v]) => v.split(' ').forEach(w => (MAP[w] = k)));
const norm = h => String(h).toLowerCase().replace(/[^a-z0-9]/g, '');

// States where recording audio generally needs everyone's consent (or where the rule is disputed or partial).
// Compiled from public legal summaries as a prompt to check, never as legal advice.
const ALL_PARTY = ['CA', 'FL', 'IL', 'MD', 'MA', 'MT', 'NH', 'PA', 'WA'];
const PARTIAL = ['CT', 'DE', 'MI', 'NV', 'OR'];
const HOURS_STALE = 24;

function detectDelim(lines) {
  let best = ',', score = 0;
  for (const d of [',', '\t', '|', ';']) {
    const counts = lines.slice(0, 25).map(l => l.split(d).length).sort((a, b) => a - b);
    const mode = counts[Math.floor(counts.length / 2)];
    const same = counts.filter(c => c === mode).length / counts.length;
    const sc = mode > 1 ? same * Math.min(mode, 30) : 0;
    if (sc > score) { score = sc; best = d; }
  }
  return best;
}
function records(text, delim) {
  const out = []; let f = [], cur = '', q = false, line = 1, start = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else { if (ch === '\n') line++; cur += ch; } continue; }
    if (ch === '"' && cur === '') { q = true; continue; }
    if (ch === delim) { f.push(cur); cur = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { f.push(cur); if (!(f.length === 1 && f[0].trim() === '')) out.push({ f, line: start }); f = []; cur = ''; line++; start = line; continue; }
    cur += ch;
  }
  if (cur !== '' || f.length) { f.push(cur); if (!(f.length === 1 && f[0].trim() === '')) out.push({ f, line: start }); }
  return out;
}
// Returns milliseconds since epoch (UTC) or null. Accepts YYYY-MM-DD[ T]HH:MM, MM/DD/YYYY, YYYYMMDD.
function when(s) {
  s = String(s || '').trim(); if (!s) return null; let m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(s))) return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(s))) return Date.UTC(+m[3], +m[1] - 1, +m[2], +(m[4] || 0), +(m[5] || 0));
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return null;
}
const dayStr = ms => new Date(ms).toISOString().slice(0, 10);
const yes = v => /^(y|yes|true|1|on|x|signed|posted|done|enabled)$/i.test(String(v || '').trim());
const no = v => /^(n|no|false|0|off|none|na|n\/a)$/i.test(String(v || '').trim());
const num = v => { const n = parseFloat(String(v || '').replace(/[$,\s]/g, '')); return isNaN(n) ? null : n; };
const isLive = v => /^(live|active|launched|production|complete|completed|went live)$/i.test(String(v || '').trim());
const money = n => '$' + Math.round(n).toLocaleString('en-US');

function analyze(text, opts) {
  const t = String(text || '').replace(/^﻿/, '');
  if (!t.trim()) return { error: 'The file is empty.' };
  if (t.slice(0, 4) === 'PK\u0003\u0004') return { error: 'This is an Excel file. Open it and save as CSV, then upload the CSV.' };
  if (t.startsWith('%PDF')) return { error: 'This is a PDF. Upload the store list as CSV, TSV or pipe-delimited text.' };
  if (/\u0000/.test(t.slice(0, 2000))) return { error: 'This looks like a binary file, not text. Upload a CSV, TSV or pipe-delimited store list.' };
  const rawLines = t.split(/\r?\n/);
  const delim = detectDelim(rawLines.filter(l => l.trim()));
  const recs = records(t, delim);
  if (recs.length < 2) return { error: 'The file needs a header row and at least one store.' };
  const header = recs[0].f; const col = {};
  header.forEach((h, i) => { const k = MAP[norm(h)]; if (k && !(k in col)) col[k] = i; });
  if (!('store_id' in col)) return { error: 'No store column found. Columns seen: ' + header.map(h => h.trim()).filter(Boolean).join(', ') + '. Rename one to "Store ID" or tell the tool which column holds it.' };
  const has = k => k in col;
  const get = (r, k) => (has(k) && r.f[col[k]] !== undefined ? String(r.f[col[k]]).trim() : '');

  const rows = recs.slice(1);
  // As-of time: the newest timestamp anywhere in the file, so an older export is judged on its own date.
  let latest = 0;
  rows.forEach(r => ['pos_seen', 'cam_seen', 'audio_seen'].forEach(k => { const w = when(get(r, k)); if (w && w > latest) latest = w; }));
  const asOf = (opts && opts.asOf) ? when(opts.asOf) : (latest || Date.now());
  const stale = w => w === null || asOf - w > HOURS_STALE * 3600e3;
  const ago = w => w === null ? 'never' : (asOf - w >= 48 * 3600e3 ? Math.floor((asOf - w) / 864e5) + ' days ago' : (h => h + (h === 1 ? ' hour ago' : ' hours ago'))(Math.max(1, Math.round((asOf - w) / 3600e3))));

  const seenIds = new Map(); const stores = [];
  for (const r of rows) {
    const brand = get(r, 'brand') || 'All stores';
    const id = get(r, 'store_id'); if (!id) continue;
    const st = get(r, 'state').toUpperCase().slice(0, 2);
    const live = isLive(get(r, 'status'));
    const installMs = when(get(r, 'install_date'));
    const targetMs = when(get(r, 'golive_target'));
    const fee = has('fee') ? num(get(r, 'fee')) : (has('arr') && num(get(r, 'arr')) !== null ? num(get(r, 'arr')) / 12 : null);
    const audioOn = yes(get(r, 'audio_on'));
    const issues = []; const add = (code, sev, title, fix) => issues.push({ code, sev, title, fix });

    const key = brand + '|' + id;
    if (seenIds.has(key)) { const first = seenIds.get(key); first.issues.push({ code: 'DUP_STORE', sev: 'warning', title: 'Store ID appears twice (again on line ' + r.line + ')', fix: 'Confirm which record is correct and remove the duplicate. The second row was ignored.' }); continue; }

    const installed = installMs !== null && installMs <= asOf;
    const waiting = !live && !installed;
    const checks = [];
    if (!waiting) {
      // POS
      const pos = get(r, 'pos'), posSeen = when(get(r, 'pos_seen'));
      if (!pos) { add('NO_POS', 'blocker', 'No POS system recorded', 'Confirm which POS this store runs and request the integration.'); checks.push(['POS', 'bad', 'No POS recorded']); }
      else if (!has('pos_seen')) checks.push(['POS', 'ok', pos]);
      else if (stale(posSeen)) { add(live ? 'POS_STOPPED' : 'POS_NO_DATA', 'blocker', live ? 'POS data stopped (' + ago(posSeen) + ')' : 'POS connected but no data yet (' + ago(posSeen) + ')', live ? 'Check the POS integration credentials and whether the store changed terminals.' : 'Check the POS integration credentials and run a test transaction.'); checks.push(['POS', 'bad', pos + ', last data ' + ago(posSeen)]); }
      else checks.push(['POS', 'ok', pos + ', data ' + ago(posSeen)]);
      // Cameras
      const cams = num(get(r, 'cameras')), camSeen = when(get(r, 'cam_seen'));
      if (!cams) { add('NO_CAMERA', 'blocker', 'No cameras registered', 'Register the cameras or confirm the install is complete.'); checks.push(['Cameras', 'bad', 'None registered']); }
      else if (has('cam_seen') && stale(camSeen)) { add(live ? 'CAM_STOPPED' : 'CAM_NO_DATA', 'blocker', live ? 'Camera feed stopped (' + ago(camSeen) + ')' : 'Cameras registered but no video yet (' + ago(camSeen) + ')', 'Check power and network at the store, then confirm the stream is reaching Meadow.'); checks.push(['Cameras', 'bad', cams + ' registered, last video ' + ago(camSeen)]); }
      else checks.push(['Cameras', 'ok', cams + ' registered' + (has('cam_seen') ? ', video ' + ago(camSeen) : '')]);
      // Audio and consent
      if (audioOn) {
        const mics = num(get(r, 'mics')), audSeen = when(get(r, 'audio_seen'));
        if (has('mics') && !mics) { add('NO_MIC', 'blocker', 'Audio is on but no microphones registered', 'Register the microphones or turn audio off for this store.'); checks.push(['Audio', 'bad', 'On, no microphones registered']); }
        else if (has('audio_seen') && stale(audSeen)) { add(live ? 'AUDIO_STOPPED' : 'AUDIO_NO_DATA', 'blocker', live ? 'Audio feed stopped (' + ago(audSeen) + ')' : 'Audio on but no audio yet (' + ago(audSeen) + ')', 'Check the microphones and that audio is reaching Meadow.'); checks.push(['Audio', 'bad', 'Last audio ' + ago(audSeen)]); }
        else checks.push(['Audio', 'ok', 'On' + (has('audio_seen') ? ', audio ' + ago(audSeen) : '')]);
        const flagged = ALL_PARTY.includes(st) ? 'all' : PARTIAL.includes(st) ? 'partial' : '';
        const done = yes(get(r, 'disclosure')) && yes(get(r, 'signage'));
        if (flagged && !done) { add('CONSENT', 'blocker', 'Recording consent steps not confirmed in ' + st, (flagged === 'all' ? st + ' generally needs consent from everyone recorded. ' : st + ' has partial or disputed recording rules. ') + 'Confirm staff disclosure and customer signage are done before audio goes live, and check with counsel.'); checks.push(['Consent', 'bad', 'Disclosure or signage not confirmed (' + st + ')']); }
        else checks.push(['Consent', 'ok', done ? 'Disclosure and signage confirmed' : 'No extra steps flagged for ' + (st || 'this state')]);
      } else checks.push(['Audio', 'off', 'Off']);
      if (has('disclosure') && !yes(get(r, 'disclosure')) && !(audioOn && issues.some(i => i.code === 'CONSENT'))) add('NO_DISCLOSURE', 'warning', 'Staff disclosure not signed', 'Have the manager sign the staff disclosure before go-live.');
    } else checks.push(['Install', 'wait', installMs ? 'Scheduled ' + dayStr(installMs) : 'No install date']);
    if (!st) add('NO_STATE', 'warning', 'State missing', 'Add the state so consent rules can be checked.');
    let overdue = 0;
    if (!live && targetMs !== null && targetMs < asOf) { overdue = Math.floor((asOf - targetMs) / 864e5); if (overdue > 0) add('OVERDUE', 'warning', overdue + ' days past the go-live target (' + dayStr(targetMs) + ')', 'Agree a new date with the customer, or remove the blocker above.'); }

    const blockers = issues.filter(i => i.sev === 'blocker').length;
    let status;
    if (live) status = blockers ? 'live_down' : 'live';
    else if (waiting) status = 'waiting';
    else status = blockers ? 'blocked' : 'ready';
    const rec = { brand, id, name: get(r, 'store_name'), state: st, status, line: r.line, issues, blockers, checks, fee, overdue, audioOn, target: targetMs ? dayStr(targetMs) : '' };
    seenIds.set(key, rec); stores.push(rec);
  }
  if (!stores.length) return { error: 'No stores found under the "' + header[col.store_id] + '" column.' };

  const LABEL = { live: 'Live', live_down: 'Live, not reporting', ready: 'Ready to go live', blocked: 'Blocked', waiting: 'Waiting on install' };
  const brands = {};
  stores.forEach(s => { const b = brands[s.brand] = brands[s.brand] || { name: s.brand, total: 0, live: 0, live_down: 0, ready: 0, blocked: 0, waiting: 0, feeLive: 0, feeWaiting: 0, feeKnown: false }; b.total++; b[s.status]++; if (s.fee !== null) { b.feeKnown = true; if (s.status === 'live' || s.status === 'live_down') b.feeLive += s.fee; else b.feeWaiting += s.fee; } });
  const groups = {};
  stores.forEach(s => s.issues.forEach(i => { const g = groups[i.code] = groups[i.code] || { code: i.code, sev: i.sev, title: i.title.replace(/ in [A-Z]{2}$/, '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\d+ days past.*/, 'Past the go-live target').trim(), fix: i.fix, stores: [] }; g.stores.push(s.brand + ' ' + s.id); }));
  const rank = { blocker: 0, warning: 1 };
  const list = Object.values(groups).sort((a, b) => rank[a.sev] - rank[b.sev] || b.stores.length - a.stores.length);
  const sum = (arr, f) => arr.reduce((a, x) => a + (f(x) || 0), 0);
  const totals = { stores: stores.length, live: stores.filter(s => s.status === 'live').length, live_down: stores.filter(s => s.status === 'live_down').length, ready: stores.filter(s => s.status === 'ready').length, blocked: stores.filter(s => s.status === 'blocked').length, waiting: stores.filter(s => s.status === 'waiting').length };
  const feeKnown = stores.some(s => s.fee !== null);
  const waitingFee = sum(stores.filter(s => !(s.status === 'live' || s.status === 'live_down')), s => s.fee);
  const liveFee = sum(stores.filter(s => s.status === 'live' || s.status === 'live_down'), s => s.fee);
  // Closest to live: stores that need the fewest fixes, highest revenue first.
  const closest = stores.filter(s => s.status === 'ready' || (s.status === 'blocked' && s.blockers <= 1)).sort((a, b) => a.blockers - b.blockers || (b.fee || 0) - (a.fee || 0)).slice(0, 8);
  return { delim, asOf: dayStr(asOf), asOfMs: asOf, stores, brands: Object.values(brands), groups: list, totals, feeKnown, waitingFee, liveFee, closest, label: LABEL, columns: Object.keys(col), lines: rawLines.length };
}

function draftNote(result, brandName) {
  if (result.error) return result.error;
  const b = result.brands.find(x => x.name === brandName); if (!b) return '';
  const ss = result.stores.filter(s => s.brand === brandName);
  const liveN = b.live + b.live_down;
  const need = ss.filter(s => s.status === 'blocked' || s.status === 'live_down');
  const by = {};
  need.forEach(s => s.issues.filter(i => i.sev === 'blocker').forEach(i => { const k = i.code; (by[k] = by[k] || { fix: i.fix, title: i.title.replace(/ in [A-Z]{2}$/, '').replace(/\s*\(.*?\)\s*/g, ' ').trim(), stores: [] }).stores.push(s.id + (s.state ? ' (' + s.state + ')' : '')); }));
  const ready = ss.filter(s => s.status === 'ready').map(s => s.id);
  const waiting = ss.filter(s => s.status === 'waiting');
  let m = 'Hi ' + (brandName === 'All stores' ? 'team' : brandName + ' team') + ',\n\nRollout update as of ' + result.asOf + ': ' + liveN + ' of ' + b.total + ' stores are live.\n';
  if (ready.length) m += '\nReady to switch on once you give the word (' + ready.length + '): ' + ready.join(', ') + '.\n';
  const codes = Object.keys(by);
  if (codes.length) {
    m += '\nTo take the rest live, here is what we need:\n';
    codes.forEach((k, i) => { m += '\n' + (i + 1) + '. ' + by[k].title + ' (' + by[k].stores.length + (by[k].stores.length === 1 ? ' store' : ' stores') + '): ' + by[k].stores.join(', ') + '.\n   ' + by[k].fix + '\n'; });
  }
  if (waiting.length) m += '\nStill waiting on install (' + waiting.length + '): ' + waiting.map(s => s.id).join(', ') + '.\n';
  return m + '\nIf any of this is already handled on your side, reply with the store numbers and I will update the board.\n\nThank you';
}

module.exports = { analyze, draftNote, ALL_PARTY, PARTIAL, money };
