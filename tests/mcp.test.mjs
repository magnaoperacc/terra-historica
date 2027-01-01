// What this Worker does for the Terra Suite MCP server, whose own tests are in
// Terra Cognita: HistoryMaps, called as a service binding calls it, and /mcp.
import assert from 'node:assert/strict';
import { mcpData } from '../scripts/mcp-data.mjs';
import { createAtlas } from '../src/atlas/frames.js';
import { decodeState, encodeState } from '../src/share.js';
import { budgetBinding } from './cloudflare.mjs';
import { readFile } from 'node:fs/promises';
import { MAP_ID, openMap } from '../worker/maps.js';

const { default: worker, HistoryMaps } = await import('../worker/index.js');
console.warn = () => {};

const ORIGIN = 'https://maps.example', files = await mcpData(), stored = new Map(), writes = [], forwarded = [];
const env = {
  ASSETS: { fetch: async (request) => {
    const name = new URL(request.url).pathname.replace('/mcp-data/', '');
    return files[name] ? Response.json(files[name]) : new Response('<html>', { headers: { 'content-type': 'text/html' } });
  } },
  MAPS: {
    async put(id, value, options) { writes.push({ id, ...options }); stored.set(id, { value, metadata: options.metadata }); },
    async getWithMetadata(id) { return stored.get(id) || { value: null, metadata: null }; }
  },
  BUDGET: await budgetBinding(),
  SUITE: { fetch: async (request) => { forwarded.push({ url: request.url, method: request.method, ip: request.headers.get('cf-connecting-ip'), body: await request.text() }); return new Response('suite'); } }
};
const ctx = { waitUntil() {} }, caller = { pool: 'web', address: '203.0.113.9' };
const get = (path, headers) => worker.fetch(new Request(`${ORIGIN}${path}`, { headers }), env, ctx);
const history = new HistoryMaps(ctx, env);
const open = async (id) => decodeState((await (await get(`/api/maps/${id}`)).json()).state);
const done = async (answer) => { const { id, summary, error } = await answer; assert(!error, error); return { id, summary, map: await open(id) }; };
const make = (spec) => done(history.create({ title: 'T', ...spec }, caller));
const change = (id, changes, remove = []) => done(history.change(id, changes, remove, caller));
const refuse = async (answer, pattern) => { const { error } = await answer; assert(error, 'it should be refused'); assert.match(error, pattern); };

