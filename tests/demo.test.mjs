// The landing page's demo of changing borders: how it plays, and what it plays.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createAtlas } from '../src/atlas/frames.js';
import { DEMO_VIEW, demoReducer, demoStart } from '../src/site/demo.js';
import { createHeroBorders } from '../src/site/hero.js';
import { atlasStyle, colonyShade } from '../src/atlas/model.js';
import { geoContains, geoInterpolate } from 'd3-geo';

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

// --- who holds what ---------------------------------------------------------
// A possession is a shade of its owner's color, so Alaska reads as American.
for (const year of years) {
  const frame = atlas.frame(year), color = region => atlasStyle(region, DEMO_VIEW, 'light');
  for (const region of frame.regions.filter(r => r.atlas.owner)) {
    assert.equal(color(region).color, colonyShade(color(frame.byKey.get(region.atlas.owner)).color, region.atlas.step), `${year}: ${region.name} is a shade of ${region.atlas.ownerName}`);
  }
}
const alaska = atlas.frame(1930).regions.find(r => geoContains(r.feature, [-150, 65]));
assert.match(alaska.atlas.ownerName, /^United States/, 'Alaska is American in 1930');

// --- straight borders -------------------------------------------------------
// The map and the headline globe join two points by a great circle. A border
// along a parallel needs points along the way, or it bows toward the pole.
const bow = ([a, b], [c, d]) => { // how far the arc strays from the straight line, in degrees
  const [lng, lat] = geoInterpolate([a, b], [c, d])(0.5);
  return Math.abs((lng - a) * (d - b) - (lat - b) * (c - a)) / (Math.hypot(c - a, d - b) || 1);
};
const worst = lines => Math.max(...lines.flatMap(line => line.slice(1).map((point, i) => (Math.abs(point[0] - line[i][0]) < 180 ? bow(line[i], point) : 0))));
const hero = createHeroBorders(JSON.parse(readFileSync(new URL('../src/site/hero-borders.json', import.meta.url), 'utf8')));
for (const year of years) {
  assert.ok(worst(atlas.frame(year).regions.flatMap(r => r.atlas.border.coordinates)) < 0.05, `${year}: demo borders do not bow`);
  assert.ok(worst(hero.at(year).borders.coordinates) < 0.05, `${year}: headline globe borders do not bow`);
}
console.log(`demo tests passed: ${years.length} years, plays once, stops when told`);
