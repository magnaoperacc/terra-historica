import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeDataset, toRegions } from '../src/geo.js';
import { buildMatcher, csvToData, csvToTimeline } from '../src/parsers.js';
import { COUNTRY_ALIASES } from '../src/regionNames.js';
import { defaultChoropleth, suggestScale } from '../src/choropleth.js';
import { atlasDocument } from '../src/worldBank.js';

const load = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url)));
const countries = toRegions(decodeDataset(load('public/data/ne_10m_admin_0_countries_dissolved.topo.json')), 'countries');
const provinces = toRegions(decodeDataset(load('public/data/ne_10m_admin_1_states_provinces_sharp.topo.json')), 'provinces');

{
  const match = buildMatcher(countries);
  const expected = {
    'United States': 'USA', US: 'USA', 'U.S.': 'USA', UK: 'GBR', Britain: 'GBR', 'Czech Republic': 'CZE', 'Ivory Coast': 'CIV',
    'DR Congo': 'COD', 'Democratic Republic of the Congo': 'COD', Congo: 'COG', Burma: 'MMR', Türkiye: 'TUR', Turkey: 'TUR',
    Swaziland: 'SWZ', UAE: 'ARE', Holland: 'NLD', Bosnia: 'BIH', 'Bosnia & Herzegovina': 'BIH', Macedonia: 'MKD', FR: 'FRA', NO: 'NOR',
    'The Gambia': 'GMB', 'St. Lucia': 'LCA', 'Cote d’Ivoire': 'CIV', 'South Sudan': 'SSD', 'Hong Kong': 'HKG', TW: 'TWN', 'Vatican City': 'VAT'
  };
  for (const [name, key] of Object.entries(expected)) assert.equal(match(name), key, name);
  assert.equal(match('Korea'), null, 'a name that could mean two countries is reported, not guessed');
  assert.equal(match('Atlantis'), null); assert.equal(match(''), null);
  for (const region of countries) assert.equal(match(region.name), region.key, region.name);
  const known = new Set(countries.map((region) => region.key));
  for (const key of COUNTRY_ALIASES.keys()) assert(known.has(key), `${key} is not on the map`);
  assert.equal(new Set([...COUNTRY_ALIASES.values()].map((entry) => entry.code)).size, COUNTRY_ALIASES.size, 'two-letter codes are unique');
  for (const entry of load('data/identity/world-bank-natural-earth-v1.json').entries) {
    assert.equal(match(entry.worldBankName), entry.regionKey, entry.worldBankName);
    assert.equal(match(entry.worldBankIso2), entry.regionKey, entry.worldBankIso2);
  }
  console.log('PASS country names, World Bank spellings and two-letter codes');
}
{
  const us = provinces.filter((region) => region.country === 'USA');
  const names = csvToData(`state,v\n${us.map((region) => `${region.name},1`).join('\n')}`, provinces);
  assert.deepEqual(new Set(Object.keys(names.patch)), new Set(us.map((region) => region.key)), 'Florida is not Uruguay');
  assert.deepEqual(names.missed, []);
  const postal = us.map((region) => region.iso.slice(3));
  assert.deepEqual(new Set(Object.keys(csvToData(`state,v\n${postal.map((code) => `${code},1`).join('\n')}`, provinces).patch)), new Set(us.map((region) => region.key)));
  assert.equal(csvToTimeline('state,2020,2021\nFlorida,1,2\nTexas,1,2\nOhio,1,2', provinces).matched, 3);
  assert.deepEqual(csvToData('state,v\nFlorida,1', provinces).missed, ['Florida'], 'no other rows to decide between two Floridas');
  assert.equal(csvToData('state,v\nBavaria,1', provinces).matched, 1, 'English subdivision names');
  // Country codes pasted while subdivisions are showing are not US states.
  assert.deepEqual(csvToData('c,v\nCA,1\nFR,1\nDE,1\nES,1\nIN,1\nJP,1', provinces).patch, {});
  console.log('PASS subdivision names shared by two countries follow the rest of the file');
}
{
  assert.equal(suggestScale([4.2, 5, 6, 7, 8, 9, 9.9, 12]), 'linear');
  assert.equal(suggestScale([1, 2, 2, 3, 3, 4, 5, 900]), 'log');
  assert.equal(suggestScale([0, 2, 2, 3, 3, 4, 5, 900]), 'linear', 'zero has no logarithm');
  assert.equal(suggestScale([1, 900]), 'linear', 'too few values to call skewed');
  const data = Object.fromEntries([1, 2, 2, 3, 3, 4, 5, 900].map((v, i) => [`R${i}`, { fields: [{ k: 'v', v: String(v) }] }]));
  assert.equal(defaultChoropleth(data).scale, 'log');
  assert.equal(defaultChoropleth(data, { field: 'v', scale: 'quantile' }).scale, 'quantile', 'a chosen scale is kept');
  const snapshot = load('public/data/world-bank/wdi-snapshot.json');
  const scale = (a) => atlasDocument(snapshot, { a, b: '', mode: 'single', op: 'ratio' }).choropleth.scale;
  assert.equal(scale('NY.GDP.PCAP.CD'), 'log'); assert.equal(scale('SP.POP.TOTL'), 'log'); assert.equal(scale('SP.DYN.LE00.IN'), 'linear');
  console.log('PASS default color scale follows how spread out the values are');
}