{
  // The small file must say the same as the full atlas.
  const read = async (name) => JSON.parse(await readFile(new URL(`../public/data/atlas/${name}.json`, import.meta.url), 'utf8'));
  const full = createAtlas(await read('world_topology'), await read('atlas_metadata')), { expandAtlas } = await import('../worker/history.js');
  const small = expandAtlas(JSON.parse(JSON.stringify(files['atlas.json'])));
  for (const year of [0, 117, 1400, 1914, 2026]) for (const merge of [false, true]) {
    const [a, b] = [full, small].map((atlas) => atlas.frame(year, merge).regions.map(({ key, name, atlas: { area, from, to, owner } }) => ({ key, name, area, from, to, owner })));
    assert.deepEqual(b, a, `${year}${merge ? ', merged' : ''}`);
  }
  assert(JSON.stringify(files['atlas.json']).length < 1_600_000);
  console.log('PASS the Worker knows the same states as the atlas');
}
{
  const { map, summary, id } = await make({ year: 1492 });
  assert.match(id, MAP_ID); assert.equal(map.destination, 'history'); assert.equal(map.atlasYear, 1492); assert.equal(map.viewOnly, true); assert.equal(map.view, 'map'); assert.equal(map.staticTimeline, undefined);
  assert.equal(map.atlasView.lens, 'form'); assert.equal(map.meta.title, 'T'); assert.match(map.meta.source, /Cliopatria/); assert.equal(map.themePreference, 'system');
  assert.match(summary, /Opens on 1492/); assert.match(summary, /Columbus/); assert.match(summary, /0 AD to 2026/);
  assert.match((await make({ year: 0 })).summary, /Opens on 0 AD/);

  const styled = (await make({ year: 1914, color_by: 'empire', territories: 'merged', show_only: 'British Empire', highlight_changes: true, show_names: false, color_seed: 7, seconds_per_year: 1, view: 'globe', projection: 'equalEarth',
    theme: 'dark', map_colors: { water: '#001122' }, layers: { rivers: true, lakes: false, grid: true }, rotation: 0.6, author: 'Ada', date: '2026-12-30', editable: true })).map;
  assert.deepEqual(styled.atlasView, { lens: 'empire', seed: 7, colonies: true, merge: true, shifts: true, labels: false, filter: 'British Empire', speed: 1 });
  assert.equal(styled.viewOnly, undefined); assert.equal(styled.view, 'globe'); assert.equal(styled.projection, 'equalEarth'); assert.equal(styled.themePreference, 'dark'); assert.equal(styled.mapColors.water, '#001122');
  assert.deepEqual(styled.layers, { rivers: true, lakes: false, graticule: true }); assert.equal(styled.rotationsPerMinute, 0.6); assert.equal(styled.meta.author, 'Ada');
  assert.equal((await make({ year: 1914, hide_timeline: true })).map.staticTimeline, true);
  console.log('PASS a map of any year, in every setting the app has');
}
{
  const mongols = await make({ focus: 'Mongol Empire' });
  assert.equal(mongols.map.focus.detail, 'history'); assert(mongols.map.atlasYear > 1220 && mongols.map.atlasYear < 1300, `opens when it was largest: ${mongols.map.atlasYear}`); assert.match(mongols.summary, /Framed on Mongol/);
  assert.match((await make({ focus: 'Roman Empire', year: 117 })).map.focus.key, /roman/);
  await refuse(history.create({ title: 'T', focus: 'Roman Empire', year: 1900 }, caller), /not on the map in 1900\. The nearest year/);
  await refuse(history.create({ title: 'T', focus: 'Narnia', year: 1900 }, caller), /find_historical_states/);
  assert.equal((await make({ year: 1200, focus_area: { west: -6, south: 30, east: 37, north: 46, name: 'Mediterranean' } })).map.focus.name, 'Mediterranean');
  await refuse(history.create({ title: 'T' }, caller), /Give the year/); await refuse(history.create({ title: 'T', year: 2100 }, caller), /0 AD to 2026/); await refuse(history.create({ title: 'T', year: -44 }, caller), /0 AD to 2026/);
  await refuse(history.create({ title: 'T', year: 1900, show_only: 'Atlantis' }, caller), /show_only is one group/); await refuse(history.create({ title: 'T', year: 1900, hide_timeline: true, editable: true }, caller), /view-only/);
  await refuse(history.create({ title: 'T', year: 1900, focus: 'British Raj', territories: 'merged' }, caller), /is part of/);
  await refuse(history.create({ title: 'T', year: 1900, focus: 'India' }, caller), /could be several states[^\n]*French India/);
  console.log('PASS a state or an area in focus');
}
{
  const first = await make({ year: 1900, focus: 'Ottoman Empire', color_by: 'empire', show_only: 'Ottoman Empire', theme: 'dark' });
  const next = await change(first.id, { year: 1910, title: 'New' });
  assert.notEqual(next.id, first.id); assert.equal(next.map.atlasYear, 1910); assert.equal(next.map.meta.title, 'New'); assert.deepEqual(next.map.focus, first.map.focus); assert.equal(next.map.atlasView.filter, 'Ottoman Empire'); assert.equal(next.map.themePreference, 'dark');
  assert.equal((await open(first.id)).atlasYear, 1900, 'the old link keeps its map');
  assert.equal((await change(first.id, { color_by: 'form' })).map.atlasView.filter, null);
  const plain = (await change(first.id, {}, ['focus', 'theme', 'show_only'])).map; assert.equal(plain.focus, undefined); assert.equal(plain.themePreference, 'system'); assert.equal(plain.atlasView.filter, null);
  const moved = (await change(first.id, { focus: 'Mongol Empire' })).map; assert(moved.atlasYear < 1400, 'it opens in a year that has the state');
  // A map shared from the app says nothing of a request, only its state.
  const shared = await encodeState({ ...first.map, meta: undefined, view: 'globe' }), id = 'b'.repeat(20);
  stored.set(id, { value: JSON.stringify({ state: shared }), metadata: { renewed: 9e9 } });
  const changed = (await change(id, { territories: 'separate' })).map; assert.equal(changed.view, 'globe'); assert.equal(changed.atlasView.colonies, false); assert.equal(changed.atlasYear, 1900); assert.equal(changed.viewOnly, undefined);
  stored.set('c'.repeat(20), { value: JSON.stringify({ state: await encodeState({ destination: 'create', data: {}, timeline: {} }), spec: { csv: 'x' } }), metadata: { renewed: 9e9 } });
  await refuse(history.change('c'.repeat(20), { year: 1 }, [], caller), /update_map/); await refuse(history.change('d'.repeat(20), {}, [], caller), /not found/);
  const kept = await history.open('c'.repeat(20)); assert.deepEqual(kept.spec, { csv: 'x' }); assert.equal(kept.history, false); assert.equal((await history.open(id)).history, true); await refuse(history.open('d'.repeat(20)), /not found/);
  console.log('PASS a changed copy of a history map');
}
{
  const { text } = await history.lookUp({ query: 'prussia' }); assert.match(text, /Prussia/); assert.match(text, /wikipedia\.org/);
  const year = (await history.lookUp({ year: 1900 })).text; assert.match(year, /^1900[^\n]*: \d+ states/); assert.match(year, /Ottoman Empire/); assert.match(year, /ruled by United Kingdom/);
  assert.match((await history.lookUp({ query: 'Roman Empire', year: 1900 })).text, /Not on the map in 1900/);
  await refuse(history.lookUp({ query: 'Narnia' }), /No state/); await refuse(history.lookUp({}), /name to look up/); await refuse(history.lookUp({ year: 3000 }), /0 AD to 2026/);
  console.log('PASS states are found by name and by year');
}
{
  // What the inspector, the change strip and the credits show a person.
  const spain = (await history.lookUp({ query: 'Kingdom of Portugal', year: 1900 })).text, one = (await history.lookUp({ query: 'Ottoman Empire', year: 1700 })).text;
  assert.match(spain + one, /Home territory [\d,]+ km², with all it owned [\d,]+ km²/); assert.match(spain + one, /Territories it owned: [^\n]+\([\d,]+ km²\)/);
  const about = (await history.lookUp({ about: true })).text; for (const word of ['Cliopatria', 'CC BY 4.0', 'Changes made to the source', 'Limits']) assert(about.includes(word), word);

  const war = (await history.events({ from_year: 1910, to_year: 1920 })).text;
  assert.match(war, /1914: [^\n]*World War I/); assert.match(war, /Periods: [^\n]*Collapse of Continental Empires \(1914 to 1918\)/); assert.match(war, /most border changes: 1920 \(\d+\)/);
  const raw = JSON.parse(await readFile(new URL('../public/data/atlas/atlas_metadata.json', import.meta.url), 'utf8')).years;
  assert.equal(Number(war.match(/1919 \((\d+)\)/)[1]), raw[1919].churn, 'the same count as the strip under the timeline');
  const found = (await history.events({ search: 'constantinople' })).text; assert.match(found, /1453/); assert.doesNotMatch(found, /Periods/);
  assert.match((await history.events({ from_year: 1919 })).text, /New or changed borders in 1919: [^\n]+,/);
  await refuse(history.events({}), /Give search/); await refuse(history.events({ from_year: 1900, to_year: 1800 }), /must not be after/); await refuse(history.events({ from_year: 3000 }), /0 AD to 2026/);
  console.log('PASS events, periods, border changes, holdings and credits');
}
{
  const made = await make({ year: 1914, title: 'Empires', focus: 'Ottoman Empire', color_by: 'empire', show_only: 'British Empire', seconds_per_year: 0.02, theme: 'dark' });
  assert.equal(made.map.atlasView.speed, 0.02, 'the fastest the app plays');
  const { text } = await history.read(made.id); assert.match(text, /^Empires\n/); assert.match(text, /Opens on 1914/); assert.match(text, /Framed on Ottoman/); assert.doesNotMatch(text, /name,form,ruler/);
  const settings = JSON.parse(text.match(/Settings: (.*)/)[1]); assert.equal(settings.show_only, 'British Empire'); assert.equal(settings.theme, 'dark'); assert.equal(settings.seconds_per_year, 0.02);
  const { title, ...again } = { title: 'Empires', ...settings }; assert.deepEqual((await make({ title, ...again })).map.atlasView, made.map.atlasView, 'the settings make the same map');
  assert.match((await history.read(made.id, { data: true })).text, /\nname,form,ruler,part_of,area_km2/);
  await refuse(history.read('c'.repeat(20)), /historical atlas/); await refuse(history.read('d'.repeat(20)), /not found/);

  const file = await (await get(`/api/maps/${made.id}.json`)).text(), opened = await done(history.create({ project: file, title: 'Mine', theme: 'light' }, caller));
  assert.equal(opened.map.atlasYear, 1914); assert.equal(opened.map.meta.title, 'Mine'); assert.equal(opened.map.themePreference, 'light'); assert.equal(opened.map.viewOnly, true); assert.deepEqual(opened.map.focus, made.map.focus);
  assert.equal((await done(history.create({ project: file, title: 'Mine', editable: true }, caller))).map.viewOnly, undefined);
  await refuse(history.create({ project: '{', title: 'T' }, caller), /valid JSON/); await refuse(history.create({ project: '{"v":1,"destination":"create"}', title: 'T' }, caller), /create_map/); await refuse(history.create({ project: '[]', title: 'T' }, caller), /project file/);
  console.log('PASS a history map can be read back, and a project file opened');
}
{
  const { id } = await make({ year: 1900, title: 'My map' });
  assert.equal((await get(`/api/maps/${id}`)).headers.get('access-control-allow-origin'), '*');
  const csv = await get(`/api/maps/${id}.csv`); assert.match(csv.headers.get('content-disposition'), /My-map\.csv/);
  const text = await csv.text(); assert.match(text, /^name,form,ruler,part_of,area_km2/); assert.match(text, /# Borders: Cliopatria/);
  const project = await (await get(`/api/maps/${id}.json`)).json(); assert.equal(project.atlasYear, 1900); assert.equal(project.viewOnly, undefined);
  assert.equal((await get(`/api/maps/${id}.exe`)).status, 404);
  // Maps of data have a CSV too, as in the app.
  const keep = async (key, map) => { stored.set(key.repeat(20), { value: JSON.stringify({ state: await encodeState(map) }), metadata: { renewed: 9e9 } }); return (await get(`/api/maps/${key.repeat(20)}.csv`)).text(); };
  assert.equal(await keep('e', { destination: 'create', data: { FRA: { color: '#ff0000', fields: [{ k: 'Tea', v: '2' }] } }, timeline: {} }), 'region,color,Tea\nFRA,#ff0000,2');
  assert.match(await keep('f', { destination: 'create', data: {}, timeline: { label: 'P', years: ['2000'], values: { FRA: { 2000: '5' } }, series: { P: { years: ['2000'], values: { FRA: { 2000: '5' } } } } } }), /\nFRA,,P,,2000,5,/);

  assert.equal(writes.at(-1).expirationTtl, 400 * 86400);
  const count = writes.length; await openMap(env.MAPS, id); assert.equal(writes.length, count, 'a recent map is not rewritten');
  stored.get(id).metadata.renewed -= 31 * 86400; await openMap(env.MAPS, id); assert.equal(writes.length, count + 1, 'an older one has its life extended');
  assert.equal((await get('/api/maps/nope')).status, 404); assert.equal((await get(`/api/maps/${'a'.repeat(20)}`)).status, 404);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/api/maps/${id}`, { method: 'DELETE' }), env, ctx)).status, 405);
  await refuse(new HistoryMaps(ctx, { ...env, BUDGET: undefined }).create({ title: 'T', year: 1 }, caller), /cannot save maps/);
  await refuse(new HistoryMaps(ctx, { ...env, BUDGET: { getByName: () => ({ reserve: async () => false }) } }).create({ title: 'T', year: 1 }, caller), /try again tomorrow/);
  console.log('PASS files, how long maps last, and what saving them may cost');
}
{
  const page = await get('/mcp', { accept: 'text/html,*/*' }); assert.equal(page.status, 302); assert.equal(page.headers.get('location'), `${ORIGIN}/support#ai`);
  const answer = await worker.fetch(new Request(`${ORIGIN}/mcp`, { method: 'POST', body: '{"a":1}', headers: { 'cf-connecting-ip': '203.0.113.9' } }), env, ctx);
  assert.equal(await answer.text(), 'suite'); assert.deepEqual(forwarded, [{ url: 'https://terracognita.magnaopera.cc/mcp', method: 'POST', ip: '203.0.113.9', body: '{"a":1}' }], 'the suite sees who called');
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/mcp`, { method: 'POST', body: '{}' }), { ...env, SUITE: undefined }, ctx)).status, 503);
  console.log('PASS this address reaches the Terra Suite MCP server');
}
