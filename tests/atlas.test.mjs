import { mesh } from 'topojson-client';
import { packOutlines, readOutlines } from '../src/atlas/outlines.js';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { atlasYears, createAtlas, nameLabels, searchAtlas, yearFor, union } from '../src/atlas/frames.js';
import { buildAtlasColorModel } from '../src/atlas/colors.js';
import { ATLAS_END, ATLAS_LENSES, ATLAS_START, DEFAULT_ATLAS_VIEW, ERA, SOURCE_END, TERRITORY_MODES, colonyShade, normalizeAtlasView, territoryMode } from '../src/atlas/model.js';
import { ATLAS_SOURCES, resolveAtlasYear } from '../src/atlas/sources.js';
import { getMapPalette } from '../src/palette.js';
import { dropHollow, isHollow } from '../scripts/atlas/hollow.mjs';

const file = name => new URL(`../${name}`, import.meta.url);
const text = name => readFileSync(file(name), 'utf8');
const json = name => JSON.parse(text(name));
const packed = ['world_topology', 'atlas_metadata', 'preview'].map(name => `public/data/atlas/${name}.json`);
const meta = json(packed[1]), sources = json('data/atlas/sources.json');
const outlines = [{ id: 4, type: 'MultiPolygon', arcs: [[[3, 4, 5, -9], [7]], [[-6, -5, -4]]] }, { id: 9, type: 'MultiPolygon', arcs: [[[-6, -5, -4]]] }];
const stored = packOutlines(outlines);
assert.equal(stored.polygons.length, 2, 'a polygon two shapes share is stored once');
assert.deepEqual([4, 9].map(readOutlines(stored)).map(g => g.arcs), outlines.map(g => g.arcs), 'outlines survive storage');
const atlas = createAtlas(json(packed[0]), meta);

// --- provenance -----------------------------------------------------------
const licenses = text('DATA-LICENSES.md');
for (const source of ATLAS_SOURCES) {
  assert.ok(licenses.includes(source.source_url) || licenses.includes(new URL(source.source_url).host), `${source.name} is documented`);
  assert.ok(licenses.includes(source.license.split(' v')[0]) || licenses.toLowerCase().includes(source.license.toLowerCase()), `${source.name} license`);
}
assert.equal(meta.source_sha256, sources.cliopatria.geojson_sha256, 'the atlas was built from the pinned Cliopatria release');
assert.deepEqual(Object.keys(sources).sort(), ['cliopatria', 'natural_earth', 'terrain_tiles']);
const OTHER = /geacron|polity ?(5|iv|v)\b|cshapes|historical.basemaps|openhistoricalmap|euratlas/i;
for (const name of [...packed, 'data/atlas/sources.json', 'data/atlas/corrections.json', 'data/atlas/polity-rules.json', 'data/atlas/chronology.json', 'src/atlas/sources.js']) {
  assert.doesNotMatch(text(name), OTHER, `${name} names no other border source`);
}
for (const name of packed) assert.ok(statSync(file(name)).size < 25 * 2 ** 20, `${name} fits the hosting limit`);

// --- every year is there and refers to real things ------------------------
for (let year = ATLAS_START; year <= ATLAS_END; year++) {
  const record = meta.years[year];
  assert.ok(record?.slices.length > 20, `${year} has a map`);
  assert.ok(record.era, `${year} has an era`);
  for (const id of record.slices) {
    const slice = meta.slices[id];
    assert.ok(slice.syr <= year && year <= slice.eyr, `slice ${id} covers ${year}`);
    assert.ok(meta.entities[slice.eid].eras.some(e => e[ERA.from] <= year && year <= e[ERA.to]), `${slice.eid} is named in ${year}`);
  }
}

