'use strict';
// Builds docs/ for GitHub Pages. Everything runs in the browser; no server is needed.
const fs = require('fs'), path = require('path');
const lib = fs.readFileSync(path.join(__dirname, 'lib/roster.js'), 'utf8');
const agentLib = fs.readFileSync(path.join(__dirname, 'lib/agent.js'), 'utf8');
const bundle = 'const RosterKit=(function(){const module={exports:{}};' + lib + '\nreturn module.exports;})();\nconst AgentKit=(function(){const module={exports:{}};const require=function(){return RosterKit};' + agentLib + '\nreturn module.exports;})();';
let html = fs.readFileSync(path.join(__dirname, 'public/index.template.html'), 'utf8');
if (!html.includes('/*ROSTER*/')) throw new Error('marker missing');
html = html.replace('/*ROSTER*/', () => bundle);
fs.mkdirSync(path.join(__dirname, 'docs/samples'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'docs/index.html'), html);
fs.writeFileSync(path.join(__dirname, 'docs/.nojekyll'), '');
const cfg = path.join(__dirname, 'docs/config.js'); if (!fs.existsSync(cfg)) fs.writeFileSync(cfg, '// Set apiBase to your deployed backend (Cloudflare Worker, Render, etc.) so this page can run the agent and load live data.\nwindow.APP_CONFIG = { apiBase: "" };\n');
fs.copyFileSync(path.join(__dirname, 'samples/sample-rollout.csv'), path.join(__dirname, 'docs/samples/sample-rollout.csv'));
console.log('built docs/ (' + Math.round(html.length / 1024) + ' KB)');
