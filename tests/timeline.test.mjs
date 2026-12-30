import { decodeDataset } from '../src/geo.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildMatcher, codesTemplateCSV, csvToData, csvToTimeline, isTimelineCSV, parseCSV, timelineTemplateCSV
} from '../src/parsers.js';
import { clampIndex, coverageAt, hasTimeline, timelineExtent, timelineFrame, yearAt } from '../src/timeline.js';
import { toRegions } from '../src/geo.js';
import { buildColorModel } from '../src/choropleth.js';

const read = (name) => decodeDataset(JSON.parse(readFileSync(resolve('public/data', name), 'utf8')));
const palette = { land: '#dddddd', noData: '#eeeeee', water: '#ffffff', border: '#000000' };

// --- format detection ---------------------------------------------------------
const wide = 'Population,2019,2020,2021\nUSA,328.3,331.5,332.0\nCanada,37.6,38.0,38.2\n';
const tall = 'region,Population,GDP\nUSA,331.5,27.4T\nCAN,38.0,2.1T\n';
assert.ok(isTimelineCSV(wide), 'a header row of years is a timeline CSV');
assert.ok(!isTimelineCSV(tall), 'ordinary field CSVs must not be mistaken for timelines');
assert.ok(!isTimelineCSV('code,2020\nUSA,1\n'), 'a single year column is not a timeline');

// --- parsing ------------------------------------------------------------------
const countries = toRegions(read('ne_10m_admin_0_countries_dissolved.topo.json'), 'countries');
const provinces = toRegions(read('ne_10m_admin_1_states_provinces_sharp.topo.json'), 'provinces');

const parsed = csvToTimeline(wide, countries);
assert.equal(parsed.label, 'Population', 'the top-left cell names the series');
assert.deepEqual(parsed.years, ['2019', '2020', '2021']);
assert.equal(parsed.matched, 2, 'rows match on code or on name');
assert.equal(parsed.values.USA['2020'], '331.5');
for (const generic of ['code', 'Country Code', 'Region name', 'ISO3', 'Country Name', '']) {
  assert.equal(csvToTimeline(`${generic},2019,2020\nUSA,1,2\n`, countries).label, 'Value',
    `a row-identifying header (${generic || 'blank'}) must not become the legend's title`);
}
assert.equal(csvToTimeline('GDP (current US$),2019,2020\nUSA,1,2\n', countries).label, 'GDP (current US$)',
  'a real series name is kept verbatim');
assert.throws(() => csvToTimeline('code,name\nUSA,United States\n', countries), /two year columns/);

// --- folding one year into ordinary region data -------------------------------
const timeline = { label: 'Population', years: parsed.years, values: parsed.values, secondsPerFrame: 1, lockScale: true };
assert.ok(hasTimeline(timeline));
assert.equal(yearAt(timeline, 2), '2021');
assert.equal(clampIndex(timeline, 99), 2, 'the index never leaves the loaded range');
assert.equal(coverageAt(timeline, 0), 2);

const frame = timelineFrame({ USA: { color: '#ff0000', fields: [{ k: 'Capital', v: 'DC' }] } }, timeline, 1);
assert.equal(frame.USA.color, '#ff0000', 'a manual color override survives the fold');
assert.deepEqual(frame.USA.fields, [{ k: 'Capital', v: 'DC' }, { k: 'Population', v: '331.5' }]);
assert.equal(frame.CAN.fields[0].v, '38.0');
assert.equal(timelineFrame({ USA: { fields: [{ k: 'Population', v: 'stale' }] } }, timeline, 1).USA.fields.length, 1,
  'the timeline replaces a same-named manual field rather than duplicating it');

const extent = timelineExtent(timeline);
assert.deepEqual([extent.min, extent.max], [37.6, 332], 'the extent spans every year, not just one');

// A locked scale must make colour a function of the value alone. Without it the
// domain is refitted per frame and an unchanged region drifts between frames.
const swings = {
  label: 'Value',
  years: ['2000', '2001'],
  values: {
    AAA: { '2000': '50', '2001': '50' },     // never moves
    BBB: { '2000': '0', '2001': '0' },       // holds the floor
    CCC: { '2000': '100', '2001': '1000' }   // stretches the ceiling tenfold
  },
  secondsPerFrame: 1,
  lockScale: true
};
const base = { field: 'Value', kind: 'numeric', ramp: 'blues', scale: 'linear', reverse: false };
const colorOf = (key, index, choro) =>
  buildColorModel(timelineFrame({}, swings, index), choro, palette).color(key);

