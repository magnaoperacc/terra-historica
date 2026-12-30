import { decodeDataset } from '../src/geo.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  FOCUS_DIM, boxBounds, boxContains, boxOutline, boxRing, dimBorderColor, dimOutsideFocus, featureCenter,
  featureRadius, fitTransform, focusBounds, focusCamera, focusFor, focusForBox, focusMembership,
  framePoints, globeBox, isBoxFocus, normalizeBox, normalizeFocus, projectedBounds, resolveFocus, screenBox
} from '../src/focus.js';
import { PROJECTIONS } from '../src/mapProjections.js';
import { geoOrthographic, geoPath } from 'd3-geo';
import { mixColor, parseColor, PALETTES, getMapPalette } from '../src/palette.js';
import { labelPoint, rewindFeature, toRegions } from '../src/geo.js';
import { buildColorModel } from '../src/choropleth.js';

const read = (name) => decodeDataset(JSON.parse(readFileSync(resolve('public/data', name), 'utf8')));
const countries = toRegions(read('ne_10m_admin_0_countries_dissolved.topo.json'), 'countries');
const byKey = new Map(countries.map((r) => [r.key, r]));
const region = (key) => byKey.get(key);

// --- colour arithmetic ---------------------------------------------------------
// Fills reach the dimmer as hex from manual colours and the palette, and as
// `rgb(...)` from every d3 ramp, so both have to round-trip.
assert.deepEqual(parseColor('#12508f'), [0x12, 0x50, 0x8f]);
assert.deepEqual(parseColor('#abc'), [0xaa, 0xbb, 0xcc]);
assert.deepEqual(parseColor('rgb(20, 40, 60)'), [20, 40, 60]);
assert.deepEqual(parseColor('rgba(20,40,60,0.5)'), [20, 40, 60]);
assert.equal(parseColor('chartreuse'), null, 'unknown formats report themselves rather than guessing');
assert.equal(mixColor('#ffffff', '#000000', 0.5), '#808080');
assert.equal(mixColor('#ffffff', '#000000', 0), '#ffffff');
assert.equal(mixColor('#ffffff', '#000000', 1), '#000000');
assert.equal(mixColor('chartreuse', '#000000', 0.5), 'chartreuse', 'an unparseable colour is never rewritten');

// --- the focus record ----------------------------------------------------------
assert.equal(normalizeFocus(null), null);
assert.equal(normalizeFocus({}), null, 'a record without a key is not a focus');
assert.equal(normalizeFocus({ key: '   ' }), null);
assert.deepEqual(normalizeFocus('BRA'), { kind: 'region', key: 'BRA', detail: null, name: '' },
  'a bare key still loads, so a hand-edited JSON import works');
assert.deepEqual(normalizeFocus({ key: 'BRA', detail: 'countries', name: 'Brazil' }),
  { kind: 'region', key: 'BRA', detail: 'countries', name: 'Brazil' },
  'a focus written before drawn areas existed reads back as a region focus');
assert.equal(normalizeFocus({ key: 'BRA', detail: 'moon' }).detail, null,
  'an unknown detail level is dropped rather than trusted');
assert.deepEqual(focusFor(region('BRA'), 'countries'),
  { kind: 'region', key: 'BRA', detail: 'countries', name: 'Brazil' });
assert.equal(focusFor(null, 'countries'), null);

// A focus keeps its record while the other detail level is on screen, so
// switching back restores the highlight instead of losing it.
const brazil = normalizeFocus({ key: 'BRA', detail: 'countries', name: 'Brazil' });
assert.equal(resolveFocus(brazil, byKey, 'countries')?.key, 'BRA');
assert.equal(resolveFocus(brazil, byKey, 'provinces'), null, 'a country key must not resolve against subdivisions');
assert.equal(resolveFocus(normalizeFocus('BRA'), byKey, 'provinces')?.key, 'BRA',
  'a focus with no recorded detail level is matched wherever its key exists');
assert.equal(resolveFocus(normalizeFocus({ key: 'nowhere' }), byKey, 'countries'), null);

