// The hosted Worker. Cloudflare serves the app's files itself; this code runs
// only for the paths in wrangler.jsonc's `run_worker_first`.
import { createMcpHandler } from '@modelcontextprotocol/server';
import { MapError } from './buildMap.js';
import { createServer } from './server.js';
import { callerKey, isClaude, within } from './caller.js';
import { mapsApi, saveMap } from './maps.js';

export { SaveBudget } from './budget.js';

// The build's data never changes while a Worker instance lives, so each file is
// read once per instance and the parsed regions keep their match index.
const cache = new Map();
function dataFile(env, name) {
  if (!cache.has(name)) {
    cache.set(name, env.ASSETS.fetch(new Request(`https://assets.local/mcp-data/${name}`)).then((response) => {
      if (!response.ok || !/json/.test(response.headers.get('content-type') || '')) throw new Error(`Missing data file ${name}`);
      return response.json();
    }).catch((error) => { cache.delete(name); throw error; }));
  }
  return cache.get(name);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const waitUntil = (promise) => ctx.waitUntil(promise);

    if (/^\/api\/maps(\/|$)/.test(url.pathname)) return mapsApi(request, env, waitUntil);

    if (url.pathname === '/mcp') {
      // A person who opens the connector address in a browser gets the instructions.
      if (request.method === 'GET' && request.headers.get('accept')?.includes('text/html')) return Response.redirect(`${url.origin}/support#ai`, 302);
      // Everyone using Claude arrives from the same few addresses, so those get
      // more room. Any other address is one caller, held to what a person can use.
      const claude = isClaude(request), address = callerKey(request);
      if (!await within(env.MCP_LIMIT, address, claude ? 1 : 5)) {
        return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Too many requests. Wait a minute, then try again.' } }, { status: 429, headers: { 'Retry-After': '60' } });
      }
      const { fetch } = createMcpHandler(() => createServer({
        // Without its budget, saving would have no ceiling, so it is off.
        store: env.BUDGET && env.MAPS, origin: url.origin, waitUntil,
        loadRegions: (detail) => dataFile(env, `${detail}.json`),
        loadMeasures: () => dataFile(env, 'measures.json'),
        loadMeasure: async (code) => {
          const known = (await dataFile(env, 'measures.json')).map((measure) => measure.code);
          if (!known.includes(code)) { throw new MapError(`There is no measure "${code}". Available: ${known.join(', ')}.`); }
          return dataFile(env, `${code}.json`);
        },
        allowSave: () => within(claude ? env.SAVE_LIMIT : env.SHARE_LIMIT, address),
        saveMap: (map) => saveMap(env, map, claude ? { pool: 'claude' } : { pool: 'web', address })
      }), { onerror: (error) => console.error(error) });
      return fetch(request);
    }

    return env.ASSETS.fetch(request);
  }
};
