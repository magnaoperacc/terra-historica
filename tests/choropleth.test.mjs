import { strict as assert } from 'node:assert';
import { analyzeFields, formatCell, formatCompact, formatFull, formatNumber, parseNumeric } from '../src/choropleth.js';

const samples = new Map([
  ['$1.2T', 1.2e12],
  ['18.4%', 18.4],
  ['2,500', 2500],
  ['7.5M', 7.5e6],
  ['(3.2B)', -3.2e9]
]);
for (const [input, expected] of samples) assert.equal(parseNumeric(input), expected, input);

const data = {
  A: { fields: [{ k: 'GDP', v: '$1.2T' }, { k: 'Region', v: 'West' }, { k: 'Note', v: 'alpha' }] },
  B: { fields: [{ k: 'GDP', v: '$800B' }, { k: 'Region', v: 'West' }, { k: 'Note', v: 'beta' }] },
  C: { fields: [{ k: 'GDP', v: '$2.5T' }, { k: 'Region', v: 'East' }, { k: 'Note', v: 'gamma' }] }
};
assert.deepEqual(analyzeFields(data).map(({ field, kind }) => ({ field, kind })), [
  { field: 'GDP', kind: 'numeric' },
  { field: 'Region', kind: 'categorical' }
]);

// --- number formatting ---------------------------------------------------------
// Whole numbers are grouped wherever they are shown in full; the compact form
// is for places with no room for eighteen digits.
assert.equal(formatFull(18295019000000), '18,295,019,000,000');
assert.equal(formatFull(1234.5), '1,234.5');
assert.equal(formatFull(-9876543), '-9,876,543');
assert.equal(formatFull(NaN), '\u2014');
assert.equal(formatCompact(18295019000000), '18.3T');
assert.equal(formatCompact(1500000000), '1.5B');
assert.equal(formatCompact(999), '999');
assert.equal(formatCompact(-2500000), '-2.5M');
assert.equal(formatNumber(1234567), '1.2M');
assert.equal(formatNumber(1234567, { compact: false }), '1,234,567');

// A raw cell is only reformatted when it is a bare number. Anything carrying a
// unit is left exactly as typed, because reformatting would drop the unit and
// silently change what the value means.
assert.equal(formatCell('1684904000000'), '1,684,904,000,000');
assert.equal(formatCell('1684904000000', true), '1.7T');
for (const untouched of ['$1.2T', '18.4%', '42 million', '(3,200)', 'Coastal', '', '1,234']) {
  assert.equal(formatCell(untouched), untouched, `${untouched || 'empty'} should pass through unchanged`);
}

console.log('PASS numeric parsing, field classification, and number formatting');

// The landing-page example: sub-km² regions stay positive so its log scale
// holds, and the log scale samples the ramp rather than blending its ends.
{
  const { readFileSync } = await import('node:fs');
  const { interpolateViridis } = await import('d3-scale-chromatic');
  const { buildColorModel } = await import('../src/choropleth.js');
  const { decodeDataset, toRegions } = await import('../src/geo.js');
  const { exampleDataset, EXAMPLE_CHOROPLETH, EXAMPLE_FIELD } = await import('../src/example.js');
  const regions = toRegions(decodeDataset(JSON.parse(readFileSync('public/data/ne_10m_admin_0_countries_dissolved.topo.json', 'utf8'))), 'countries');
  const data = exampleDataset(regions);
  const values = Object.values(data).map(d => Number(d.fields[0].v));
  assert.ok(data.VAT, 'Vatican kept in the example');
  assert.ok(Math.min(...values) >= 1, 'every example value is positive');
  const model = buildColorModel(data, EXAMPLE_CHOROPLETH, { noData: '#ccc', land: '#eee' });
  assert.ok(model.legend.min > 0, 'log scale has a positive minimum');
  const { min, max } = model.legend, mid = Math.sqrt(min * max);
  const probe = { mid: { fields: [{ k: EXAMPLE_FIELD, v: String(mid) }] } };
  assert.equal(buildColorModel({ ...data, ...probe }, EXAMPLE_CHOROPLETH, { noData: '#ccc', land: '#eee' }).color('mid'), interpolateViridis(0.5), 'geometric midpoint takes the ramp midpoint');
  assert.ok(new Set(Object.keys(data).map(k => model.color(k))).size > 50, 'example shows a spread of colours');
  console.log('PASS example dataset log scale');
}
