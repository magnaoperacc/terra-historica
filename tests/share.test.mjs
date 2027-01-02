import { DEFAULT_ATLAS_VIEW } from '../src/atlas/model.js';
import assert from 'node:assert/strict';
import {encodeState,decodeState,gzip,gunzip,toBase64Url,fromBase64Url,sanitizePayload} from '../src/share.js';
const state={data:{USA:{fields:[{k:'name',v:'United States 🇺🇸'}]}},view:'map',timeline:{label:'GDP',years:['2020'],values:{USA:{2020:'1'}}}};
const decoded=await decodeState(await encodeState(state));
assert.equal(decoded.v,1);assert.deepEqual(decoded.data,state.data);assert.deepEqual(decoded.timeline,state.timeline);
const encode=async p=>toBase64Url(await gzip(new TextEncoder().encode(JSON.stringify(p))));
await assert.rejects(decodeState(await encode({v:2})),/format 2/);
for(let n=0;n<260;n++) {
 const bytes=Uint8Array.from({length:n},(_,i)=>i);
 assert.deepEqual(fromBase64Url(toBase64Url(bytes)),bytes);
}
assert.throws(()=>sanitizePayload({data:[]}),/must be an object/);
assert.throws(()=>sanitizePayload({timeline:{values:[]}}),/must be an object/);
const safe=sanitizePayload(JSON.parse('{"data":{"__proto__":{},"USA":{"fields":[{"k":1,"v":2}],"constructor":{}}},"timeline":{"values":{"prototype":{}}}}'));
assert.equal(Object.hasOwn(safe.data,'__proto__'),false);
assert.deepEqual(safe.data.USA.fields,[{k:'1',v:'2'}]);assert.deepEqual(safe.timeline.values,{});
assert.deepEqual(sanitizePayload({sources:{data:{kind:'file',name:'data.csv'},series:{GDP:{kind:'file',name:'gdp.csv'},bad:{}}}}).sources,
 {data:{kind:'file',name:'data.csv'},series:{GDP:{kind:'file',name:'gdp.csv'}}});
assert.deepEqual(sanitizePayload({}).sources,{data:null,series:{}});
await assert.rejects(gunzip(await gzip(new Uint8Array(32*1024*1024+1))),/32 MB/);
console.log('PASS share round-trip, versions, base64url, sanitation and decompression ceiling');

// A shared year of history keeps its year and colors, whatever else it asks for.
const past = sanitizePayload({ v: 1, destination: 'history', detail: 'no-such-level', atlasYear: 99999, atlasView: { lens: 'nonsense', colonies: false }, data: {} });
assert.equal(past.detail, 'countries'); assert.equal(past.atlasYear, 2026); assert.equal(past.atlasView.lens, DEFAULT_ATLAS_VIEW.lens); assert.equal(past.atlasView.colonies, false);
const sent = await decodeState(await encodeState({ data: {}, destination: 'history', atlasYear: 1453, atlasView: { ...DEFAULT_ATLAS_VIEW, lens: 'area' } }));
assert.equal(sent.destination, 'history'); assert.equal(sent.atlasYear, 1453); assert.equal(sent.atlasView.lens, 'area');
for (const speed of [1, 0.5, 0.22, 0.09, 0.02, 2]) {
  const kept = await decodeState(await encodeState({ data: {}, destination: 'history', atlasYear: 1453, atlasView: { ...DEFAULT_ATLAS_VIEW, speed } }));
  assert.equal(kept.atlasView.speed, speed, `shared speed ${speed} is kept`);
}
const ordinary = await decodeState(await encodeState({ data: {}, destination: 'create', detail: 'provinces', atlasYear: 1453, atlasView: DEFAULT_ATLAS_VIEW }));
assert.equal(ordinary.detail, 'provinces'); assert.equal(ordinary.atlasYear, undefined);
assert(sanitizePayload({ data: {}, workspaceScenes: { history: { data: {} }, other: { data: {} } } }).workspaceScenes.history);
console.log('PASS shared years of history');

// Links come with the map, so anyone can write one. Only web addresses may be opened.
const linked = (url) => sanitizePayload({ sources: { series: { GDP: { kind: 'world-bank', code: 'X', url, termsUrl: url, apiUrl: url } } } }).sources.series.GDP;
for (const bad of ['javascript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'http://a.example', 7]) assert.deepEqual(linked(bad), { kind: 'world-bank', code: 'X', name: '' }, String(bad));
assert.equal(linked('https://data.worldbank.org/indicator/X').url, 'https://data.worldbank.org/indicator/X');
console.log('PASS addresses in a map that are not web addresses are dropped');