// --- drawn areas ---------------------------------------------------------------
assert.equal(normalizeBox({ west: 0, south: 0, east: 10, north: 0 }), null, 'a zero-height box is not an area');
assert.equal(normalizeBox({ west: 'x', south: 0, east: 10, north: 5 }), null);
assert.deepEqual(normalizeBox({ west: -10, south: 60, east: 30, north: 35 }),
  { west: -10, south: 35, east: 30, north: 60 }, 'latitudes are ordered, longitudes are not');

const europe = focusForBox({ west: -10, south: 35, east: 30, north: 60 });
assert.ok(isBoxFocus(europe));
assert.ok(boxContains(europe, 2.3, 48.8), 'Paris is inside a box drawn over Europe');
assert.ok(!boxContains(europe, -74, 40.7), 'New York is not');
assert.ok(!boxContains(europe, 2.3, 12), 'nor is a point south of it');
assert.equal(resolveFocus(europe, byKey, 'countries'), null, 'a drawn area resolves to no region');

// Longitude is kept as drawn so a box may run east across the antimeridian.
const pacific = focusForBox({ west: 170, south: -20, east: -170, north: -10 });
assert.ok(boxContains(pacific, 179, -15) && boxContains(pacific, -179, -15),
  'a box drawn across the antimeridian contains both sides of it');
assert.ok(!boxContains(pacific, 0, -15), 'and not the far side of the planet');
assert.ok(Math.abs(boxBounds(pacific).east - boxBounds(pacific).west - 20) < 1e-9,
  'its framing width is 20 degrees, not 340');
assert.ok(boxRing(pacific).every(([lng]) => lng >= -180 && lng <= 180), 'its outline stays in range');
assert.ok(boxRing(europe).length > 8, 'the outline is sampled, not four corners');

// Membership: a region focus is one key, a drawn area is whatever it covers.
const point = (r) => [r.feature ? 0 : 0, 0];
assert.ok(focusMembership(focusFor(region('BRA'), 'countries'), countries, point)('BRA'));
assert.ok(!focusMembership(focusFor(region('BRA'), 'countries'), countries, point)('FRA'));
const inEurope = focusMembership(europe, countries, (r) => labelPoint(r.feature));
assert.ok(inEurope('FRA') && inEurope('ESP'), 'countries inside a drawn area are in focus');
assert.ok(!inEurope('BRA') && !inEurope('AUS'), 'countries outside it are not');
assert.equal(focusMembership(null, countries, point), null, 'no focus, no membership test');

// A drawn area frames itself, through the same camera the regions use.
const boxCamera = focusCamera(boxBounds(europe));
assert.ok(Math.abs(boxCamera.lng - 10) < 1e-6 && Math.abs(boxCamera.lat - 47.5) < 1e-6,
  'the camera centres on the drawn area');
assert.ok(boxCamera.altitude >= 0.26 && boxCamera.altitude <= 2.5);

// --- dimming -------------------------------------------------------------------
const palette = getMapPalette('light');
const model = buildColorModel(
  { BRA: { fields: [{ k: 'GDP', v: '2100' }] }, FRA: { fields: [{ k: 'GDP', v: '3000' }] }, USA: { color: '#e63946' } },
  { field: 'GDP', kind: 'numeric', ramp: 'blues', scale: 'linear' },
  palette
);
const dimmed = dimOutsideFocus(model.color, (key) => key === 'BRA', palette);

assert.equal(dimmed('BRA'), model.color('BRA'), 'the focused region keeps the colour the data gave it');
assert.notEqual(dimmed('FRA'), model.color('FRA'), 'everything else recedes');
assert.equal(dimmed('FRA'), mixColor(model.color('FRA'), palette.focusDim, FOCUS_DIM));
assert.equal(dimmed('USA'), mixColor('#e63946', palette.focusDim, FOCUS_DIM),
  'a manual override is dimmed as a colour, not replaced by one');
assert.equal(dimOutsideFocus(model.color, null, palette), model.color,
  'with no focus the colour function is passed through untouched, not re-wrapped');
