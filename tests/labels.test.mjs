// Guards the numbers drawn over the map — `src/labels.js`.
//
// The regression this exists for: a GIF export read its labels back off the
// live overlay. The 2D fast path never advances the on-screen year (it renders
// from cached geometry), so every frame of an exported animation carried the
// numbers of whichever year the user happened to be looking at, while the
// colours moved underneath them. Both steps are pure now, and the export asks
// for a specific frame.

import assert from 'node:assert/strict';
import { frameLabels, placeLabels, LABEL_LIMIT } from '../src/labels.js';
import { timelineFrame } from '../src/timeline.js';

// --- fixtures -----------------------------------------------------------------
// `frameLabels` only ever asks a region for its key and its point, so a plain
// object stands in for the Natural Earth feature the app passes.
const regions = [
  { key: 'USA', at: [-98, 39] },
  { key: 'CAN', at: [-106, 56] },
  { key: 'BRA', at: [-53, -10] }
];
const pointFor = (region) => region.at;

const timeline = {
  label: 'Population',
  years: ['2019', '2020', '2021'],
  values: {
    USA: { 2019: '328300000', 2020: '331500000', 2021: '332000000' },
    CAN: { 2019: '37600000', 2020: '38000000', 2021: '38200000' },
    BRA: { 2019: '211000000', 2020: '212600000', 2021: '214300000' }
  },
  series: {}, secondsPerFrame: 1, lockScale: true, showValues: true, compactValues: true
};
const choropleth = { field: 'Population', prefixes: {} };

// --- one frame's numbers are that frame's numbers ------------------------------
const textAt = (index, options = {}) => Object.fromEntries(
  frameLabels(timelineFrame({}, timeline, index), choropleth, regions, { pointFor, ...options })
    .map((l) => [l.key, l.text])
);

assert.deepEqual(textAt(0), { USA: '328.3M', CAN: '37.6M', BRA: '211M' });
assert.deepEqual(textAt(1), { USA: '331.5M', CAN: '38M', BRA: '212.6M' });
assert.deepEqual(textAt(2), { USA: '332M', CAN: '38.2M', BRA: '214.3M' });

// Every year reads differently from every other, which is the property an
// exported animation depends on: colours and numbers advance together.
const perYear = timeline.years.map((_, i) => JSON.stringify(textAt(i)));
assert.equal(new Set(perYear).size, timeline.years.length,
  'each frame must produce its own labels, not a repeat of the frame before');

// --- presentation ---------------------------------------------------------------
assert.equal(textAt(0, { compact: false }).USA, '328,300,000', 'unshortened numbers are grouped in full');
assert.equal(
  frameLabels(timelineFrame({}, timeline, 0), { field: 'Population', prefixes: { Population: '$' } }, regions, { pointFor })
    .find((l) => l.key === 'USA').text,
  '$328.3M',
  "the field's unit travels with its label"
);
assert.deepEqual(frameLabels(timelineFrame({}, timeline, 0), { field: 'Nothing', prefixes: {} }, regions, { pointFor }), [],
  'a field no region carries produces no labels');
assert.deepEqual(frameLabels({}, choropleth, [], { pointFor }), [], 'no regions, no labels');

// Largest first, so the greedy de-clutter below keeps the significant numbers.
const ordered = frameLabels(timelineFrame({}, timeline, 0), choropleth, regions, { pointFor });
assert.deepEqual(ordered.map((l) => l.key), ['USA', 'BRA', 'CAN']);
assert.deepEqual([ordered[0].lng, ordered[0].lat], [-98, 39], 'a label carries its own point');

// The cap keeps a province-scale dataset from becoming an unreadable stack.
const many = Array.from({ length: LABEL_LIMIT + 50 }, (_, i) => ({ key: `R${i}`, at: [i % 180, 0] }));
const manyData = Object.fromEntries(many.map((r, i) => [r.key, { fields: [{ k: 'Population', v: String(i + 1) }] }]));
const capped = frameLabels(manyData, choropleth, many, { pointFor });
assert.equal(capped.length, LABEL_LIMIT, 'the label count is capped');
assert.equal(capped[0].key, `R${many.length - 1}`, 'the largest values win the cap');

// --- placement ------------------------------------------------------------------
const box = { w: 40, h: 16 };
const measure = () => box;
const project = (lng, lat) => [lng, lat];

// Three well-separated labels all survive, and keep their screen positions.
const spread = [
  { key: 'a', text: '1', lng: 100, lat: 100 },
  { key: 'b', text: '2', lng: 300, lat: 100 },
  { key: 'c', text: '3', lng: 100, lat: 300 }
];
const placed = placeLabels(spread, { project, width: 500, height: 500, measure });
assert.equal(placed.length, 3);
assert.deepEqual(placed.map((p) => p.index), [0, 1, 2], 'survivors carry their index in the input');
assert.deepEqual([placed[0].x, placed[0].y], [100, 100]);

// A collision drops the later — which is the smaller value — and keeps the first.
const stacked = [
  { key: 'big', text: '9', lng: 100, lat: 100 },
  { key: 'small', text: '8', lng: 110, lat: 102 }
];
const survivors = placeLabels(stacked, { project, width: 500, height: 500, measure });
assert.deepEqual(survivors.map((p) => p.key), ['big'], 'the larger value wins a collision');

// Buckets are 64px, so a wide box has to be compared against a neighbour more
// than one cell away or two long numbers would be allowed to overlap.
const wide = placeLabels(
  [{ key: 'a', text: '1', lng: 100, lat: 100 }, { key: 'b', text: '2', lng: 190, lat: 100 }],
  { project, width: 500, height: 500, measure: () => ({ w: 120, h: 16 }) }
);
assert.deepEqual(wide.map((p) => p.key), ['a'], 'a box wider than one cell still collides');

// Off-screen and unprojectable labels are dropped rather than drawn at an edge.
assert.deepEqual(
  placeLabels([{ key: 'off', text: '1', lng: 900, lat: 100 }], { project, width: 500, height: 500, measure }),
  [], 'a label past the viewport is dropped');
assert.deepEqual(
  placeLabels([{ key: 'back', text: '1', lng: 0, lat: 0 }],
    { project: () => null, width: 500, height: 500, measure }),
  [], 'a point the projection cannot place — the far side of the globe — is dropped');

console.log(`label tests passed: ${timeline.years.length} frames each render their own numbers, cap ${LABEL_LIMIT}`);
