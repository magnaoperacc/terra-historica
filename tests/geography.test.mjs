import { decodeDataset } from '../src/geo.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dataDir = resolve('public/data');
const read = (name) => decodeDataset(JSON.parse(readFileSync(resolve(dataDir, name), 'utf8')));
const prop = (properties, ...keys) => {
  for (const key of keys) {
    const entry = Object.entries(properties || {}).find(([name]) => name.toLowerCase() === key.toLowerCase());
    if (entry && entry[1] != null && entry[1] !== '' && entry[1] !== '-99') return String(entry[1]);
  }
  return null;
};

const countries = read('ne_10m_admin_0_countries_dissolved.topo.json');
const provinces = read('ne_10m_admin_1_states_provinces_sharp.topo.json');
const reference = JSON.parse(readFileSync(resolve('data/source/ne_110m_admin_0_countries.geojson'), 'utf8'));
const lakes = read('ne_10m_lakes_ranked.topo.json');

const pointsIn = (features) => features.reduce((total, feature) => {
  const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  return total + polygons.reduce((n, polygon) => n + polygon.reduce((m, ring) => m + ring.length, 0), 0);
}, 0);

assert.ok(provinces.features.length >= 4500, 'province dataset should contain worldwide admin-1 detail');
const provincePoints = pointsIn(provinces.features);
const countryPoints = pointsIn(countries.features);
assert.ok(provincePoints > 700000,
  `province outlines should stay detailed; got ${provincePoints} points`);

// The country view is dissolved from the same admin-1 arcs, so it must carry
// real 10m coastlines. The 110m outline it replaced had 10,654 points for the
// entire world, which is what made Greece four blobs and the Aegean empty.
assert.ok(countryPoints > 400000,
  `country outlines should carry 10m coastlines; got ${countryPoints} points`);
const greece = countries.features.find((f) => prop(f.properties, 'ISO_A3') === 'GRC');
assert.ok(greece.geometry.coordinates.length >= 60,
  `Greece should keep its islands; got ${greece.geometry.coordinates.length} polygons`);

// Every code the 110m reference set knows must survive the dissolve, or a
// saved document keyed by ISO_A3 would silently stop matching.
const dissolved = new Set(countries.features.map((f) => prop(f.properties, 'ISO_A3')));
const missingCountries = reference.features
  .map((feature) => prop(feature.properties, 'ISO_A3', 'ADM0_A3', 'SOV_A3'))
  .filter((code) => code && !dissolved.has(code));
assert.deepEqual(missingCountries, [], 'the dissolved country view must retain every 110m country');

// Microstates that 110m omits entirely are the clearest sign the dissolve is
// working from 10m sources.
for (const code of ['VAT', 'MLT', 'SGP', 'BHR', 'MDV', 'AND', 'LIE', 'SMR', 'MCO']) {
  assert.ok(dissolved.has(code), `${code} should appear in the 10m-derived country view`);
}

const provinceCodes = new Set(provinces.features.map((f) => prop(f.properties, 'adm0_a3')).filter(Boolean));
assert.deepEqual([...dissolved].filter((code) => !provinceCodes.has(code)), [],
  'every country must be dissolved from provinces that are themselves in the province view');

// Natural Earth's admin-1 layer uses its own codes for three territories.
for (const alias of ['SDS', 'SAH', 'PSX']) {
  assert.ok(!provinceCodes.has(alias) && !dissolved.has(alias),
    `${alias} should be normalized to its ISO 3166-1 alpha-3 code`);
}

assert.ok(lakes.features.length >= 1000,
  'lake layer should carry the full Natural Earth lake set, not just the largest few');
assert.deepEqual(lakes.features.map((feature) => feature.properties.rank),
  Array.from({ length: lakes.features.length }, (_, index) => index + 1), 'lake ranks should be contiguous');
assert.ok(lakes.features.filter((feature) => feature.properties.name).length > 500,
  'most lakes should still carry a name for the tooltip');
for (let index = 0; index < lakes.features.length; index += 1) {
  const area = lakes.features[index].properties.area_sqkm;
  assert.ok(Number.isFinite(area) && area > 0, 'each lake should have a positive approximate area');
  if (index) assert.ok(area <= lakes.features[index - 1].properties.area_sqkm,
    'lake area should descend with rank');
}