// A drawn area dims by membership rather than by key, through the same wrapper.
const boxDimmed = dimOutsideFocus(model.color, (key) => ['BRA', 'FRA'].includes(key), palette);
assert.equal(boxDimmed('FRA'), model.color('FRA'), 'everything inside a drawn area keeps its colour');
assert.notEqual(boxDimmed('USA'), model.color('USA'), 'everything outside it recedes');

// Focusing must never change which region is which colour, only how far back
// the others sit — so the ordering the ramp produced has to survive.
const order = ['BRA', 'FRA'].map((k) => parseColor(model.color(k))[2]);
const dimOrder = ['BRA', 'FRA'].map((k) => parseColor(dimmed(k))[2]);
assert.ok((order[0] < order[1]) === (dimOrder[0] < dimOrder[1]), 'the ramp’s ordering is preserved');

// Dimming is measurable in both themes, and always towards that theme's neutral.
for (const theme of ['light', 'dark']) {
  const pal = getMapPalette(theme);
  const before = parseColor(pal.land);
  const after = parseColor(mixColor(pal.land, pal.focusDim, FOCUS_DIM));
  const target = parseColor(pal.focusDim);
  for (let c = 0; c < 3; c++) {
    assert.ok(Math.abs(after[c] - target[c]) <= Math.abs(before[c] - target[c]),
      `${theme}: dimming moves land towards the neutral`);
  }
  assert.notEqual(dimBorderColor(pal, true), pal.border, `${theme}: borders recede with the fills`);
  assert.equal(dimBorderColor(pal, false), pal.border, `${theme}: borders are untouched with no focus`);
  for (const role of ['focusDim', 'focusStroke', 'focusHalo']) {
    assert.ok(parseColor(PALETTES[theme][role]), `${theme} palette defines ${role}`);
  }
}

// --- framing -------------------------------------------------------------------
// A feature that wraps the antimeridian must be centred inside itself, not on
// the opposite side of the planet.
// Wound the way `toRegions` winds every real feature: d3-geo reads rings
// spherically, and a backwards one claims the whole planet.
const dateline = rewindFeature({
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: [[[170, -1], [180, -1], [-175, -1], [-175, 1], [170, 1], [170, -1]]] }
});
const datelineCenter = featureCenter(dateline);
assert.ok(datelineCenter.lng > 170 || datelineCenter.lng < -170,
  `a dateline-crossing feature centres on the shape, not opposite it (got ${datelineCenter.lng})`);
assert.ok(featureRadius(dateline) < 0.3, 'and it is measured as the small shape it is, not as half the world');

// The same, on real geography: Fiji straddles the antimeridian.
const fiji = countries.find((r) => r.name === 'Fiji');
if (fiji) {
  const c = featureCenter(fiji.feature);
  assert.ok(c.lng > 160 || c.lng < -160, `Fiji centres near the antimeridian (got ${c.lng})`);
}
assert.ok(Math.abs(featureCenter(region('BRA').feature).lng + 51) < 3, 'Brazil centres over Brazil');

// Framing must ignore an outlying territory that would otherwise drag the box
// across an ocean, while keeping pieces that genuinely belong to the shape.
const outliers = [
  ['France', [-6, 11], 'French Guiana and Réunion must not frame metropolitan France'],
  ['Chile', [-82, -65], 'Easter Island must not frame mainland Chile'],
  ['Ecuador', [-82, -74], 'the Galápagos must not frame mainland Ecuador'],
  ['Portugal', [-11, -5], 'the Azores and Madeira must not frame mainland Portugal']
];
for (const [name, [west, east], why] of outliers) {
  const target = countries.find((r) => r.name === name);
  if (!target) continue;
  const box = focusBounds(target.feature);
  assert.ok(box.west > west && box.east < east, `${why} (got ${box.west.toFixed(1)}..${box.east.toFixed(1)})`);
  assert.ok(box.pieces < box.of, `${name}: some pieces are deliberately left out of the frame`);
}
for (const name of ['Indonesia', 'Japan', 'Brazil']) {
  const target = countries.find((r) => r.name === name);
  if (!target) continue;
  const box = focusBounds(target.feature);
  assert.equal(box.pieces, box.of, `${name}: a contiguous shape keeps all of its pieces`);
}

