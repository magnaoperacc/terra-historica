import { atlasCSV } from '../src/atlas/csv.js';
import { mergesTerritories } from '../src/atlas/model.js';
import { dataToCSV } from '../src/parsers.js';
import { decodeState, fromBase64Url } from '../src/share.js';
import { observationCSV } from '../src/worldBank.js';
import { callerKey, within } from './caller.js';

// Saved maps. Each is written once and never changed, so a link keeps showing
// what it showed when it was sent; editing a map saves a new one.

const DAY = 24 * 60 * 60;
// A map is kept for at least a year after it was last opened. Its clock is
// restarted at most once a month, so opening a popular map is not a write.
const KEEP = 400 * DAY;
const RENEW_AFTER = 30 * DAY;

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
export const MAP_ID = /^[a-km-np-z2-9]{20}$/;

/** 100 random bits, in letters and digits that survive being read aloud or auto-linked. */
function newId() {
  return [...crypto.getRandomValues(new Uint8Array(20))].map((byte) => ALPHABET[byte & 31]).join('');
}

const now = () => Math.floor(Date.now() / 1000);
const put = (store, id, text) => store.put(id, text, { expirationTtl: KEEP, metadata: { renewed: now() } });

/** Counts a save against worker/budget.js. Its size in UTF-8 is what gets stored. */
const reserve = (env, text, caller) => env.BUDGET.getByName('maps').reserve({ ...caller, bytes: new TextEncoder().encode(text).length });

/**
 * `state` is the encoded document.
 * `caller` is `{ pool, address }` for the budget. Answers the new id, or null when the budget is used up.
 */
export async function saveMap(env, { state }, caller) {
  const id = newId(), text = JSON.stringify({ state });
  if (!await reserve(env, text, caller)) return null;
  await put(env.MAPS, id, text);
  return id;
}

export async function openMap(store, id, waitUntil = (promise) => promise) {
  if (!MAP_ID.test(id)) return null;
  const { value, metadata } = await store.getWithMetadata(id, 'text');
  if (value == null) return null;
  // Failing to extend a map's life is no reason to refuse to show it.
  if (now() - (metadata?.renewed || 0) > RENEW_AFTER) waitUntil(put(store, id, value).catch(() => {}));
  return JSON.parse(value);
}

const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

const MAX_STATE = 8 * 1024 * 1024;
const MAX_UNPACKED = 32 * 1024 * 1024; // What decodeState will open.

/** The body as text, or null once it passes the limit, whatever its headers claimed. */
async function readLimited(request) {
  if (Number(request.headers.get('content-length')) > MAX_STATE) return null;
  const decoder = new TextDecoder();
  let size = 0, body = '';
  for await (const chunk of request.body || []) {
    size += chunk.length;
    if (size > MAX_STATE) return null;
    body += decoder.decode(chunk, { stream: true });
  }
  return body + decoder.decode();
}

/** Only maps are stored: whole, small enough to open again, and in the app's own format. */
async function isMap(state) {
  try {
    const stream = new Blob([fromBase64Url(state)]).stream().pipeThrough(new DecompressionStream('gzip'));
    let size = 0, start = '';
    for await (const chunk of stream) {
      if (start.length < 6) start += new TextDecoder().decode(chunk.subarray(0, 6));
      size += chunk.length;
      if (size > MAX_UNPACKED) return false;
    }
    return start.startsWith('{"v":1');
  } catch { return false; }
}

/** The states of a history map's year, or the data of any other map, as a CSV, or any map as a project the app can import. */
async function dataFile(saved, extension, loadAtlas) {
  const { viewOnly, staticTimeline, ...map } = await decodeState(saved.state);
  const name = (map.meta?.title || 'terra-historica').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'terra-historica';
  const text = extension === 'json' ? JSON.stringify(map, null, 2)
    : map.destination === 'history' ? atlasCSV((await loadAtlas()).frame(map.atlasYear, mergesTerritories(map.atlasView)))
      // Places go by their codes, which the importer reads as well as names.
      : map.timeline?.years?.length ? observationCSV(map) : dataToCSV(map.data || {}, []);
  return new Response(text, { headers: {
    'Content-Type': extension === 'json' ? 'application/json' : 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${name}.${extension}`)}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
  } });
}

/** `POST /api/maps` saves an encoded map and answers `{ id }`; `GET /api/maps/<id>` answers `{ state }`, and `.csv` or `.json` after the id a file. */
export async function mapsApi(request, env, waitUntil, loadAtlas) {
  const url = new URL(request.url), [, id, extension] = url.pathname.match(/^\/api\/maps\/([^/.]+)(?:\.(csv|json))?$/) || [];
  if (id) {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    if (!await within(env.READ_LIMIT, callerKey(request))) return json({ error: 'Too many requests' }, 429);
    const saved = env.MAPS && await openMap(env.MAPS, id, waitUntil);
    if (!saved) return json({ error: 'Map not found' }, 404);
    if (extension) return dataFile(saved, extension, loadAtlas);
    // An assistant shows maps from an address of its own (worker/mapView.js in Terra
    // Cognita). The link is all anyone needs to read a map, so any page may.
    const response = json({ state: saved.state });
    response.headers.set('Access-Control-Allow-Origin', '*');
    return response;
  }
  if (url.pathname !== '/api/maps') return json({ error: 'Not found' }, 404);
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  // Other websites must not save maps through their visitors.
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Not allowed from here' }, 403);
  // Without its budget, saving would have no ceiling, so it is off.
  if (!env.MAPS || !env.BUDGET) return json({ error: 'This copy of the site cannot save maps' }, 503);
  const address = callerKey(request);
  if (!await within(env.SHARE_LIMIT, address)) return json({ error: 'Too many maps' }, 429);
  const state = await readLimited(request);
  if (state === null) return json({ error: 'The map is too large' }, 413);
  if (!await isMap(state)) return json({ error: 'Not a map' }, 400);
  const saved = await saveMap(env, { state }, { pool: 'web', address });
  return saved ? json({ id: saved }, 201) : json({ error: 'No more maps can be saved today' }, 507);
}