// --- known places in known years ------------------------------------------
const inRing = (ring, x, y) => { let hit = false; ring.forEach(([a, b], i) => { const [c, d] = ring[i ? i - 1 : ring.length - 1]; if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) hit = !hit; }); return hit; };
const holder = (year, x, y) => atlas.frame(year).regions.filter(r => r.feature.geometry.coordinates.some(([outer, ...holes]) => inRing(outer, x, y) && !holes.some(h => inRing(h, x, y)))).map(r => r.name).at(-1);
for (const [year, lng, lat, name] of [
  [117, 12.5, 41.9, /Roman Empire/], [1400, 116.4, 39.9, /Ming/], [1700, 32.8, 39.9, /Ottoman/], [1800, -3.7, 40.4, /Spain/],
  [1914, 37.6, 55.7, /Russian Empire/], [1950, 37.6, 55.7, /Soviet/], [1943, -19, 65, /^Iceland$/], [1900, -19, 65, /^Iceland$/], [1950, -19, 65, /^Iceland$/],
  [2024, 43.4, -11.7, /^Comoros$/], [2024, 12.45, 43.94, /^San Marino$/], [2020, 30, 5, /South Sudan/], [1995, 14.4, 50.1, /Czech/]
]) assert.match(holder(year, lng, lat) || 'nobody', name, `${year} at ${lng}, ${lat}`);
// Slivers no year of the source means to leave blank, between neighbours whose
// outlines do not quite meet.
for (const [lng, lat] of [[-100.033, 36.224], [-100.028, 34.779], [-99.075, 34.255], [-90.549, 42.287], [-91.132, 40.886], [-105.781, 38.641], [-100.033, 37.352], [-87.39, 40.459]]) {
  assert.ok(holder(1833, lng, lat), `1833 has no gap at ${lng}, ${lat}`);
}
// A border that follows today's is drawn as Natural Earth draws it.
{
  const land = json('public/data/ne_10m_admin_0_countries_dissolved.topo.json');
  const today = mesh(land, Object.values(land.objects)[0], (a, b) => a !== b).coordinates;
  const CELL = 0.1, grid = new Map();
  const key = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
  for (const region of atlas.frame(2020).regions) for (const line of region.atlas.border.coordinates) {
    line.forEach(([x, y], i) => {
      if (!i) return;
      const [a, b] = line[i - 1], steps = Math.ceil(Math.hypot(x - a, y - b) / 0.01) || 1;
      for (let n = 0; n <= steps; n++) { const p = [a + (x - a) * n / steps, b + (y - b) * n / steps]; (grid.get(key(...p)) || grid.set(key(...p), []).get(key(...p))).push(p); }
    });
  }
  const near = (x, y) => [-1, 0, 1].some(i => [-1, 0, 1].some(j => grid.get(key(x + i * CELL, y + j * CELL))?.some(([a, b]) => Math.hypot(x - a, y - b) < 0.03)));
  let total = 0, held = 0;
  for (const line of today) line.forEach(([x, y], i) => {
    if (!i) return;
    const [a, b] = line[i - 1], steps = Math.ceil(Math.hypot(x - a, y - b) / 0.05) || 1;
    for (let n = 0; n < steps; n++) { total++; if (near(a + (x - a) * (n + 0.5) / steps, b + (y - b) * (n + 0.5) / steps)) held++; }
  });
  console.log(`2020: ${(100 * held / total).toFixed(1)}% of today's borders drawn as Natural Earth has them`);
  assert.ok(held / total > 0.85, 'modern borders follow Natural Earth');
}
// In 1801 too, where the border was already today's.
{
  const land = json('public/data/ne_10m_admin_0_countries_dissolved.topo.json'), name = f => f.properties.ADM0_A3 || f.properties.iso_a3 || f.properties.adm0_a3;
  const line = mesh(land, Object.values(land.objects)[0], (a, b) => a !== b && ['ESP', 'PRT'].includes(name(a)) && ['ESP', 'PRT'].includes(name(b))).coordinates.flat();
  assert.ok(line.length > 100, 'Spain and Portugal share a border today');
  const spain = atlas.frame(1801).regions.find(r => r.name === 'Kingdom of Spain').atlas.border.coordinates.flat().filter(([x, y]) => x > -9 && x < -6 && y > 37.3 && y < 42.2);
  const on = spain.filter(([x, y]) => line.some(([a, b]) => Math.hypot(a - x, b - y) < 0.001)).length;
  assert.ok(spain.length > 100 && on / spain.length > 0.95, `Portugal's border in 1801 is Natural Earth's, point for point; ${on} of ${spain.length}`);
}
// France ceded Louisiana in 1762. The source leaves it patches on the Mississippi.
for (const [lng, lat] of [[-91.1, 43.28], [-90.8, 38.4], [-89.75, 37.1], [-91.72, 33.8], [-91.75, 31.6]]) {
  for (const year of [1770, 1801, 1802]) assert.match(holder(year, lng, lat) || 'nobody', /Spanish/, `${year} at ${lng}, ${lat}`);
}
{
  const inBox = ([x, y], [w, s, e, n]) => x > w && x < e && y > s && y < n;
  const whole = atlas.frame(1801, true), us = whole.regions.find(r => r.name === 'United States of America'), spain = whole.regions.find(r => r.name === 'Kingdom of Spain');
  assert.ok(!us.atlas.border.coordinates.flat().some(p => inBox(p, [-88, 36, -78.5, 41.4])), 'no line is left inside the United States where its territories began');
  const points = r => r.atlas.border.coordinates.flat().filter(p => inBox(p, [-93, 31.5, -88, 44])).map(p => p.join());
  const shared = new Set(points(us));
  const both = points(spain).filter(p => shared.has(p)).length;
  assert.ok(shared.size > 100 && both / points(spain).length > 0.98, 'the Mississippi is one line, the same from both sides');
}
// The source files the fur-trade posts of 1788 to 1821 with British India. Each belongs to the land around it.
for (const year of [1789, 1795, 1801, 1812, 1821]) {
  const india = atlas.frame(year).regions.find(r => r.name === 'British Empire');
  assert.ok(!india?.feature.geometry.coordinates.some(([ring]) => ring[0][0] < -50 && ring[0][1] > 40), `${year}: no trading post is a state of its own`);
  assert.equal(holder(year, -102.1, 50.9), 'British Colonial Empire', `Assiniboia in ${year}`);
}
assert.match(holder(1801, -96.73, 48.69), /Spanish/, 'Pembina, in Spanish land');
for (const year of [1806, 1821, 1822]) assert.match(holder(year, -96.73, 48.69), /^United States/, `Pembina in ${year}`);
assert.match(holder(1806, -93.2, 46.32), /^United States/, 'a post in Minnesota');
// The source leaves British posts as islands in American land, at Miami's town and Fort Miami.
for (let year = 1783; year <= 1795; year++) {
  assert.match(holder(year, -85.28, 41.1), /^United States/, `Miami's town in ${year}`);
  if (year >= 1794) assert.match(holder(year, -83.5, 41.49), /^United States/, `Fort Miami in ${year}`);
}
// The source files Ceuta and Melilla under Zanzibar. They were Spain's.
for (let year = 1963; year <= 1975; year++) {
  for (const [lng, lat, place] of [[-5.31, 35.88, 'Ceuta'], [-2.95, 35.28, 'Melilla']]) assert.equal(holder(year, lng, lat), 'Francoist Spain', `${place} in ${year}`);
  assert.match(holder(year, 39.35, -6.1), year < 1967 ? /^Sultanate of Zanzibar$/ : /^Tanzania$/, `Zanzibar in ${year}`);
  assert.equal(atlas.frame(year).regions.some(r => r.name === 'Sultanate of Zanzibar'), year < 1967, `the sultanate in ${year}`);
}
// A polygon with no land left between its outer ring and its holes has a
// negative area, and d3 fills the whole world with it. Morocco had one in 1963.
for (const topology of [json(packed[0]), json(packed[2]).topology]) {
  const shapeOf = readOutlines(topology.outlines), seen = new Set();
  for (const [id, ...numbers] of topology.outlines.shapes) {
    const shape = shapeOf(id);
    numbers.forEach((n, i) => {
      if (seen.has(n)) return;
      seen.add(n);
      assert.ok(!isHollow(topology, shape.arcs[i]), `outline ${id} has land in every polygon`);
    });
  }
}
{
  const arcs = [[[0, 0], [1, 0], [1, 1], [0, 0]], [[0, 0], [3, 0], [3, 3], [0, 0]]], big = [[1], [0]], hollow = [[0], [1]];
  const geometries = dropHollow({ type: 'Topology', arcs, objects: { shapes: { geometries: [{ type: 'MultiPolygon', id: 7, arcs: [big, hollow] }, { type: 'Polygon', id: 8, arcs: big }] } } }).objects.shapes.geometries;
  assert.deepEqual(geometries.map(g => g.arcs), [[big], big], 'only a polygon with no land is dropped');
}
// Outlines that overlap by a sliver still join into closed rings.
{
  const arcs = [[[0, 0], [2, 0]], [[2, 0], [2, 2], [0, 2], [0, 0]], [[2, 0], [1, 1], [0, 0]], [[0, 0], [0, -2], [2, 0]]];
  // The upper square takes the edge; the lower one reaches over it to [1, 1].
  const joined = union({ type: 'Topology', objects: {}, arcs }, [{ arcs: [[[0, 1]]] }, { arcs: [[[3, 2]]] }]);
  assert.ok(joined.arcs.length);
  for (const ring of joined.arcs.flat()) {
    const line = ring.flatMap(a => (a < 0 ? [...arcs[~a]].reverse() : arcs[a]));
    assert.deepEqual(line[0], line.at(-1), 'rings close');
  }
}
// Crimea is Ukraine's in every year since independence. The source's 2024 record says otherwise.
for (let year = 1991; year <= ATLAS_END; year++) {
  for (const [lng, lat, place] of [[34.1, 45, 'Simferopol'], [33.6, 44.65, 'Sevastopol'], [36, 45.3, 'Kerch'], [36.6, 45.38, 'the Kerch cape'], [34.74, 45.88, 'the Syvash shore']]) {
    assert.equal(holder(year, lng, lat), 'Ukraine', `${place} in ${year}`);
  }
  // The far shore of the Kerch Strait is Russia's.
  for (const [lng, lat] of [[36.65, 45.13], [36.68, 45.35]]) assert.equal(holder(year, lng, lat), 'Russian Federation', `Taman in ${year}`);
}
// The source gives Germany parts of North Holland, Friesland and the southwest
// delta from 1936. The occupation began in May 1940.
for (const [lng, lat] of [[5, 52.85], [5.05, 52.75], [4.8, 52.8], [5.32, 53.024], [3.99, 51.71], [4.54, 51.75]]) {
  for (const year of [1930, 1935, 1936, 1937, 1938, 1939, 1946]) assert.equal(holder(year, lng, lat), 'Netherlands', `${year} at ${lng}, ${lat}`);
  assert.equal(holder(1941, lng, lat), 'Nazi Germany', `1941 at ${lng}, ${lat}`);
}