// The framing box is sampled along its edges, and projected point by point —
// handing d3-geo a ring instead would report the whole map whenever the ring
// happened to be wound the other way.
const brazilBox = focusBounds(region('BRA').feature);
assert.ok(framePoints(brazilBox).length > 12, 'the box is sampled along its edges, not just cornered');
const projected = projectedBounds(brazilBox, ([lng, lat]) => [lng * 2, lat * -2]);
assert.ok(Math.abs(projected[0][0] - brazilBox.west * 2) < 1e-9, 'projected bounds track the projection');
assert.ok(projected[1][0] - projected[0][0] < 100, 'and cover the framing box, not the planet');
assert.equal(projectedBounds(brazilBox, () => null), null, 'a projection that clips everything reports nothing');
assert.equal(focusBounds({ type: 'Feature', geometry: null }), null);
assert.equal(framePoints(null), null);

// Bigger areas need the camera further out; every result stays outside the
// atmosphere shell and inside globe.gl's whole-world view.
const cameras = ['BRA', 'RUS', 'LUX', 'USA'].map((k) => region(k) && focusCamera(region(k).feature)).filter(Boolean);
for (const camera of cameras) {
  assert.ok(Number.isFinite(camera.lat) && Number.isFinite(camera.lng), 'a camera has real coordinates');
  assert.ok(camera.altitude >= 0.26 && camera.altitude <= 2.5, `altitude ${camera.altitude} stays in range`);
}
assert.ok(featureRadius(region('RUS').feature) > featureRadius(region('BRA').feature),
  'Russia subtends more of the sphere than Brazil');
assert.ok(focusCamera(region('RUS').feature).altitude > focusCamera(region('BRA').feature).altitude,
  'a larger area is framed from further out');

// --- 2D fit --------------------------------------------------------------------
// 100 x 50 of projected space inside an 800 x 500 viewport: width allows 8x,
// height allows 10x, so width is the binding axis.
const fit = fitTransform([[100, 100], [200, 150]], 800, 500);
assert.ok(Math.abs(fit.k - 0.7 * (800 / 100)) < 1e-9, 'the tighter axis decides the scale');
assert.ok(Math.abs((fit.k * 150 + fit.x) - 400) < 1e-9, 'the feature ends up horizontally centred');
assert.ok(Math.abs((fit.k * 125 + fit.y) - 250) < 1e-9, 'and vertically centred');
assert.equal(fitTransform([[Infinity, Infinity], [-Infinity, -Infinity]], 800, 500), null,
  'a feature the projection clips away leaves the view alone');
assert.equal(fitTransform(null, 800, 500), null);
assert.equal(fitTransform([[0, 0], [10, 10]], 0, 0), null);
assert.ok(fitTransform([[0, 0], [1e-9, 1e-9]], 800, 500).k <= 40, 'a degenerate feature cannot zoom past the limit');
assert.ok(fitTransform([[0, 0], [10000, 10000]], 800, 500).k >= 0.8, 'nor zoom out past it');

// --- share payload -------------------------------------------------------------
// Focus and the current year travel with a link; both are absent from payloads
// written before they existed, and must decode as "no focus, first year".
const { encodeState, decodeState } = await import('../src/share.js');
const state = {
  data: { BRA: { fields: [{ k: 'GDP', v: '1' }] } },
  timeline: {
    label: 'GDP', years: ['1975', '1976', '1977'], values: { BRA: { 1976: '2' } },
    secondsPerFrame: 1, lockScale: true, showValues: false, compactValues: true
  },
  frameIndex: 2,
  choropleth: { field: 'GDP' },
  projection: 'naturalEarth', theme: 'light', themePreference: 'light',
  layers: { rivers: false, lakes: true, graticule: false },
  mapColors: { water: null, land: null, border: null },
  detail: 'countries', view: 'map', autoRotate: false, rotateSpeed: 'normal',
  focus: { kind: 'region', key: 'BRA', detail: 'countries', name: 'Brazil' }
};
const round = await decodeState(await encodeState(state, { viewOnly: true }));
assert.equal(round.v, 1, 'adding fields must not bump the payload version');
assert.deepEqual(round.focus, state.focus, 'the focus survives a link round trip');
assert.equal(round.frameIndex, 2, 'so does the year the sharer was looking at');
assert.equal(round.viewOnly, true);
assert.equal(round.timeline.years.length, 3, 'a view-only link carries the whole timeline, not one frame');

