// The hosted Worker. Cloudflare serves the app's files itself; this code runs
// only for the paths in wrangler.jsonc's `run_worker_first`, and when Terra
// Cognita's Worker, which hosts the Terra Suite MCP server, calls HistoryMaps.
import { WorkerEntrypoint } from 'cloudflare:workers';
import { MapError, buildHistory, changeHistory, events, expandAtlas, lookUp, openProject, readHistory } from './history.js';
import { decodeState } from '../src/share.js';
import { mapsApi, openMap, saveMap } from './maps.js';
import { admin, features, reportsApi } from './reports.js';

export { SaveBudget } from './budget.js';
export { ReportStore } from './reportStore.js';

const SUITE = 'https://terracognita.magnaopera.cc/mcp';

// The build's data never changes while a Worker instance lives, so it is read once per instance.
let atlas = null;
function loadAtlas(env) {
  atlas ||= env.ASSETS.fetch(new Request('https://assets.local/mcp-data/atlas.json')).then(async (response) => {
    if (!response.ok || !/json/.test(response.headers.get('content-type') || '')) throw new Error('Missing data file atlas.json');
    return expandAtlas(await response.json());
  }).catch((error) => { atlas = null; throw error; });
  return atlas;
}

/**
 * What the Terra Suite MCP server does with Terra Historica. Only Workers of the
 * same account can call it, through the HISTORICA binding in Terra Cognita's
 * wrangler.jsonc. The suite counts each caller's requests per minute; the daily
 * budget is counted here. A mistake comes back as `{ error }`, because an error's
 * class does not survive the trip.
 */
export class HistoryMaps extends WorkerEntrypoint {
  async #answer(run) {
    try { return await run(await loadAtlas(this.env)); }
    catch (error) { if (error instanceof MapError) return { error: error.message }; throw error; }
  }

  async #save({ state, summary }, caller) {
    // Without its budget, saving would have no ceiling, so it is off.
    if (!this.env.MAPS || !this.env.BUDGET) throw new MapError('This copy of Terra Historica cannot save maps.');
    const id = await saveMap(this.env, { state }, caller);
    if (!id) throw new MapError('No more maps can be saved today. Tell the user to try again tomorrow.');
    return { id, summary };
  }

  /** `caller` is `{ pool, address }`, as for worker/budget.js. Answers `{ id, summary }`. */
  create({ project, ...spec }, caller) { return this.#answer(async (known) => this.#save(await (project ? openProject(project, spec, known) : buildHistory(spec, known)), caller)); }

  change(id, changes, remove, caller) {
    return this.#answer(async (known) => {
      const saved = await this.#open(id);
      return this.#save(await changeHistory(saved.state, changes, remove, known), caller);
    });
  }

  lookUp(query) { return this.#answer((known) => ({ text: lookUp(query, known) })); }

  events(query) { return this.#answer((known) => ({ text: events(query, known) })); }

  /** A saved history map in words. */
  read(id, options) { return this.#answer(async (known) => ({ text: await readHistory((await this.#open(id)).state, options, known) })); }

  /**
   * A saved map as `{ state, spec, history }`, the last saying whether it shows the
   * atlas. `spec` is only on present-day maps made before the Terra Suite MCP.
   */
  open(id) {
    return this.#answer(async () => {
      const saved = await this.#open(id);
      return { ...saved, history: (await decodeState(saved.state)).destination === 'history' };
    });
  }

  async #open(id) {
    const saved = this.env.MAPS && await openMap(this.env.MAPS, id, (promise) => this.ctx.waitUntil(promise));
    if (!saved) throw new MapError('That map was not found. It may have expired, or the link is incomplete. Make a new one with create_history_map.');
    return saved;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (/^\/api\/maps(\/|$)/.test(url.pathname)) return mapsApi(request, env, (promise) => ctx.waitUntil(promise), () => loadAtlas(env));

    if (url.pathname === '/api/features') return features(env);
    if (url.pathname === '/api/reports') return reportsApi(request, env);
    if (/^\/admin(\/|$)/.test(url.pathname)) return admin(request, env);

    if (url.pathname === '/mcp') {
      // A person who opens the connector address in a browser gets the instructions.
      if (request.method === 'GET' && request.headers.get('accept')?.includes('text/html')) return Response.redirect(`${url.origin}/support#ai`, 302);
      // Terra Historica once had an MCP server of its own here. Its address now
      // reaches the Terra Suite MCP server, so connections made to it keep working.
      if (!env.SUITE) return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: `The Terra Suite MCP server is at ${SUITE}` } }, { status: 503 });
      return env.SUITE.fetch(new Request(SUITE, request));
    }

    return env.ASSETS.fetch(request);
  }
};