// States the source files under someone else: an army's presence, or a mistake.
// Neighbours who must keep their own land are here too.
for (const [from, to, lng, lat, name, place] of [
  [1886, 1923, 51.4, 35.7, /^Qajar Dynasty$/, 'Tehran'], [1886, 1941, 106.8, -6.3, /^Dutch East Indies$/, 'Batavia'],
  [1945, 2026, 21, 52.2, /^Republic of Poland$/, 'Warsaw'], [1945, 1990, 24, 49.8, /Soviet/, 'Lviv'],
  [1945, 1992, 14.4, 50.1, /^Czechoslovakia$/, 'Prague'], [1945, 1992, 17.1, 48.2, /^Czechoslovakia$/, 'Bratislava'],
  [1945, 1955, 19.05, 47.5, /^Hungar/, 'Budapest'], [1945, 1989, 26.1, 44.4, /Romania$/, 'Bucharest'], [1945, 1989, 23.3, 42.7, /Bulgaria$/, 'Sofia'],
  [1978, 1986, 69.2, 34.5, /^Democratic Republic of Afghanistan$/, 'Kabul'], [1978, 1991, 68.9, 36.7, /Afghanistan$/, 'Kunduz'], [1978, 1991, 62.2, 34.3, /Afghanistan$/, 'Herat'],
  [1961, 2026, 44.4, 33.3, /Iraq/, 'Baghdad'], [2023, 2026, 46.75, 39.82, /^Republic of Azerbaijan$/, 'Stepanakert'], [2023, 2026, 46.04, 40.1, /^Republic of Azerbaijan$/, 'Kalbajar'],
  [1992, 2026, 44.5, 40.2, /^Republic of Armenia$/, 'Yerevan'], [1992, 2026, 46.4, 39.2, /^Republic of Armenia$/, 'Kapan'],
  [1914, 2026, 94, 28.6, /^(British Raj|Republic of India)$/, 'the Siang valley'], [1914, 2026, 89.6, 27.5, /^Kingdom of Bhutan$/, 'Thimphu'],
  [1886, 2026, -69, -23.5, /^Republic of Chile$/, 'Antofagasta'], [1886, 2026, -66.8, -20.5, /Bolivia/, 'Uyuni']
]) for (let year = from; year <= to; year++) assert.match(holder(year, lng, lat) || 'nobody', name, `${place} in ${year}`);

