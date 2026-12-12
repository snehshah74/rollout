'use strict';
// Builds a synthetic rollout roster. Brands, stores and numbers are invented.
const fs = require('fs'), path = require('path');
let seed = 20261208; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const pick = a => a[Math.floor(rnd() * a.length)];
const AS_OF = Date.UTC(2026, 11, 8, 14, 0);
const fmtT = ms => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
const fmtD = ms => new Date(ms).toISOString().slice(0, 10);
const hoursAgo = h => AS_OF - h * 3600e3, daysAgo = d => AS_OF - d * 864e5;
const BRANDS = [
  { name: 'Juniper Grill', n: 28, states: ['WA', 'WA', 'OR', 'CA', 'CA', 'TX'], pos: ['Toast', 'Toast', 'Square'], fee: 900, audio: 0.9 },
  { name: 'Lantern Noodle Bar', n: 22, states: ['WA', 'IL', 'CO', 'FL', 'WA'], pos: ['Toast', 'Aloha', 'Clover'], fee: 750, audio: 0.8 },
  { name: 'Paper Moon Beauty', n: 18, states: ['NV', 'UT', 'AZ', 'WA', 'TX'], pos: ['Shopify POS', 'Lightspeed'], fee: 600, audio: 0.4 },
];
const head = ['Brand', 'Store #', 'Store Name', 'State', 'POS', 'POS Last Sync', 'Cameras', 'Camera Last Seen', 'Audio', 'Mics', 'Audio Last Seen', 'Install Date', 'Go-live Target', 'Status', 'Staff Disclosure', 'Signage Posted', 'Monthly Fee'];
const rows = [head];
for (const b of BRANDS) {
  for (let i = 1; i <= b.n; i++) {
    const id = (b.name[0] + String(100 + i)); const st = pick(b.states); const pos = pick(b.pos);
    const audio = rnd() < b.audio; const r = rnd();
    const fee = b.fee + Math.round(rnd() * 4) * 50;
    const cams = 2 + Math.floor(rnd() * 5); const mics = audio ? 1 + Math.floor(rnd() * 2) : 0;
    const f = { pos, posSeen: '', cams, camSeen: '', audio: audio ? 'Yes' : 'No', mics: audio ? mics : '', audSeen: '', install: '', target: '', status: 'Pending', disc: 'Yes', sign: audio ? 'Yes' : 'n/a', fee };
    const fresh = () => fmtT(hoursAgo(1 + Math.floor(rnd() * 9)));
    if (r < 0.38) { // live and healthy
      Object.assign(f, { status: 'Live', posSeen: fresh(), camSeen: fresh(), audSeen: audio ? fresh() : '', install: fmtD(daysAgo(30 + Math.floor(rnd() * 80))), target: fmtD(daysAgo(20 + Math.floor(rnd() * 60))) });
    } else if (r < 0.50) { // live but one feed went quiet
      Object.assign(f, { status: 'Live', posSeen: fresh(), camSeen: fresh(), audSeen: audio ? fresh() : '', install: fmtD(daysAgo(40 + Math.floor(rnd() * 60))), target: fmtD(daysAgo(30 + Math.floor(rnd() * 50))) });
      const which = pick(audio ? ['pos', 'cam', 'aud'] : ['pos', 'cam']); const d = 2 + Math.floor(rnd() * 9);
      if (which === 'pos') f.posSeen = fmtT(daysAgo(d)); else if (which === 'cam') f.camSeen = fmtT(daysAgo(d)); else f.audSeen = fmtT(daysAgo(d));
    } else if (r < 0.60) { // ready to flip
      Object.assign(f, { status: 'Installed', posSeen: fresh(), camSeen: fresh(), audSeen: audio ? fresh() : '', install: fmtD(daysAgo(3 + Math.floor(rnd() * 12))), target: fmtD(daysAgo(-3 + Math.floor(rnd() * 8) - 4)) });
      f.disc = 'Yes'; f.sign = audio ? 'Yes' : 'n/a';
    } else if (r < 0.85) { // installed but blocked
      Object.assign(f, { status: 'Installed', install: fmtD(daysAgo(4 + Math.floor(rnd() * 25))), target: fmtD(daysAgo(Math.floor(rnd() * 20) - 5)), posSeen: fresh(), camSeen: fresh(), audSeen: audio ? fresh() : '' });
      const why = pick(['pos', 'pos', 'cam', 'consent', 'consent', 'mic', 'nopos', 'nodisc']);
      if (why === 'pos') f.posSeen = fmtT(daysAgo(6 + Math.floor(rnd() * 10)));
      if (why === 'cam') { f.cams = 0; f.camSeen = ''; }
      if (why === 'mic' && audio) { f.mics = 0; f.audSeen = ''; }
      if (why === 'consent' && audio) { f.disc = pick(['No', 'Yes']); f.sign = 'No'; if (f.disc === 'Yes') f.sign = 'No'; }
      if (why === 'nopos') { f.pos = ''; f.posSeen = ''; }
      if (why === 'nodisc') f.disc = 'No';
    } else { // waiting on install
      Object.assign(f, { status: 'Contract signed', cams: '', mics: '', install: rnd() < 0.5 ? fmtD(daysAgo(-(5 + Math.floor(rnd() * 25)))) : '', target: fmtD(daysAgo(-(20 + Math.floor(rnd() * 50)))), disc: 'No', sign: 'No', posSeen: '', camSeen: '', audSeen: '' });
      if (rnd() < 0.25) f.target = fmtD(daysAgo(8 + Math.floor(rnd() * 20)));
    }
    rows.push([b.name, id, b.name + ' #' + (100 + i), st, f.pos, f.posSeen, f.cams, f.camSeen, f.audio, f.mics, f.audSeen, f.install, f.target, f.status, f.disc, f.sign, f.fee]);
  }
}
// two deliberate data problems the tool should catch
rows.push([...rows[3]]);
const csv = rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n') + '\n';
fs.writeFileSync(path.join(__dirname, 'sample-rollout.csv'), csv);
console.log('wrote sample-rollout.csv with', rows.length - 1, 'stores');