// A drawn area survives the same trip.
const drawn = await decodeState(await encodeState({ ...state, focus: europe }));
assert.deepEqual(normalizeFocus(drawn.focus), europe, 'a drawn area survives a link round trip');

const legacy = await decodeState(await encodeState({ ...state, focus: null, frameIndex: 0 }));
assert.equal(legacy.focus, undefined, 'no focus means no key in the payload at all');
assert.equal(legacy.frameIndex, undefined);
assert.equal(normalizeFocus(legacy.focus), null, 'and an older link decodes to no focus');

// --- number prefix -------------------------------------------------------------
const { withPrefix, prefixFor } = await import('../src/choropleth.js');
assert.equal(withPrefix('1.2T', '$'), '$1.2T');
assert.equal(withPrefix('-4.5', '$'), '$-4.5');
assert.equal(withPrefix('1.2T', ''), '1.2T', 'no unit, no change');
assert.equal(withPrefix('18.4%', '$'), '18.4%', 'a value that already carries a unit is left alone');
assert.equal(withPrefix('High', '$'), 'High', 'and so is a category');

// Units are per field, so switching the displayed measure does not carry the
// dollar sign from GDP onto a population count.
const prefixes = { prefixes: { GDP: '$' } };
assert.equal(prefixFor(prefixes, 'GDP'), '$');
assert.equal(prefixFor(prefixes, 'Population'), '');
assert.equal(prefixFor({}, 'GDP'), '');
assert.equal(prefixFor(null, 'GDP'), '');

// --- multiple series -----------------------------------------------------------
const { normalizeTimeline, activateSeries, putSeries } = await import('../src/store.js');
const single = normalizeTimeline({ label: 'GDP', years: ['1990', '1991'], values: { BRA: { 1990: '5' } } });
assert.deepEqual(Object.keys(single.series), ['GDP'],
  'a timeline saved before multiple series existed adopts itself as the first one');
const both = putSeries(single, 'Population', ['1990', '1991'], { BRA: { 1990: '150' } });
assert.deepEqual(Object.keys(both.series).sort(), ['GDP', 'Population']);
assert.equal(both.label, 'Population', 'importing a second series shows it');
assert.equal(both.values.BRA['1990'], '150');
const back = activateSeries(both, 'GDP');
assert.equal(back.label, 'GDP');
assert.equal(back.values.BRA['1990'], '5', 'switching back restores the first series intact');
assert.deepEqual(Object.keys(back.series).sort(), ['GDP', 'Population'], 'and keeps both available');
assert.equal(activateSeries(both, 'nothing'), both, 'switching to a series that is not there is a no-op');
// The active series stays duplicated at the top level, which is what keeps
// older readers — and every existing consumer — working unchanged.
assert.deepEqual(back.years, single.years);


// --- the on-map field switch ----------------------------------------------------
const { switchableFields, hasTimeline: hasTL } = await import('../src/timeline.js');
const twoFields = [
  { field: 'GDP', kind: 'numeric', coverage: 4 },
  { field: 'Area', kind: 'numeric', coverage: 4 }
];
const emptyTimeline = { label: 'Value', years: [], values: {}, series: {} };
const loadedTimeline = { label: 'Value', years: ['2000'], values: { BRA: { 2000: '1' } }, series: {} };

