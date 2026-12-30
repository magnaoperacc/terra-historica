import assert from 'node:assert/strict';

// Share links end to end: the app's own client against the Worker's own handler.
globalThis.location = { origin: 'https://maps.test', protocol: 'https:', pathname: '/app', search: '', hash: '' };
const { budgetBinding } = await import('./cloudflare.mjs');
const { mapsApi } = await import('../worker/maps.js');
const { createShareLink, loadSavedMap } = await import('../src/savedMap.js');
const { encodeState, gzip, toBase64Url } = await import('../src/share.js');

const kv = new Map(), writes = [];
const MAPS = {
  async put(id, value, options) { kv.set(id, { value, metadata: options.metadata }); writes.push({ id, options }); },
  async getWithMetadata(id) { return kv.get(id) || { value: null, metadata: null }; }
};
const env = { MAPS, BUDGET: await budgetBinding() };
const api = (path, init = {}, on = env) => mapsApi(new Request(`https://maps.test${path}`, init), on, (promise) => promise);
const post = (body, headers = {}, on) => api('/api/maps', { method: 'POST', body, headers: { origin: 'https://maps.test', ...headers } }, on);
const pack = async (text) => toBase64Url(await gzip(new TextEncoder().encode(text)));
globalThis.fetch = (path, init = {}) => api(path, { ...init, headers: { ...init.headers, origin: 'https://maps.test' } });

const state = { data: { FRA: { fields: [{ k: 'Café', v: '5' }] } }, view: 'map', destination: 'create', timeline: { label: 'GDP', years: ['2020'], values: { FRA: { 2020: '1' } } } };
const url = await createShareLink(state, { viewOnly: true, meta: { title: 'Cafés' } });
assert.match(url, /^https:\/\/maps\.test\/app#m=[a-z2-9]{20}$/, 'a link carries an id and nothing else');
const id = url.split('#m=')[1], opened = await loadSavedMap(id);
assert.deepEqual(opened.data, state.data); assert.equal(opened.viewOnly, true); assert.equal(opened.meta.title, 'Cafés');
assert.equal(await createShareLink(state, { viewOnly: true, meta: { title: 'Cafés' } }), url, 'copying the same map again saves nothing');
assert.equal(writes.length, 1);
assert.notEqual(await createShareLink(state, { viewOnly: false }), url);
assert(writes[0].options.expirationTtl >= 395 * 86400, 'kept for a year after it was last opened');
await loadSavedMap(id); assert.equal(writes.length, 2, 'opening a fresh map writes nothing');
kv.get(id).metadata.renewed -= 31 * 86400;
await loadSavedMap(id); assert.equal(writes.length, 3, 'opening an older one restarts its year');
await assert.rejects(loadSavedMap('a'.repeat(20)), /expired/); await assert.rejects(loadSavedMap('../../x'), /expired/);
console.log('PASS share links round-trip, reuse and renewal');

const good = await encodeState(state);
assert.equal((await post(good)).status, 201);
assert.equal((await post(good, { origin: 'https://elsewhere.test' })).status, 403, 'other websites cannot save');
assert.equal((await api('/api/maps', { method: 'POST', body: good })).status, 403);
for (const bad of ['', 'hello', '<script>', good.slice(0, -20), await pack('{"v":2}'), await pack('<html>')]) assert.equal((await post(bad)).status, 400);
assert.equal((await post(await pack(`{"v":1,"x":"${' '.repeat(33 * 1024 * 1024)}"}`))).status, 400, 'unpacks to more than the app will open');
assert.equal((await post('A'.repeat(8 * 1024 * 1024 + 1))).status, 413);
assert.equal((await post(good, {}, {})).status, 503);
assert.equal((await post(good, {}, { ...env, SHARE_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
assert.equal((await api('/api/maps')).status, 405); assert.equal((await api(`/api/maps/${id}`, { method: 'DELETE' })).status, 405);
assert.equal((await api('/api/maps/a/b')).status, 404);

const failing = async (status) => { globalThis.fetch = async () => new Response('{}', { status }); };
await failing(413); await assert.rejects(createShareLink({ ...state, view: 'globe' }, {}), /too large/);
await failing(429); await assert.rejects(createShareLink({ ...state, view: 'globe' }, {}), /Wait a minute/);
await failing(507); await assert.rejects(createShareLink({ ...state, view: 'globe' }, {}), /tomorrow/);
await failing(200); await assert.rejects(createShareLink({ ...state, view: 'globe' }, {}), /could not be saved/, 'a host without the API');
console.log('PASS what may be saved, and what the app says when it cannot be');