// --- land a polity owned is its owner's, whether or not it was settled --------
const owned = (year, lng, lat) => {
  const inside = r => r.feature.geometry.coordinates.some(([outer, ...holes]) => inRing(outer, lng, lat) && !holes.some(h => inRing(h, lng, lat)));
  const hit = atlas.frame(year).regions.filter(inside).at(-1), whole = atlas.frame(year, true).regions.filter(inside).at(-1);
  return `${hit?.name || 'nobody'} < ${hit?.atlas.ownerName || '-'} | ${whole?.name || 'nobody'}`;
};
const wrong = [];
for (const [year, lng, lat, expected] of [
  [1866, -112, 47, /^United States territories < United States of America \| United States of America$/], // Montana
  [1866, -116.5, 39.5, /^United States of America < - \| United States of America$/], // Nevada, a state since 1864
  [1866, -100, 46, /^United States territories < /], [1866, -106, 52, /^British Colonial Empire < (Great Britain|United Kingdom)/],
  [1800, -84, 41, /^United States territories < /], [1790, -100, 45, /^Spanish colonial empire < Kingdom of Spain/], [1840, -112, 39, /Mexico/],
  [1850, 133, -25, /^British Colonial Empire < /], [1840, -155, 65, /^Russian America < Russian Empire \| Russian Empire$/], [1930, -40, 75, /^Greenland < Denmark/],
  [1900, 39, -15, /^Portuguese colonial empire < Kingdom of Portugal/], [1930, 127, 37, /^Japanese colonial empire < Empire of Japan/], [1960, 17, -23, /^South West Africa < South Africa/],
  [1830, -120, 45, /^nobody/] // the Oregon Country, held jointly
]) if (!expected.test(owned(year, lng, lat))) wrong.push(`${year} at ${lng}, ${lat}: ${owned(year, lng, lat)}`);
// The source stops Russia at 180° and leaves Wrangel Island out.
for (const year of [1778, 1850, 1914, 1920, 1950, 1991, 2026]) if (!/^(Russia|Republics of the Soviet|Union of Soviet|Soviet)/.test(owned(year, -175, 67))) wrong.push(`Chukotka in ${year}: ${owned(year, -175, 67)}`);
for (const year of [1850, 1900, 1918, 1921, 1950, 1991, 2026]) if (/America/.test(owned(year, -169.9, 66.05))) wrong.push(`Cape Dezhnev in ${year}: ${owned(year, -169.9, 66.05)}`);
for (const lng of [-179, 179.4]) if (!/^Russia/.test(owned(2026, lng, 71.2))) wrong.push(`Wrangel Island at ${lng}: ${owned(2026, lng, 71.2)}`);
// It cuts large lakes out by its own drawing, so land on their shores was blank.
for (const [lng, lat, expected] of [
  [-121.15, 65.21, /^Canada/], [-121.88, 66.71, /^Canada/], [-112.56, 61.47, /^Canada/], [-97.04, 51.06, /^Canada/], [-88.53, 48.49, /^Canada/],
  [30.52, 60.5, /^Russia/], [34.22, 62.05, /^Russia/], [35.14, 62.98, /^Russia/], [27.55, 58.98, /^(Russia|Republic of Estonia|Estonia)/], [107.59, 53.65, /^Russia/],
  [29.17, -5.86, /Tanzania|Congo|Burundi/], [34.03, -11.94, /Malawi/], [31.59, -1.88, /Tanzania/], [58.82, 44.35, /Uzbekistan/], [74.22, 46.52, /Kazakhstan/], [53.33, 44.61, /Kazakhstan/], [54.09, 45.12, /Kazakhstan/], [52.94, 45.7, /Kazakhstan/]
]) if (!expected.test(owned(2026, lng, lat))) wrong.push(`lake shore at ${lng}, ${lat}: ${owned(2026, lng, lat)}`);
assert.deepEqual(wrong, []);
{
  // Nor may the edge of such a hole cross the water of a lake inside one state.
  const boxes = { Ladoga: [30.9, 60.2, 32.6, 61.3], Onega: [35, 61.2, 36, 62], 'Great Bear': [-123, 65.4, -119, 66.6] };
  for (const [name, [w, s, e, n]] of Object.entries(boxes)) for (const r of atlas.frame(2026).regions) {
    assert.ok(!r.atlas.border.coordinates.flat().some(([x, y]) => x > w && x < e && y > s && y < n), `no border crosses ${name}`);
  }
}
for (const id of Object.values(meta.owners).flat()) assert.ok(meta.entities[id], `owner ${id} exists`);
for (const year of [117, 1650, 1866, 1914, 1943, 2024]) {
  const plain = atlas.frame(year), whole = atlas.frame(year, true), sum = f => f.regions.reduce((n, r) => n + r.atlas.area, 0);
  assert.equal(new Set(plain.regions.map(r => r.key)).size, plain.regions.length, `${year} lists each polity once`);
  assert.equal(sum(plain), sum(whole), `${year} keeps its land when merged`);
  assert.equal(whole.regions.length + whole.moved.size, plain.regions.length);
  for (const [from, to] of whole.moved) assert.ok(!whole.byKey.has(from) && whole.byKey.has(to));
}
{
  const f = atlas.frame(1866), us = f.regions.find(r => r.name === 'United States of America'), west = f.regions.find(r => r.name === 'United States territories');
  const color = (view, year = f) => buildAtlasColorModel(year, { ...DEFAULT_ATLAS_VIEW, lens: 'distinct', ...view }, 'light', getMapPalette('light', {}));
  for (const seed of [1, 7]) assert.equal(color({ seed }).color(west.key), colonyShade(color({ seed }).color(us.key)), 'a territory is a lighter shade of its owner');
  assert.notEqual(color({ colonies: false }).color(west.key), colonyShade(color({ colonies: false }).color(us.key)));
  assert.equal(color({ merge: true }, atlas.frame(1866, true)).color(us.key), color({}).color(us.key));
  assert.ok(color({}).legend.atlas.rows.some(r => r.label === 'United States of America' && r.colonyColor));
  for (const mode of TERRITORY_MODES) assert.equal(territoryMode(normalizeAtlasView({ colonies: mode.colonies, merge: mode.merge })).id, mode.id);
}