assert.equal(switchableFields([], emptyTimeline).length, 0, 'no fields, nothing to switch');
assert.equal(switchableFields([twoFields[0]], emptyTimeline).length, 0,
  'a single field is not a choice, so the switch stays hidden');
assert.equal(switchableFields(twoFields, emptyTimeline).length, 2,
  'two ordinary fields are exactly what the switch is for');
assert.equal(switchableFields(twoFields, loadedTimeline).length, 0,
  'a loaded timeline owns the measure; the switch must not offer it a second time');
assert.equal(switchableFields([{ field: 'Empty', coverage: 0 }, ...twoFields], emptyTimeline).length, 2,
  'a field no region carries is not offered');
assert.equal(switchableFields([{ field: '', coverage: 9 }, ...twoFields], emptyTimeline).length, 2,
  'and neither is an unnamed one — this is where a stray "Value" came from');
assert.ok(!hasTL(emptyTimeline) && hasTL(loadedTimeline));

// --- withholding the timeline controls from a view-only link --------------------
const timedState = {
  ...state,
  focus: null,
  timeline: { label: 'GDP', years: ['2000', '2001'], values: { BRA: { 2000: '1' } }, series: {},
    secondsPerFrame: 1, lockScale: true, showValues: false, compactValues: true }
};
const interactive = await decodeState(await encodeState(timedState, { viewOnly: true }));
assert.equal(interactive.staticTimeline, undefined,
  'interactive is the default, so nothing is written and older readers are unaffected');
const frozen = await decodeState(await encodeState(timedState, { viewOnly: true, interactiveTimeline: false }));
assert.equal(frozen.staticTimeline, true, 'withholding the controls is what gets recorded');
assert.equal(frozen.timeline.years.length, 2,
  'the whole series still travels — only the controls are withheld, not the data');
assert.equal(frozen.v, 1, 'and the payload version is unchanged');

// --- the landing page's land outline --------------------------------------------
const heroLand = JSON.parse(readFileSync(resolve('src/site/hero-land.json'), 'utf8'));
assert.equal(heroLand.type, 'MultiPolygon');
assert.ok(heroLand.coordinates.length > 20, 'the hero globe has continents to draw');
const heroBytes = JSON.stringify(heroLand).length;
assert.ok(heroBytes < 80 * 1024,
  `the landing page's land stays small (${(heroBytes / 1024).toFixed(1)} KB) — it ships in the bundle`);
for (const [ring] of heroLand.coordinates) {
  assert.ok(ring.length > 3, 'every landmass is a real ring');
  for (const [lng, lat] of ring) {
    assert.ok(lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90, 'and stays on the planet');
  }
}


// --- rotation: a rate, migrated from the old boolean pair -----------------------
const { normalizeRotation, DEFAULT_RPM } = await import('../src/store.js');
assert.equal(normalizeRotation(null), 0);
assert.equal(normalizeRotation({}), 0, 'nothing stored means a still globe');
assert.equal(normalizeRotation({ autoRotate: false, rotateSpeed: 'fast' }), 0,
  'a project saved with rotation off stays off, whatever speed it remembered');
assert.equal(normalizeRotation({ autoRotate: true }), DEFAULT_RPM,
  'and one saved with it on keeps the default rate');
assert.equal(normalizeRotation({ autoRotate: true, rotateSpeed: 'slow' }), 0.25);
assert.equal(normalizeRotation({ autoRotate: true, rotateSpeed: 'fast' }), 1.6);
assert.equal(normalizeRotation({ rotationsPerMinute: 4 }), 4, 'the numeric field wins when present');
assert.equal(normalizeRotation({ rotationsPerMinute: 0, autoRotate: true }), 0,
  'an explicit zero is a choice, not a missing value');
assert.equal(normalizeRotation({ rotationsPerMinute: -3 }), 0, 'negative rates are clamped');
assert.equal(normalizeRotation({ rotationsPerMinute: 1e6 }), 60, 'and absurd ones are too');
assert.equal(normalizeRotation({ rotationsPerMinute: 'fast' }), 0, 'a non-number falls back to still');

