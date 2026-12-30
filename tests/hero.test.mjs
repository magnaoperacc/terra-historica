// Guards the landing page's turning globe — `src/site/hero.js`.
//
// Two regressions live here.
//
// The rotation clock never advanced. Its first frame treated the elapsed time
// as zero, which is below the 30 fps floor, so it returned *without* claiming
// the clock — and every frame after it measured zero from the same never-set
// start. The globe sat perfectly still.
//
// The rim was `geoCircle().radius(90).center([0, 0])`: the great circle 90°
// from the origin rather than from the camera. With the globe tilted 18° the
// two differ by that much, so the brightest, thickest line on the page was not
// the sphere's edge at all but a ring cutting across its face — one latitude
// apparently singled out for no reason.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { geoArea, geoPath } from 'd3-geo';
import { createAtlas } from '../src/atlas/frames.js';
import { atlasStyle } from '../src/atlas/model.js';
import { DEMO_VIEW } from '../src/site/demo.js';
import {
  HERO_SIZE, HERO_SPHERE, SPIN, createHeroBorders, createSpin, heroGraticule, heroPaths, heroPolityPaths, heroProjection
} from '../src/site/hero.js';

const CENTRE = HERO_SIZE / 2;
const RADIUS = HERO_SIZE / 2 - 2;
const points = (d) => {
  const n = d.match(/-?\d+(\.\d+)?/g).map(Number);
  const out = [];
  for (let i = 0; i + 1 < n.length; i += 2) out.push([n[i], n[i + 1]]);
  return out;
};

// --- the rim is the projection's own horizon ----------------------------------
for (const rotation of [0, 37, 90, 180, 271, 359]) {
  const path = geoPath(heroProjection(rotation));
  const drawn = points(path(HERO_SPHERE));
  assert.ok(drawn.length > 20, `rotation ${rotation}: the rim is drawn`);
  for (const [x, y] of drawn) {
    const r = Math.hypot(x - CENTRE, y - CENTRE);
    assert.ok(Math.abs(r - RADIUS) < 0.5,
      `rotation ${rotation}: every rim point sits on the sphere's edge (${r.toFixed(1)} vs ${RADIUS})`);
  }
}

// --- the graticule singles nothing out ----------------------------------------
const parallels = heroGraticule.coordinates.filter((line) => line.every(([, lat]) => lat === line[0][1]));
const meridians = heroGraticule.coordinates.filter((line) => line.every(([lng]) => lng === line[0][0]));
assert.equal(meridians.length, 24, 'a meridian every 15°, and the antimeridian only once');
assert.equal(parallels.length, 11, 'parallels every 15°, poles excluded');
assert.equal(new Set(meridians.map((line) => line[0][0])).size, meridians.length,
  'no meridian is stroked twice on top of itself');
for (const line of meridians) {
  assert.deepEqual([line[0][1], line[line.length - 1][1]], [-90, 90],
    'every meridian runs pole to pole — a shared stopping parallel is what draws a false ring');
}

// --- the paths a frame actually renders ---------------------------------------
const land = JSON.parse(readFileSync(resolve('src/site/hero-land.json'), 'utf8'));
const still = heroPaths(land, 0);
const turned = heroPaths(land, 90);
for (const key of ['land', 'graticule', 'rim']) assert.ok(still[key].length, `${key} draws something`);
assert.notEqual(still.land, turned.land, 'turning the globe redraws the land');
assert.notEqual(still.graticule, turned.graticule, 'turning the globe redraws the graticule');

// --- the borders it plays -------------------------------------------------------
const file = readFileSync(resolve('src/site/hero-borders.json'), 'utf8');
assert.ok(file.length < 450e3, 'the hero borders stay small');
const heroBorders = createHeroBorders(JSON.parse(file));
const { topology: previewTopology, meta: previewMeta } = JSON.parse(readFileSync(resolve('public/data/atlas/preview.json'), 'utf8'));
assert.deepEqual(heroBorders.years, Object.keys(previewMeta.years).map(Number), 'the hero plays the same years as the demo below it');
const previewAtlas = createAtlas(previewTopology, previewMeta);
for (const year of heroBorders.years) {
  const { polities } = heroBorders.at(year);
  const wanted = new Set(previewAtlas.frame(year).regions.map((r) => atlasStyle(r, DEMO_VIEW, 'light').color));
  for (const p of polities) {
    assert.ok(wanted.has(p.light), `${year}: colors match the app's; run npm run prepare:hero`);
    assert.ok(geoArea(p.geometry) < 2 * Math.PI, `${year}: no outline is wound inside out`);
  }
  assert.ok(new Set(polities.map((p) => p.light)).size > polities.length * 0.9, `${year}: polities have colors of their own`);
}
const drawn = (year, rotation) => heroPolityPaths(heroBorders.at(year), rotation, 'light');
assert.notEqual(drawn(1900, 0).borders, drawn(2000, 0).borders, 'the borders change');
assert.ok(drawn(1900, 0).fills.length < heroBorders.at(1900).polities.length, 'the far side is not drawn');

