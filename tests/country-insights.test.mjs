import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { countryInsightIndex, countryObservation } from '../src/countryInsights.js';
const snapshot = { indicators: { metric: { code: 'metric', years: ['2020', '2021'], observations: [
  { regionKey: 'A', year: '2020', value: 10 }, { regionKey: 'B', year: '2020', value: 10 },
  { regionKey: 'C', year: '2020', value: 0 }, { regionKey: 'D', year: '2020', value: null },
  { regionKey: 'A', year: '2021', value: null }, { regionKey: 'B', year: '2021', value: 20 },
  { regionKey: 'WLD', year: '2020', value: 999, aggregate: true }
] } } };
const index = countryInsightIndex(snapshot);
assert.equal(countryInsightIndex(snapshot), index);
assert.deepEqual(countryObservation(index[0], 'A'), { values: { 2020: 10, 2021: null }, year: '2020', value: 10, rank: 1, total: 3 });
assert.equal(countryObservation(index[0], 'C').rank, 3);
assert.equal(countryObservation(index[0], 'C').value, 0);
assert.equal(countryObservation(index[0], 'missing').value, null);
assert.equal(index[0].values.WLD, undefined);
const bundle = JSON.parse(readFileSync(new URL('../public/data/countries/profiles.json', import.meta.url)));
assert.equal(Object.keys(bundle.profiles).length, 251);
assert.match(bundle.profiles.USA.exports, /\(2023\)/);
assert.equal(bundle.profiles.GEO.wikipediaTitle, 'Georgia (country)');
for (const profile of Object.values(bundle.profiles)) {
  assert(profile.description && profile.wikipediaTitle);
  assert(!/<[^>]+>/.test(profile.description + profile.exports));
  if (profile.exports) assert(profile.sourceUrl.includes(bundle.revision));
}
console.log('PASS cached country insights, same-year ties/ranks, missing/zero data, aggregate exclusion and sourced profiles');