// --- the only shoreline is Natural Earth's -----------------------------------
// The source draws its own coast a few kilometres off. Any of it left in a
// border shows as a stray line just inland. Real borders that end at the sea are
// about 3% of the total; with the source's coast left in, it was 6.5% to 11%.
{
  const world = json('public/data/ne_10m_admin_0_countries_dissolved.topo.json'), CELL = 0.02, shore = new Set();
  const cell = (x, y) => Math.round(x / CELL) * 100000 + Math.round(y / CELL);
  const walk = (lines, visit) => { for (const line of lines) for (let i = 1; i < line.length; i++) {
    const [[a, b], [c, d]] = [line[i - 1], line[i]], length = Math.hypot(c - a, d - b), n = Math.max(1, Math.ceil(length / CELL));
    for (let j = 0; j <= n; j++) visit(a + (c - a) * j / n, b + (d - b) * j / n, length / n);
  } };
  walk(mesh(world, Object.values(world.objects)[0], (a, b) => a === b).coordinates, (x, y) => {
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) shore.add(cell(x + i * CELL, y + j * CELL));
  });
  for (const year of [117, 1650, 2024]) {
    let beside = 0, all = 0;
    for (const r of atlas.frame(year).regions) walk(r.atlas.border.coordinates, (x, y, length) => { all += length; if (shore.has(cell(x, y))) beside += length; });
    assert.ok(beside / all < 0.05, `${year}: ${(100 * beside / all).toFixed(1)}% of border runs along a shore`);
  }
}

