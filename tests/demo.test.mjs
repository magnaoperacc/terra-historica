// The landing page's demo of changing borders: how it plays, and what it plays.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createAtlas } from '../src/atlas/frames.js';
import { demoReducer, demoStart } from '../src/site/demo.js';

const file = name => new URL(`../public/data/atlas/${name}.json`, import.meta.url);
const { topology, meta } = JSON.parse(readFileSync(file('preview'), 'utf8'));
const full = JSON.parse(readFileSync(file('atlas_metadata'), 'utf8'));
const years = Object.keys(meta.years).map(Number);
const last = years.length - 1;

// --- playback ---------------------------------------------------------------
const tick = { type: 'tick', last }, toggle = { type: 'toggle', last };
let state = demoStart(false);
assert.deepEqual(state, { index: 0, playing: true });
assert.equal(demoStart(true).playing, false, 'reduced motion waits for Play');
for (let i = 0; i < last; i++) state = demoReducer(state, tick);
assert.deepEqual(state, { index: last, playing: false }, 'it plays once and stops on the last year');
assert.equal(demoReducer(state, tick), state, 'a late tick changes nothing');
assert.deepEqual(demoReducer(state, toggle), { index: 0, playing: true }, 'Replay starts over');
assert.deepEqual(demoReducer({ index: 3, playing: true }, toggle), { index: 3, playing: false });
assert.deepEqual(demoReducer({ index: 3, playing: false }, toggle), { index: 3, playing: true }, 'Play resumes where it was');
assert.deepEqual(demoReducer({ index: 3, playing: true }, { type: 'pick', index: 7 }), { index: 7, playing: false }, 'picking a year stops it');
assert.deepEqual(demoReducer({ index: 3, playing: true }, { type: 'stop' }), { index: 3, playing: false });

// --- the years it plays -----------------------------------------------------
assert.deepEqual(years, [1900, 1910, 1920, 1930, 1940, 1950, 1960, 1970, 1980, 1990, 2000]);
assert.ok(statSync(file('preview')).size < 2.5e6, 'the preview stays a small file');
const atlas = createAtlas(topology, meta);
const shapes = year => new Set(atlas.frame(year).regions.map(r => r.atlas.shape));
years.forEach((year, i) => {
  const { regions } = atlas.frame(year);
  const wanted = new Set(full.years[year].slices.map(id => full.slices[id].eid));
  assert.deepEqual(new Set(regions.map(r => r.key)), wanted, `${year} has every state the atlas has`);
  if (i) {
    const before = shapes(years[i - 1]);
    assert.ok([...shapes(year)].some(shape => !before.has(shape)), `borders change by ${year}`);
  }
});
const names = year => atlas.frame(year).regions.map(r => r.name).join('|');
assert.match(names(1900), /Ottoman/);
assert.doesNotMatch(names(1930), /Ottoman/);
console.log(`demo tests passed: ${years.length} years, plays once, stops when told`);