// A link carries the rate, and still says something an older build understands.
const spinning = await decodeState(await encodeState({ ...state, focus: null, rotationsPerMinute: 2 }));
assert.equal(spinning.rotationsPerMinute, 2);
assert.equal(spinning.autoRotate, true, 'older builds still see a spinning globe');
assert.equal(spinning.rotateSpeed, 'fast');
assert.equal(normalizeRotation(spinning), 2, 'and this build reads the exact rate back');
const still = await decodeState(await encodeState({ ...state, focus: null, rotationsPerMinute: 0 }));
assert.equal(still.rotationsPerMinute, undefined, 'a still globe writes nothing at all');
assert.equal(still.autoRotate, undefined);
assert.equal(normalizeRotation(still), 0);

// --- a drawn rectangle, read back through the projection ----------------------
// Inverses do not fail outside the globe's outline, they return some other
// place. A drag over North America begun on the background beside a Van der
// Grinten globe used to come back as a box from Ireland to Korea.
const mapAt = (id, w = 1900, h = 1100) => {
  const p = PROJECTIONS[id].make();
  p.fitExtent([[10, 10], [w - 10, h - 10]], { type: 'Sphere' });
  return p;
};
{
  // The reported drag: this scale and offset reproduce the screenshot.
  const p = PROJECTIONS.vanDerGrinten.make().scale(1541.2 / Math.PI).translate([1535.9, 1107.4]);
  const [lng] = p.invert([135, 83]);
  assert.ok(lng > 100, 'the corner off the globe inverts to somewhere in Asia');
  const box = focusForBox(screenBox(p, [135, 83], [1354, 1056]));
  for (const [name, at] of Object.entries({
    Anchorage: [-149.9, 61.2], Honolulu: [-157.8, 21.3], Chicago: [-87.6, 41.9], Nuuk: [-51.7, 64.2], Panama: [-79.5, 9]
  })) assert.ok(boxContains(box, ...at), `${name} is inside the area drawn around it`);
  for (const [name, at] of Object.entries({ Paris: [2.3, 48.8], Amman: [35.9, 31.9], Seoul: [127, 37.5], Hanoi: [105.8, 21] })) {
    assert.ok(!boxContains(box, ...at), `${name} is not`);
  }
}
for (const id of Object.keys(PROJECTIONS)) {
  const p = mapAt(id);
  const [[x0, y0], [x1, y1]] = geoPath(p).bounds({ type: 'Sphere' });
  const mid = (y0 + y1) / 2;
  // Any two opposite corners describe the same rectangle, and everything seen
  // under it is in the box, wherever on the map it is drawn.
  for (const [a, b] of [
    [[x0 - 5, y0 - 5], [(x0 + x1) / 2, mid]],
    [[(x0 + x1) / 2, mid], [x1 + 5, y1 + 5]],
    [[x0 + (x1 - x0) * 0.6, y0 + (y1 - y0) * 0.2], [x0 + (x1 - x0) * 0.8, mid]]
  ]) {
    const box = screenBox(p, a, b);
    assert.deepEqual(screenBox(p, [b[0], a[1]], [a[0], b[1]]), box, `${id}: drag direction does not matter`);
    for (let lng = -177.5; lng < 180; lng += 5) for (let lat = -77.5; lat < 80; lat += 5) {
      const [x, y] = p([lng, lat]);
      const margin = 3; // clear of the edge, where sampling decides
      if (x > a[0] + margin && x < b[0] - margin && y > a[1] + margin && y < b[1] - margin) {
        assert.ok(boxContains(normalizeBox(box), lng, lat), `${id}: ${lng},${lat} was drawn around`);
      }
    }
  }
  const west = screenBox(p, [x0 - 5, y0 - 5], [(x0 + x1) / 2, y1 + 5]);
  assert.ok(west.west < -179.9 && Math.abs(west.east) < 0.5, `${id}: the left half of the map is the western hemisphere`);
  const all = normalizeBox(screenBox(p, [x0 - 5, y0 - 5], [x1 + 5, y1 + 5]));
  assert.ok(boxContains(all, 179, 0) && boxContains(all, -179, 0) && boxContains(all, 0, 0), `${id}: the whole map is the whole world`);
  assert.equal(screenBox(p, [x0 - 60, y0 - 60], [x0 - 20, y0 - 20]), null, `${id}: background alone is not an area`);
}
{
  // Outlined as a polygon, this ring's spherical inside is the rest of the
  // planet, and the globe's own limb was stroked along with the box.
  const p = mapAt('vanDerGrinten');
  const [[, ], [x1]] = geoPath(p).bounds({ type: 'Sphere' });
  const [[, ], [right]] = geoPath(p).bounds(boxOutline(focusForBox({ west: -20, south: 6, east: 60, north: 50 })));
  assert.ok(right < x1 - 100, 'a drawn area outlines only itself');
}