assert.ok(!atlas.frame(1914).regions.some(r => r.atlas.border.coordinates.some(l => l.filter(([x]) => Math.abs(x) > 179.95).length > 1)), 'the 180th meridian is not a border');

// --- frames, labels, colors -----------------------------------------------
const frame = atlas.frame(1400);
assert.equal(atlas.frame(1400), frame, 'a frame is reused');
assert.deepEqual(frame.credits, ATLAS_SOURCES);
assert.ok(atlas.frame(1914).changed.size && atlas.frame(1914).regions.some(r => r.atlas.colony));
assert.ok(atlas.frame(2026).coverage.held && !atlas.frame(SOURCE_END).coverage.held, 'years after the source say so');
const labels = nameLabels(frame);
assert.equal(labels.length, frame.regions.length);
assert.ok(labels[0].area >= labels.at(-1).area);
for (const theme of ['light', 'dark']) for (const { id } of ATLAS_LENSES) {
  const model = buildAtlasColorModel(frame, { ...DEFAULT_ATLAS_VIEW, lens: id }, theme, getMapPalette(theme, {}));
  assert.ok(model.legend, `${id} has a legend`);
  for (const r of frame.regions) { const c = model.color(r.key); assert.ok(c === null || typeof c === 'string' || typeof c === 'object', `${id} colors ${r.key}`); }
}

// --- moving about ---------------------------------------------------------
const [ottoman] = searchAtlas(atlas.index, 'ottoman', 1400);
assert.equal(ottoman.match, 'Ottoman Empire');
assert.equal(yearFor(atlas, ottoman.id, 1500, ottoman.match), 1500);
assert.ok(atlas.frame(yearFor(atlas, ottoman.id, 2000, ottoman.match)).byKey.has(ottoman.id), 'a search lands on a year it exists');
assert.deepEqual(searchAtlas(atlas.index, '  ', 1400), []);
assert.deepEqual(atlasYears(1990, 2000, 5), [1990, 1995, 2000]);
assert.equal(resolveAtlasYear('1453').year, 1453);
for (const bad of ['-5', '2027', '14.5', 'soon', '']) assert.equal(resolveAtlasYear(bad).ok, false, `${bad} is refused`);

console.log(`Atlas: ${meta.slices.length} outlines, ${Object.keys(meta.entities).length} polities, years ${ATLAS_START} to ${ATLAS_END}`);
