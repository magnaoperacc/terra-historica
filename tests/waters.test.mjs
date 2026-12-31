import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { feature } from 'topojson-client';
import { createWaters } from '../src/atlas/waters.js';
import { buildRegionIndex } from '../src/pick.js';

const file = name => new URL(`../${name}`, import.meta.url);
const json = name => JSON.parse(readFileSync(file(name), 'utf8'));
const today = name => { const t = json(`public/data/${name}`); return feature(t, t.objects.geography); };
const rules = json('data/atlas/waters.json'), packed = json('public/data/atlas/waters.json');
const lakes = today('ne_10m_lakes_ranked.topo.json'), rivers = today('ne_50m_rivers_lake_centerlines.topo.json');
const waters = createWaters(packed);

// --- the packed file says what the rules say --------------------------------
assert.deepEqual(packed.objects.shapes.geometries.map(g => [g.id, g.properties.periods]), rules.shapes.map(s => [s.id, s.periods]));
for (const { periods, evidence, name } of [...rules.shapes, ...rules.lakes, ...rules.rivers, ...rules.today]) {
  assert.ok(evidence, `${name} has evidence`);
  periods.forEach(([from, to], i) => {
    assert.ok(from >= 0 && (to === null || to >= from), `${name} has real years`);
    if (i) assert.ok(from > periods[i - 1][1], `${name} has periods in order`);
  });
}
assert.ok(statSync(file('public/data/atlas/waters.json')).size < 1e6);

// --- known water in known years ---------------------------------------------
const lookups = new Map();
const wet = (year, lng, lat) => {
  const { features } = waters.lakesIn(lakes, year);
  if (!lookups.has(features)) lookups.set(features, buildRegionIndex(features.map(f => ({ feature: f }))));
  return lookups.get(features)(lng, lat) >= 0;
};
for (const [place, lng, lat, wetYears, dryYears] of [
  ['the Salton Sea', -115.85, 33.33, [1500, 1732, 1905, 2026], [400, 1400, 1800, 1904]],
  ['the eastern Aral Sea', 60.2, 45, [100, 1000, 1400, 1600, 1960, 2004], [2010, 2026]],
  ['Kerderi, a medieval settlement on the bed of the Aral Sea', 60.58, 45.69, [1000, 1299, 1574, 1960], [1300, 1400, 1573, 2026]],
  ['the western Aral Sea', 58.4, 45.2, [100, 1400, 1960, 2026], []],
  ['the north shore of the Caspian', 49.5, 46.8, [1300, 1700], [1000, 2020]],
  ['the Noordoostpolder', 5.75, 52.72, [1300, 1900, 1941], [400, 1942, 2026]],
  ['Eastern Flevoland', 5.65, 52.5, [400, 1300, 1956], [1957, 2026]],
  ['Southern Flevoland', 5.35, 52.36, [1300, 1967], [1968, 2026]],
  ['the open IJsselmeer', 5.35, 52.85, [1300, 1935, 2026], [400]],
  ['the Beemster', 4.92, 52.55, [1500, 1611], [1612, 2026]],
  ['the Haarlemmermeer', 4.68, 52.3, [1600, 1851], [1852, 2026]],
  ['Lake Nasser', 32.88, 23.4, [1970, 2026], [100, 1900]],
  ['Lake Mead', -114.4, 36.1, [1936], [1935]],
  ['the Rybinsk reservoir', 38.4, 58.4, [1941], [1900]],
  ['the Kakhovka reservoir', 34.3, 47.5, [1956, 2022], [1900, 2023]],
  ['Lake Superior', -87, 47.7, [0, 1000, 2026], []],
  ['Lake Saint-Jean, a natural lake with a dam', -72, 48.6, [100, 2026], []]
]) {
  for (const year of wetYears) assert.ok(wet(year, lng, lat), `${place} is water in ${year}`);
  for (const year of dryYears) assert.ok(!wet(year, lng, lat), `${place} is land in ${year}`);
}

// One shape at a time: phases of one lake never overlap or leave a year out.
const phases = prefix => rules.shapes.filter(s => s.name === prefix).flatMap(s => s.periods);
for (let year = 0; year < 2007; year++) {
  const count = phases('Aral Sea').filter(([a, b]) => year >= a && year <= b).length;
  assert.equal(count, 1, `the Aral Sea has one outline in ${year}`);
}

// The medieval low is its own outline, not a copy of what is left today.
const aralIn = year => waters.lakesIn(lakes, year).features.filter(f => /Aral Sea/.test(f.properties.name)).map(f => f.properties.name).sort();
assert.deepEqual(aralIn(1400), ['Aral Sea', 'North Aral Sea']);
assert.deepEqual(aralIn(2026), ['North Aral Sea', 'South Aral Sea']);

// --- the Yellow River -------------------------------------------------------
const reaches = (year, lng, lat) => waters.riversIn(rivers, year).features.some(f => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates).flat().some(([x, y]) => Math.hypot(x - lng, y - lat) < 0.05));
assert.ok(reaches(1100, 117.75, 38.98) && !reaches(1600, 117.75, 38.98), 'north by Tianjin under the Song');
assert.ok(reaches(1600, 120.3, 34.3) && !reaches(1900, 120.3, 34.3), 'south to the Yellow Sea until 1855');
assert.ok(reaches(1900, 119.03, 37.81) && !reaches(1940, 119.03, 37.81) && reaches(1950, 119.03, 37.81), 'its present mouth');

// --- views redraw only when the water changes --------------------------------
assert.equal(waters.lakesIn(lakes, 1701), waters.lakesIn(lakes, 1700));
assert.notEqual(waters.lakesIn(lakes, 1904), waters.lakesIn(lakes, 1905));
assert.equal(waters.lakesIn(null, 1700), null);
console.log(`PASS dated water: ${rules.shapes.length} old outlines, ${Object.keys(packed.lakes).length} dated lakes`);