// --- drawing on the globe --------------------------------------------------------
{
  // The globe as a camera over [lng, lat] sees it, 300 px in radius around 0, 0.
  const over = (lng, lat) => {
    const p = geoOrthographic().rotate([-lng, -lat]).translate([0, 0]).scale(300);
    return (x, y) => (Math.hypot(x, y) < 300 ? p.invert([x, y]) : null);
  };
  const draw = (camera, a, b) => focusForBox(globeBox(over(...camera), a, b));
  const has = (box, inside, outside, label) => {
    for (const at of inside) assert.ok(boxContains(box, ...at), `${label}: ${at} is inside ${box.name}`);
    for (const at of outside) assert.ok(!boxContains(box, ...at), `${label}: ${at} is outside ${box.name}`);
  };
  const europeDrawn = draw([15, 50], [-110, -100], [110, 90]);
  has(europeDrawn, [[2.3, 48.8], [12.5, 41.9], [18, 59.3], [-3.7, 40.4]], [[-74, 40.7], [-51.7, 64.2], [77, 28.6], [15, 0]], 'Europe');
  assert.deepEqual(draw([15, 50], [110, 90], [-110, -100]), europeDrawn, 'drag direction does not matter');

  const pacificDrawn = draw([180, 0], [-100, -80], [100, 80]);
  assert.ok(pacificDrawn.east < pacificDrawn.west, 'an area may lie across the antimeridian');
  const line = boxOutline(pacificDrawn).coordinates;
  assert.ok(line.every(([lng], i) => !i || Math.abs(lng - line[i - 1][0]) < 10), 'and its outline never jumps round the planet');
  has(pacificDrawn, [[178, -12], [-172, 13]], [[0, 0], [139, 35], [-122, 37]], 'Pacific');

  for (const sign of [1, -1]) {
    const cap = draw([30, sign * 80], [-120, -120], [120, 120]);
    has(cap, [[0, sign * 85], [179, sign * 80], [-90, sign * 75]], [[0, sign * 40], [0, sign * -80]], 'around a pole');
    assert.equal(boxBounds(cap).lat, sign * 90, 'a cap is framed on its pole');
    assert.equal(boxOutline(cap).type, 'MultiLineString', 'and has no sides to outline');
  }
  // Reaching past the pole without being drawn around it goes up to the pole.
  const america = draw([-100, 50], [-150, -230], [150, 100]);
  has(america, [[-100, 40], [-100, 89]], [[80, 60], [2.3, 48.8]], 'North America and the pole');

  has(draw([0, 0], [-400, -400], [400, 400]), [[0, 0], [80, 0], [-80, 0]], [[180, 0], [120, 0]], 'the whole visible side');
  has(draw([0, 0], [250, -40], [500, 40]), [[70, 0]], [[0, 0], [40, 0], [120, 0]], 'over the edge of the globe');
  assert.equal(globeBox(over(0, 0), [400, 400], [500, 500]), null, 'background alone is not an area');
}

console.log(`focus tests passed: ${countries.length} country keys, ${cameras.length} camera fits, ` +
  'drawn areas, dimming, prefixes, field switching, static-timeline shares, hero land, rotation migration');
