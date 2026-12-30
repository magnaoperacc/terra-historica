import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { filterOptions, placePopup, stepActive } from '../src/optionSearch.js';

const options = [
  { value: 'gdp', label: 'GDP (current US$)' },
  { value: 'pop', label: 'Population, total' },
  { value: 'pct', label: 'A as % of B', disabled: true },
  { value: 2, label: '2× — print' },
  { value: 'diff', label: 'A − B · difference' },
  { value: 'ci', label: 'Côte d’Ivoire' }
];
const found = (query) => filterOptions(options, query).map((option) => option.value);

assert.deepEqual(found('  '), options.map((option) => option.value), 'a blank search keeps every option, in order');
assert.deepEqual(found('POPUL'), ['pop'], 'case does not matter');
assert.deepEqual(found('total pop'), ['pop'], 'words match in any order');
assert.deepEqual(found('cote d\'iv'), ['ci'], 'accents and curly quotes can be typed plainly');
assert.deepEqual(found('2x'), [2], 'the multiplication sign can be typed as x');
assert.deepEqual(found('a - b'), ['diff'], 'the minus sign can be typed as a hyphen');
assert.deepEqual(found('us$'), ['gdp'], 'punctuation is searchable');
assert.deepEqual(found('zzz'), []);
console.log('PASS dropdown search matching');

assert.equal(stepActive(options, 1, 1), 3, 'arrows skip a disabled option');
assert.equal(stepActive(options, 3, -1), 1);
assert.equal(stepActive(options, 5, 1), 0, 'arrows wrap');
assert.equal(stepActive(options, 0, -1), 5);
assert.equal(stepActive(options, -1, 1), 0);
assert.equal(stepActive([], -1, 1), -1);
assert.equal(stepActive([{ disabled: true }], -1, 1), -1, 'nothing to land on');
console.log('PASS dropdown keyboard movement');

const view = { left: 0, top: 0, width: 1200, height: 800 };
const below = placePopup({ left: 100, top: 100, bottom: 130, width: 200 }, view);
assert.equal(below.top, 134);
assert.equal(below.left, 100);
const above = placePopup({ left: 1150, top: 700, bottom: 730, width: 60 }, view);
assert.equal(above.top, undefined, 'opens upward near the bottom edge');
assert.equal(above.bottomEdge, 696);
assert.ok(above.left + above.width <= 1192, 'stays inside the right edge');
// A phone with its keyboard up: only the visible part of the page may be used.
const phone = placePopup({ left: 20, top: 500, bottom: 544, width: 300 }, { left: 0, top: 120, width: 390, height: 360 });
assert.deepEqual(phone, { left: 8, width: 374, top: 128, maxHeight: 344 });
console.log('PASS dropdown placement');

// A bare <select> has no search box, so none may come back.
const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true }).filter((name) => /\.jsx?$/.test(name));
const native = files.filter((name) => /<(select|datalist)[\s>]/.test(readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/`<select>`/g, '')));
assert.deepEqual(native, [], 'use SearchSelect instead of a native <select>');
console.log(`PASS every dropdown is searchable: no native select in ${files.length} source files`);
