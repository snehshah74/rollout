// Cloudflare Worker entry. Serves the page from the assets binding and runs the agent API.
// Secrets: wrangler secret put GROQ_API_KEY, then ACCESS_CODE (and DATA_URL / DATA_AUTH for a live scan feed).
import handlerLib from './lib/handler.js'; import corsLib from './lib/cors.js';
const { handle } = handlerLib, { corsHeaders } = corsLib;
const json = (o, env) => new Response(o.body === null ? null : JSON.stringify(o.body), { status: o.status, headers: Object.assign({ 'content-type': 'application/json', 'cache-control': 'no-store' }, corsHeaders(env)) });
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/agent' || url.pathname === '/api/feed' || url.pathname === '/api/track') {
      let body = {}; if (request.method === 'POST') { try { body = await request.json(); } catch (e) { body = {}; } }
      const headers = {}; request.headers.forEach((v, k) => (headers[k] = v));
      return json(await handle({ method: request.method, body, headers, route: url.pathname === '/api/feed' ? 'feed' : url.pathname === '/api/track' ? 'track' : 'agent', meta: { country: (request.cf && request.cf.country) || '', region: (request.cf && request.cf.region) || '' } }, env), env);
    }
    return env.ASSETS.fetch(request);
  },
};
