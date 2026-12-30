import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { SHELL_MARKER, buildHTMLExport, exportAssets, exportFilename, exportTitle } from '../src/htmlExport.js';
import { decodeState } from '../src/share.js';

const shell = `<!doctype html><html><head>${SHELL_MARKER}<title>Terra Historica</title></head><body></body></html>`;
const load = async (name) => ({ name });
const hostile = '</script><script>alert(1)</script> $& $1';
const state = {
  destination: 'create', detail: 'provinces', view: 'map', projection: 'robinson',
  data: { 'USA-1': { color: '#ff00aa', fields: [{ k: 'note', v: hostile }] } },
  choropleth: { field: 'note', ramp: 'blues' },
  shareMeta: { title: hostile },
  focus: { key: 'USA', detail: 'countries', name: 'United States' },
  workspaceScenes: { explore: { data: { SECRET: {} } } }
};
const views = { map: { k: 4, x: 0.2, y: -0.1 } };
const html = await buildHTMLExport(state, { shell, load, views, flags: { timeline: false } });

const config = JSON.parse(html.match(/__TH_EXPORT__ = (.*?);<\/script>/)[1]);
assert.deepEqual(config.views, views);
assert.equal(config.flags.timeline, false);
const opened = await decodeState(config.state);
assert.equal(opened.viewOnly, true);
assert.deepEqual(opened.data, state.data);
assert.equal(opened.projection, 'robinson');
assert.equal(opened.meta.title, hostile);
assert.equal(opened.workspaceScenes, undefined, 'the other workspace tab must stay behind');
assert.equal(opened.focus, undefined, 'a focus from the missing detail level is dropped');
assert(html.indexOf('__TH_EXPORT__') < html.indexOf(SHELL_MARKER));
assert(!html.includes('<script>alert(1)'));
assert(html.includes('&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt; $&amp; $1</title>'));

const payloads = JSON.parse(html.match(/var P = (\{[^\n]+\});/)[1]);
assert.deepEqual(Object.keys(payloads), ['provinces', 'rivers', 'lakes']);
assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(payloads.lakes, 'base64'))), { name: 'lakes' });
assert.deepEqual(exportAssets({ detail: 'countries', destination: 'explore' }),
  ['countries', 'rivers', 'lakes', 'country-profiles', 'world-bank-wdi']);

for (const focus of [{ kind: 'box', west: 0, south: 0, east: 9, north: 9, name: 'x' }, { key: 'USA-1', detail: 'provinces', name: 'x' }]) {
  const kept = await buildHTMLExport({ ...state, focus }, { shell, load });
  assert.deepEqual((await decodeState(JSON.parse(kept.match(/__TH_EXPORT__ = (.*?);<\/script>/)[1]).state)).focus, focus);
}

await assert.rejects(buildHTMLExport(state, { shell: '<head></head>', load }), /viewer is missing/);
await assert.rejects(buildHTMLExport({ ...state, data: { A: { fields: [{ k: 'n', v: 'x'.repeat(33 * 1024 * 1024) }] } } }, { shell, load }), /32 MB/);

assert.equal(exportTitle({ choropleth: { field: 'GDP' } }), 'GDP');
assert.equal(exportTitle({ shareMeta: { title: ' Trade ' }, choropleth: { field: 'GDP' } }), 'Trade');
assert.equal(exportFilename('GDP: 2020/21 "final"'), 'GDP-2020-21-final.html');
assert.equal(exportFilename('Población 人口'), 'Población-人口.html');
assert.equal(exportFilename('///'), 'terra-historica-map.html');
console.log('PASS interactive HTML export contents, escaping, asset choice and limits');

// Inside an exported file, the store must neither read nor write the viewer's projects.
globalThis.__TH_EXPORT__ = { state: '', flags: { timeline: false } };
const touched = [];
const saved = { 'terra-historica-active': 'mine', 'terra-historica-project:mine': '{"data":{"FRA":{"color":"#000"}}}' };
globalThis.localStorage = {
  getItem: (key) => { touched.push(key); return saved[key] ?? null; },
  setItem: (key) => touched.push(key), removeItem: (key) => touched.push(key)
};
const store = await import('../src/store.js');
store.commit({ data: { USA: { color: '#fff' } } });
store.saveProject('x');
assert.deepEqual(touched, []);
assert.deepEqual(store.getProjects(), []);
console.log('PASS exported maps never touch browser storage');