const locked = { ...base, ...timelineExtent(swings) };
assert.equal(colorOf('AAA', 0, locked), colorOf('AAA', 1, locked),
  'locked: an unchanged value keeps its colour across frames');
assert.notEqual(colorOf('CCC', 0, locked), colorOf('CCC', 1, locked),
  'locked: a changed value changes colour');

const unlocked = { ...base, min: null, max: null };
assert.notEqual(colorOf('AAA', 0, unlocked), colorOf('AAA', 1, unlocked),
  'unlocked: the per-frame domain makes an unchanged value drift — the reason locking is the default');

// --- example CSVs must import cleanly ------------------------------------------
for (const [detail, regions] of [['countries', countries], ['provinces', provinces]]) {
  const codes = codesTemplateCSV(regions, detail);
  const rows = parseCSV(codes);
  assert.equal(rows.length, regions.length + 1, `${detail}: one template row per region`);
  const match = buildMatcher(regions);
  const unmatched = rows.slice(1).map((r) => r[0]).filter((code) => !match(code));
  assert.deepEqual(unmatched, [], `${detail}: every code in the example CSV must be importable`);
  assert.equal(new Set(rows.slice(1).map((r) => r[0])).size, rows.length - 1,
    `${detail}: example codes must be unique so rows cannot silently overwrite each other`);

  const years = ['2024', '2025', '2026'];
  const stamped = timelineTemplateCSV(regions, detail, years)
    .split('\n')
    .map((line, i) => (i === 0 ? line : `${line.split(',')[0]},1,2,3`))
    .join('\n');
  assert.ok(isTimelineCSV(stamped), `${detail}: the timeline template is detected as a timeline`);
  const t = csvToTimeline(stamped, regions);
  assert.equal(t.missed.length, 0, `${detail}: no template row is left unmatched`);
  assert.equal(t.matched, regions.length, `${detail}: every region round-trips`);
  assert.deepEqual(t.years, years);
}

// The plain code template still works through the ordinary CSV importer.
const filled = codesTemplateCSV(countries, 'countries').split('\n')
  .map((line, i) => (i === 0 ? line : `${line},`.replace(/,$/, '42')))
  .join('\n');
assert.equal(csvToData(filled, countries).missed.length, 0, 'the national template imports as field data too');

console.log(`timeline tests passed: ${countries.length} national and ${provinces.length} subnational codes round-trip through both CSV templates`);
const arithmeticData = { USA: {fields:[{k:'A',v:'100'},{k:'B',v:'20'}]}, CAN:{fields:[{k:'A',v:'50'},{k:'B',v:'0'}]} };
const definitions = [{name:'Ratio',a:'A',b:'B',op:'ratio'},{name:'Difference',a:'A',b:'B',op:'difference'},{name:'Percent',a:'A',b:'B',op:'percent'}];
const calculated = timelineFrame(arithmeticData, null, 0, definitions);
assert.equal(calculated.USA.fields.find(f=>f.k==='Ratio').v,'5');
assert.equal(calculated.USA.fields.find(f=>f.k==='Difference').v,'80');
assert.equal(calculated.USA.fields.find(f=>f.k==='Percent').v,'500');
assert.equal(calculated.CAN.fields.some(f=>f.k==='Ratio'),false);
assert.equal(arithmeticData.USA.fields.length,2);
const annual={label:'A',years:['2020','2021'],values:{USA:{2020:'100',2021:'130'}}};
const delta=timelineFrame(arithmeticData,annual,1,[{name:'Change',a:'A',op:'yoy'}]);
assert.equal(delta.USA.fields.find(f=>f.k==='Change').v,'30');
assert.equal(timelineFrame(arithmeticData,annual,0,[{name:'Change',a:'A',op:'yoy'}]).USA.fields.some(f=>f.k==='Change'),false);
console.log('PASS derived ratio, difference, percentage, YoY and missing/zero handling');