// --- the rotation clock ---------------------------------------------------------
const spin = createSpin();
assert.equal(spin.step(1000), 0, 'the first frame claims the clock and turns nothing');
assert.equal(spin.step(1010), 0, 'a frame inside the 30 fps floor is skipped');
const first = spin.step(1050);
assert.ok(first > 0, 'the globe turns — the regression is a clock that never advanced');
assert.ok(Math.abs(first - SPIN.idle * 0.05) < 0.05, `an idle frame turns about ${SPIN.idle}°/s`);

// A skipped frame does not consume the interval: the time it covered is still
// there for the frame that does land.
const paced = createSpin();
paced.step(0);
for (let i = 1; i <= 3; i++) assert.equal(paced.step(i * 10), 0);
assert.ok(paced.step(40) > 0, 'the time a skipped frame covered still counts');

// Hovering eases up rather than jumping, and letting go eases back down.
const eased = createSpin();
let now = 0;
const advance = (frames, engaged) => {
  const rates = [];
  for (let i = 0; i < frames; i++) { now += 50; eased.step(now, engaged); rates.push(eased.speed); }
  return rates;
};
eased.step(now);
const up = advance(60, true);
assert.ok(up[0] > SPIN.idle && up[0] < SPIN.idle + 2, 'the first hovered frame is a nudge, not a jump cut');
for (let i = 1; i < up.length; i++) assert.ok(up[i] > up[i - 1], 'the rate climbs smoothly while hovered');
assert.ok(eased.speed > SPIN.hover * 0.95, `hovering reaches about ${SPIN.hover}°/s`);
const down = advance(120, false);
for (let i = 1; i < down.length; i++) assert.ok(down[i] < down[i - 1], 'and eases back down when the pointer leaves');
assert.ok(Math.abs(eased.speed - SPIN.idle) < 0.5, 'settling back on the idle rate');

// A tab that was away must not be integrated as one enormous jump.
const gap = createSpin();
gap.step(0);
assert.ok(gap.step(30000) <= SPIN.idle * SPIN.maxStep + 1e-9, 'a long gap is clamped to one step');
gap.reset();
assert.equal(gap.step(60000), 0, 'reset makes the next frame a fresh start');

// --- the easter egg: a held pointer winds the globe up --------------------------
const wound = createSpin();
let clock = 0;
const hold = (seconds, pointed) => {
  for (let i = 0; i < seconds * 20; i++) { clock += 50; wound.step(clock, pointed, pointed); }
};
wound.step(clock);
hold(10, true);
const atTen = wound.speed;
assert.ok(atTen > SPIN.hover, 'holding the pointer winds it past the ordinary hover rate');
hold(10, true);
assert.ok(wound.speed > atTen + 10, 'and it keeps speeding up');
hold(100, true);
assert.ok(wound.speed <= SPIN.maxSpeed && wound.speed > SPIN.maxSpeed * 0.99, 'until it reaches the top speed');
// Above half a 15° meridian gap per frame the graticule appears to run backwards.
assert.ok(SPIN.maxSpeed * SPIN.minInterval < 7.5, 'the top speed never strobes into reverse');
clock += 50;
const full = wound.speed;
wound.step(clock, false, false);
assert.ok(wound.speed < full && wound.speed > full * 0.8, 'letting go slows it smoothly, not in one jump');
hold(10, false);
assert.ok(Math.abs(wound.speed - SPIN.idle) < 0.5, 'back to the idle rate');

// Keyboard focus gets the hover response, but resting focus is not a held cursor.
const focused = createSpin();
for (let t = 0; t <= 20000; t += 50) focused.step(t, true, false);
assert.ok(focused.speed <= SPIN.hover, 'focus alone never winds it past the hover rate');

console.log('hero tests passed: rim on the limb at 6 rotations, 24 meridians / 11 parallels, clock advances and eases, a held pointer winds it up');
