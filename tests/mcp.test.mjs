// The MCP server as an AI client sees it: a real client, talking to the Worker's
// own fetch handler, with an in-memory store in place of Cloudflare's.
import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { mcpData } from '../scripts/mcp-data.mjs';
import { boxContains } from '../src/focus.js';
import { decodeState } from '../src/share.js';
import { budgetBinding } from './cloudflare.mjs';
import { surround } from '../worker/buildMap.js';
import { MAP_ID, mapIdFrom, openMap } from '../worker/maps.js';

const { default: worker } = await import('../worker/index.js');

const ORIGIN = 'https://maps.example';
const files = await mcpData();
const stored = new Map(), writes = [];
let allowed = true;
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
  SHARE_LIMIT: { limit: async () => ({ success: allowed }) }
};
const ctx = { waitUntil() {} };
const get = (path, headers) => worker.fetch(new Request(`${ORIGIN}${path}`, { headers }), env, ctx);

const connect = async () => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), { fetch: (url, init) => worker.fetch(new Request(url, init), env, ctx) }));
  return client;
};
const client = await connect();
const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  return { text: result.content[0].text, failed: !!result.isError };
};
const open = async (text) => {
  const id = mapIdFrom(text.split('\n')[0]);
  assert(id, text);
  return decodeState((await (await get(`/api/maps/${id}`)).json()).state);
};
const make = async (args) => { const { text, failed } = await call('create_map', { title: 'T', source: 'S', ...args }); assert(!failed, text); return { text, map: await open(text) }; };
const refuse = async (args, pattern, tool = 'create_map') => { const { text, failed } = await call(tool, { title: 'T', ...args }); assert(failed, text); assert.match(text, pattern); };