// Natural Earth v5 ships a de facto view that attributes Crimea and Sevastopol
// to Russia, in the admin-1 attributes and as a piece of Russia's country
// outline. prepare-geography.mjs corrects both to the internationally
// recognised position; regenerating the data must not quietly undo it.
const ringContains = (ring, x, y) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const countryAt = (lng, lat) => countries.features.find((feature) => {
  const polygons = feature.geometry.type === 'Polygon'
    ? [feature.geometry.coordinates]
    : feature.geometry.coordinates;
  return polygons.some((polygon) => ringContains(polygon[0], lng, lat)
    && !polygon.slice(1).some((hole) => ringContains(hole, lng, lat)));
});

for (const [lng, lat, label] of [[34.0, 45.3, 'central Crimea'], [33.6, 44.6, 'Sevastopol'], [35.8, 45.2, 'Kerch peninsula']]) {
  assert.equal(prop(countryAt(lng, lat)?.properties, 'NAME', 'ADMIN'), 'Ukraine',
    `${label} should sit inside Ukraine's country outline`);
}
assert.equal(prop(countryAt(37.5, 45.3)?.properties, 'NAME', 'ADMIN'), 'Russia',
  'Krasnodar Krai, across the Kerch Strait, should still be Russia');

const crimeanProvinces = provinces.features.filter((feature) =>
  ['Crimea', 'Sevastopol'].includes(prop(feature.properties, 'name')));
assert.equal(crimeanProvinces.length, 2, 'Crimea and Sevastopol should both be present as provinces');
for (const feature of crimeanProvinces) {
  assert.equal(prop(feature.properties, 'admin'), 'Ukraine',
    `${prop(feature.properties, 'name')} should be attributed to Ukraine`);
  assert.equal(prop(feature.properties, 'adm0_a3'), 'UKR',
    `${prop(feature.properties, 'name')} should carry the UKR country code`);
  // the region panel prints adm1_code beside the ISO code
  assert.ok(!String(prop(feature.properties, 'adm1_code')).startsWith('RUS-'),
    `${prop(feature.properties, 'name')} should not still show a RUS- region code`);
}

// Country and province outlines are dissolved from one shared topology, so a
// coastal province edge and its country's coast must be the very same vertices.
// If they ever diverge the two views show different coastlines at the same zoom.
const coastKey = (features) => {
  const seen = new Set();
  for (const feature of features) {
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    for (const polygon of polygons) for (const point of polygon[0]) seen.add(`${point[0]},${point[1]}`);
  }
  return seen;
};
const provinceVertices = coastKey(provinces.features);
const strays = [...coastKey(countries.features)].filter((point) => !provinceVertices.has(point));
assert.deepEqual(strays.slice(0, 5), [],
  `${strays.length} country outline vertices do not exist in the province view`);

// Value labels are placed at labelPoint(), which takes the centroid of the
// largest single polygon rather than the spherical centroid of the whole
// feature — otherwise Alaska drags the United States' label into the Pacific.
const { labelPoint } = await import('../src/geo.js');
const insideFeature = (feature, [lng, lat]) => {
  const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  return polygons.some((polygon) => ringContains(polygon[0], lng, lat)
    && !polygon.slice(1).some((hole) => ringContains(hole, lng, lat)));
};
const labelChecks = [
  ['USA', [-125, -66], [24, 50]],
  ['RUS', [30, 180], [41, 78]],
  ['FRA', [-5, 10], [41, 52]],
  ['IDN', [95, 142], [-11, 6]],
  ['CHL', [-76, -66], [-56, -17]],
  ['NOR', [4, 32], [57, 72]]
];
for (const [code, [west, east], [south, north]] of labelChecks) {
  const feature = countries.features.find((f) => prop(f.properties, 'ISO_A3') === code);
  const point = labelPoint(feature);
  assert.ok(point && point[0] >= west && point[0] <= east && point[1] >= south && point[1] <= north,
    `${code} label point ${JSON.stringify(point)} should sit within the mainland's own bounds`);
  assert.ok(insideFeature(feature, point), `${code} label point should land on ${code}, not offshore`);
}

console.log(`geography tests passed: ${countries.features.length} dissolved countries`
  + ` (${countryPoints} outline points), ${provinces.features.length} provinces`
  + ` (${provincePoints} outline points), ${lakes.features.length} lakes,`
  + ' Crimea and Sevastopol attributed to Ukraine');