{
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ['create_map', 'find_regions', 'list_indicators', 'update_map']);
  for (const tool of tools) {
    assert(tool.title && tool.description, tool.name);
    assert.equal(typeof tool.annotations.readOnlyHint, 'boolean'); assert.equal(tool.annotations.destructiveHint, false);
  }
  console.log('PASS a real MCP client connects and lists four titled, annotated tools');
}
{
  const { text, map } = await make({ title: 'Coffee', csv: 'country,Coffee (kg),Tea (kg)\nFinland,12,1\nUnited States,4.2,0.2\nUK,2.8,1.9\nAtlantis,9,9', source: 'Survey' });
  assert.match(text.split('\n')[0], /^https:\/\/maps\.example\/app#m=[a-z0-9]{20}$/);
  assert.match(text, /3 countries on the map/); assert.match(text, /Not recognized[^\n]*Atlantis/);
  assert.equal(map.v, 1); assert.equal(map.viewOnly, true); assert.equal(map.view, 'map');
  assert.equal(map.meta.title, 'Coffee'); assert.equal(map.meta.source, 'Survey');
  assert.deepEqual(Object.keys(map.data).sort(), ['FIN', 'GBR', 'USA']);
  assert.equal(map.choropleth.field, 'Coffee (kg)'); assert.equal(map.sources.data.name, 'Survey');
  const unsourced = await call('create_map', { title: 'T', csv: 'c,v\nFrance,1\nSpain,2' });
  assert.match(unsourced.text, /No source was given/); assert.equal((await open(unsourced.text)).meta.source, 'not given');
  console.log('PASS a csv becomes a saved map with a short link, its source, and a list of unknown places');
}
{
  const { map } = await make({ csv: 'Population,2020,2021,2022\nUSA,331,332,333\nCanada,38,38.2,38.9', year: 2021 });
  assert.equal(map.timeline.label, 'Population'); assert.deepEqual(map.timeline.years, ['2020', '2021', '2022']); assert.equal(map.frameIndex, 1);
  assert.equal(map.timeline.series.Population.values.USA['2022'], '333'); assert.equal(map.choropleth.field, 'Population');
  const named = await make({ csv: 'country,2020,2021\nUSA,1,2\nCanada,3,4', color_by: 'Rate' });
  assert.equal(named.map.timeline.label, 'Rate'); assert.equal(named.map.choropleth.field, 'Rate'); assert.equal(named.map.frameIndex, 1);
  console.log('PASS yearly columns become a timeline');
}
{
  const states = await make({ csv: 'state,Rate\nFlorida,1\nTexas,2\nAlaska,3\nGeorgia,4' });
  assert.equal(states.map.detail, 'provinces'); assert.match(states.text, /4 subdivisions/); assert.match(states.text, /Framed on United States/);
  assert.equal(states.map.focus.kind, 'box');
  assert(states.map.focus.west === -180 && states.map.focus.east > -90 && states.map.focus.east < -75, JSON.stringify(states.map.focus));
  assert.equal((await make({ csv: 'state,Rate\nFlorida,1\nTexas,2\nOhio,3', focus: 'none' })).map.focus, undefined);
  assert.equal((await make({ csv: 'c,v\nFrance,1\nSpain,2', focus: 'France' })).map.focus.key, 'FRA');
  assert.deepEqual(surround([[170, 0, 175, 5], [-178, -5, -170, 2]]), { west: 170, east: -170, south: -5, north: 5 });
  assert.deepEqual(surround([[-10, 0, 5, 1], [-5, 0, 20, 1]]), { west: -10, east: 20, south: 0, north: 1 });
  console.log('PASS state names select subdivisions and frame their country, across the date line too');
}
{
  const csv = 'c,v\nFrance,1\nSpain,2\nJapan,3', area = { west: -6, south: 30, east: 37, north: 46 };
  const named = await make({ csv, focus_area: { ...area, name: 'Mediterranean' }, view: 'globe' });
  assert.deepEqual(named.map.focus, { kind: 'box', ...area, name: 'Mediterranean' }); assert.match(named.text, /Framed on Mediterranean/);
  assert.match((await make({ csv, focus_area: area })).map.focus.name, /46\.0°N 6\.0°W/);
  const pacific = (await make({ csv, focus_area: { west: 150, south: -40, east: -120, north: 20 } })).map.focus;
  assert(boxContains(pacific, 179, 0) && boxContains(pacific, -150, 0) && !boxContains(pacific, 0, 0));
  const band = (await make({ csv, focus_area: { west: -180, south: -23, east: 180, north: 23 } })).map.focus;
  assert(boxContains(band, 0, 0) && boxContains(band, 179, 0) && !boxContains(band, 0, 40));
  // Either kind of focus replaces the other.
  const link = named.text.split('\n')[0];
  const region = await call('update_map', { map: link, focus: 'France' });
  assert.equal((await open(region.text)).focus.key, 'FRA');
  assert.equal((await open((await call('update_map', { map: region.text.split('\n')[0], focus_area: area })).text)).focus.kind, 'box');
  assert.equal((await open((await call('update_map', { map: link, remove: ['focus_area'] })).text)).focus, undefined);
  await refuse({ csv, focus: 'France', focus_area: area }, /not both/);
  await refuse({ csv, focus_area: { ...area, south: 60 } }, /south must be less/); await refuse({ csv, focus_area: { ...area, west: 37 } }, /must differ/);
  await refuse({ csv, focus_area: { ...area, north: 95 } }, /north/);
  console.log('PASS an area of focus can be any rectangle');
}
{
  const gdp = await make({ measure: 'NY.GDP.PCAP.CD', year: 2020 });
  assert.equal((await make({ measure: 'NY.GDP.PCAP.CD' })).map.choropleth.scale, 'log');
  assert.deepEqual(gdp.map.timeline.years, ['2020']); assert.equal(gdp.map.staticTimeline, true, 'one year needs no player'); assert.equal(gdp.map.choropleth.scale, 'log'); assert.equal(gdp.map.destination, 'explore');
  assert.match(gdp.map.meta.source, /World Bank.*NY\.GDP\.PCAP\.CD/); assert(Object.keys(gdp.map.timeline.values).length > 190);
  const life = await make({ measure: 'SP.DYN.LE00.IN', from_year: 2000, to_year: 2010 });
  assert.equal(life.map.timeline.years.length, 11); assert.equal(life.map.staticTimeline, undefined); assert.equal(life.map.frameIndex, 10);
  assert.match((await call('list_indicators')).text, /SP\.POP\.TOTL: Population, people, 1960 to/);
  await refuse({ measure: 'NOPE' }, /no measure "NOPE".*SP\.POP\.TOTL/i); await refuse({ measure: 'SP.POP.TOTL', year: 1900 }, /1960 to/);
  console.log('PASS World Bank measures, one year or a timeline');
}
{
  const first = await make({ title: 'One', csv: 'c,v\nFrance,1\nSpain,2\nItaly,3', colors: 'warm' });
  const link = first.text.split('\n')[0];
  const second = await call('update_map', { map: link, title: 'Two', colors: 'blues' });
  const changed = await open(second.text);
  assert.notEqual(second.text.split('\n')[0], link);
  assert.equal(changed.meta.title, 'Two'); assert.equal(changed.choropleth.ramp, 'blues'); assert.equal(Object.keys(changed.data).length, 3); assert.equal(changed.meta.source, 'S');
  const before = await open(link);
  assert.equal(before.meta.title, 'One'); assert.equal(before.choropleth.ramp, 'warm');
  const swapped = await open((await call('update_map', { map: link, measure: 'SP.POP.TOTL' })).text);
  assert.equal(Object.keys(swapped.data).length, 0); assert.match(swapped.meta.source, /World Bank/);
  assert.equal((await open((await call('update_map', { map: link, remove: ['colors'] })).text)).choropleth.ramp, 'viridis');
  await refuse({ map: `${ORIGIN}/app#m=${'a'.repeat(20)}` }, /not found/, 'update_map'); await refuse({ map: 'nonsense' }, /not found/, 'update_map');
  console.log('PASS editing makes a new link and leaves the old map alone');
}
{
  await refuse({}, /either csv or measure/); await refuse({ csv: 'c,v\nFrance,1', measure: 'SP.POP.TOTL' }, /not both/);
  await refuse({ csv: 'c,v\nAtlantis,1\nMordor,2' }, /No place name was recognized/); await refuse({ csv: 'c,year,v\nUSA,2020,1\nUSA,2021,2' }, /one column per year/);
  await refuse({ csv: 'c,v\nUSA,1\nUnited States,2\nFrance,3' }, /same place/); await refuse({ csv: 'c,v\nFrance,-1\nSpain,2', scale: 'log' }, /above zero/);
  await refuse({ csv: 'c,v\nFrance,1\nSpain,2', color_by: 'x' }, /Columns: v/); await refuse({ csv: 'c,note\nFrance,hello\nSpain,world' }, /No column can be colored/);
  await refuse({ csv: 'c,v\nFrance,1\nSpain,2', focus: 'Narnia' }, /not a place/);
  allowed = false; await refuse({ csv: 'c,v\nFrance,1\nSpain,2' }, /Too many maps/); allowed = true;
  console.log('PASS mistakes come back as instructions, and saving is rate limited');
}
{
  const categories = await make({ csv: 'c,Side\nFrance,Right\nSpain,Right\nUK,Left\nIreland,Left', category_colors: { Left: '#112233' } });
  assert.equal(categories.map.choropleth.kind, 'categorical'); assert.match(categories.text, /Left #112233/);
  const points = await make({ csv: 'name,latitude,longitude\nParis,48.86,2.35\nNowhere,99,0' });
  assert.equal(points.map.points.length, 1); assert.match(points.text, /1 point on/);
  const colored = await make({ csv: 'c,color\nFrance,#ff0000\nSpain,#00ff00' });
  assert.equal(colored.map.data.FRA.color, '#ff0000');
  console.log('PASS categories, points and explicit colors');
}
{
  const check = (await call('find_regions', { names: ['US', 'Korea', 'Zzz'] })).text;
  assert.match(check, /Recognized 1 of 3/); assert.match(check, /Korea: did you mean [^\n]*South Korea/); assert.match(check, /US = United States of America \(USA\)/);
  const india = (await call('find_regions', { country: 'India' })).text;
  assert.match(india, /36 subdivisions/); assert.match(india, /Kerala, India \(IN-KL\)/);
  console.log('PASS names are checked, suggested and listed');
}
{
  const text = (await make({ csv: 'c,v\nFrance,1\nSpain,2' })).text, id = mapIdFrom(text.split('\n')[0]);
  assert.match(id, MAP_ID); assert.equal(writes.at(-1).expirationTtl, 400 * 86400);
  const count = writes.length; await openMap(env.MAPS, id); assert.equal(writes.length, count, 'a recent map is not rewritten');
  stored.get(id).metadata.renewed -= 31 * 86400; await openMap(env.MAPS, id); assert.equal(writes.length, count + 1, 'an older one has its life extended');
  assert.equal((await get('/api/maps/nope')).status, 404); assert.equal((await get(`/api/maps/${'a'.repeat(20)}`)).status, 404);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/api/maps/${id}`, { method: 'DELETE' }), env, ctx)).status, 405);
  const page = await get('/mcp', { accept: 'text/html,*/*' }); assert.equal(page.status, 302); assert.equal(page.headers.get('location'), `${ORIGIN}/support#ai`);
  assert(!JSON.stringify(await (await get(`/api/maps/${id}`)).json()).includes('spec'));
  console.log('PASS saved maps last while they are opened, and cannot be guessed, changed or deleted');
}
await client.close();
{
  // Hostile requests, sent without the client so that nothing tidies them up.
  const limits = [], seen = (name) => ({ limit: async (options) => { limits.push({ name, ...options }); return { success: name !== 'full' }; } });
  const send = (body, ip, extra = {}) => worker.fetch(new Request(`${ORIGIN}/mcp`, { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'cf-connecting-ip': ip } }), { ...env, MCP_LIMIT: seen('mcp'), SHARE_LIMIT: seen('share'), SAVE_LIMIT: seen('claude'), ...extra }, ctx);
  const map = (id, csv = 'c,v\nFrance,1\nSpain,2') => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'create_map', arguments: { title: 'T', csv } } });

  await (await send(map(1), '203.0.113.9')).text();
  assert.deepEqual(limits, [{ name: 'mcp', key: '203.0.113.9', delta: 5 }, { name: 'share', key: '203.0.113.9', delta: 1 }], 'a stranger gets a person\'s allowance');
  limits.length = 0; await (await send(map(1), '160.79.106.35')).text();
  assert.deepEqual(limits.map(({ name, delta }) => [name, delta]), [['mcp', 1], ['claude', 1]], 'Claude\'s users share a larger one');
  for (const [ip, name] of [['160.79.103.255', 'share'], ['160.79.112.0', 'share'], ['153.61.223.255', 'claude'], ['153.61.224.0', 'share'], ['2001:db8::1', 'share']]) {
    limits.length = 0; await (await send(map(1), ip)).text(); assert.equal(limits[1].name, name, ip);
  }
  const limited = await send(map(1), '203.0.113.9', { MCP_LIMIT: seen('full') });
  assert.equal(limited.status, 429); assert.equal(limited.headers.get('retry-after'), '60');

  const before = writes.length;
  const batch = await (await send(Array.from({ length: 50 }, (_, i) => map(i + 1)), '203.0.113.9')).text();
  assert.equal(writes.length - before, 5, 'a batch cannot stand in for many requests'); assert.match(batch, /at most 5 calls/);

  const started = performance.now(), columns = Array.from({ length: 40000 }, (_, i) => i);
  assert.match(await (await send(map(1, `c,${columns.map((i) => `f${i}`).join(',')}\nFrance,${columns.join(',')}\nSpain,${columns.join(',')}`), '203.0.113.9')).text(), /The most is 300/);
  assert(performance.now() - started < 3000, 'a very wide CSV is refused before it costs anything');
  assert.match(await (await send(map(1), '203.0.113.9', { BUDGET: undefined })).text(), /cannot save maps/);
  assert.match(await (await send(map(1), '203.0.113.9', { BUDGET: { getByName: () => ({ reserve: async () => false }) } })).text(), /try again tomorrow/);
  console.log('PASS abuse of the MCP server is limited');
}
