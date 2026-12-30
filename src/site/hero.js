import { geoOrthographic, geoPath } from 'd3-geo';
import { feature, mesh } from 'topojson-client';
import { wind } from '../atlas/frames.js';

// ---------------------------------------------------------------------------
// The geometry and the clock behind the landing page's turning globe.
//
// Plain JavaScript rather than part of `HeroGlobe.jsx` so both can be stepped
// and measured from a test: the two bugs this file exists to keep fixed — a
// rotation that never advanced, and a "rim" that was really a great circle
// sweeping across the sphere's face — were both invisible to anything that only
// looked at the component's markup.
// ---------------------------------------------------------------------------

export const HERO_SIZE = 560;
export const HERO_TILT = -18;   // degrees; a globe seen slightly from above

/** The projection the hero draws through, at one rotation. */
export function heroProjection(rotation) {
  return geoOrthographic()
    .translate([HERO_SIZE / 2, HERO_SIZE / 2])
    .scale(HERO_SIZE / 2 - 2)
    .rotate([rotation, HERO_TILT]);
}

/**
 * The graticule, built by hand rather than with `geoGraticule`.
 *
 * d3's version emits *minor* lines that stop at ±80° and *major* lines that run
 * to the poles, so every minor meridian terminates on the same parallel and
 * draws a bright ring around 80° that looks like one latitude has been singled
 * out. It also closes the sphere at both -180° and +180°, stroking the
 * antimeridian twice. Neither is wanted here, and the whole thing is a dozen
 * lines to state exactly.
 */
export const heroGraticule = (() => {
  const lines = [];
  const sample = (from, to, step, at) => {
    const points = [];
    for (let v = from; v <= to + 1e-9; v += step) points.push(at(v));
    return points;
  };
  // Meridians, pole to pole. Stopping at 165 leaves the antimeridian to the
  // -180 line rather than drawing it a second time on top of itself.
  for (let lng = -180; lng < 180; lng += 15) {
    lines.push(sample(-90, 90, 3, (lat) => [lng, lat]));
  }
  // Parallels, skipping the poles, where a "circle" is a point.
  for (let lat = -75; lat <= 75; lat += 15) {
    lines.push(sample(-180, 180, 3, (lng) => [lng, lat]));
  }
  return { type: 'MultiLineString', coordinates: lines };
})();

/**
 * The rim: the projection's own horizon, taken from the sphere.
 *
 * It used to be `geoCircle().radius(90).center([0, 0])` — the great circle 90°
 * from *the origin*, not from wherever the camera is looking. With the globe
 * tilted 18° the two differ by that much, so the "rim" was a bright ring
 * cutting across the face of the sphere and reading as one latitude picked out
 * at random. A Sphere is clipped by the projection to exactly the visible limb,
 * at every rotation.
 */
export const HERO_SPHERE = { type: 'Sphere' };

/** The three path strings the hero draws, for one rotation. */
export function heroPaths(land, rotation) {
  const path = geoPath(heroProjection(rotation));
  return {
    land: path(land) || '',
    graticule: path(heroGraticule) || '',
    rim: path(HERO_SPHERE) || ''
  };
}

// --- borders by decade ------------------------------------------------------

/**
 * The years in `hero-borders.json`, ready to draw. A year's borders are the
 * arcs two shapes share, so neither the coast nor the cut at 180° is stroked.
 */
export function createHeroBorders(data) {
  const outlines = [], cache = new Map();
  const outline = (i) => (outlines[i] ||= wind(feature(data, data.shapes[i]).geometry));
  return {
    years: Object.keys(data.years).map(Number),
    at(year) {
      if (!cache.has(year)) {
        const placed = data.years[year];
        cache.set(year, {
          polities: placed.map(([shape, light, dark]) => ({ geometry: outline(shape), light, dark })),
          borders: mesh(data, { type: 'GeometryCollection', geometries: placed.map(([shape]) => data.shapes[shape]) }, (a, b) => a !== b)
        });
      }
      return cache.get(year);
    }
  };
}

/** One year's fills and border lines, for one rotation. Hidden polities are left out. */
export function heroPolityPaths({ polities, borders }, rotation, theme) {
  const path = geoPath(heroProjection(rotation)).digits(1);
  return {
    fills: polities.map((p) => ({ d: path(p.geometry), color: theme === 'dark' ? p.dark : p.light })).filter((p) => p.d),
    borders: path(borders) || ''
  };
}

// --- the rotation clock ----------------------------------------------------

export const SPIN = {
  idle: 4,            // degrees per second — one turn every 90 seconds
  hover: 26,          // fast enough to read as a response, not a spin
  // The easter egg: keep the pointer on the globe and it keeps gaining
  // speed for as long as it is held. Its size never changes.
  acceleration: 3,    // degrees per second, per second held
  // At 30 fps this is 6° a frame. Past 7.5°, half the gap between meridians,
  // the graticule would strobe and seem to turn backwards.
  maxSpeed: 180,
  ease: 0.08,         // how quickly the rate moves between the two
  // Capped at 30 fps. Every frame re-serializes two path strings of a few
  // thousand points through React, and at 60 fps that is a landing page holding
  // a core busy to animate its own background.
  minInterval: 1 / 30,
  // A tab that was away, or a frame the machine simply missed, must not be
  // integrated as one enormous jump.
  maxStep: 0.1
};

/**
 * How far the globe turns between animation frames, as a small state machine
 * rather than a closure inside an effect — so a test can step it.
 */
export function createSpin(options = {}) {
  const { idle, hover, acceleration, maxSpeed, ease, minInterval, maxStep } = { ...SPIN, ...options };
  let last = null;
  let speed = idle;
  let held = 0;       // seconds of pointing currently wound into the globe
  const maxHeld = (maxSpeed - hover) / acceleration;

  return {
    /** Current rate, degrees per second. */
    get speed() { return speed; },
    /** Drop the clock, so the next frame starts a fresh interval. */
    reset() { last = null; },
    /**
     * Advance to `now` (a `requestAnimationFrame` timestamp, in ms) and return
     * the degrees to add. Zero when the frame arrived inside the frame-rate
     * floor. `engaged` is the ordinary hover response; `pointed` is a cursor
     * actually resting on the globe, which is what winds it up.
     *
     * The first frame *claims* the clock. Leaving `last` null and calling the
     * elapsed time zero — which is what this used to do — meant every frame
     * measured zero, every frame fell under the floor, and the globe never
     * turned at all.
     */
    step(now, engaged = false, pointed = false) {
      if (last === null) last = now;
      const since = (now - last) / 1000;
      if (since < minInterval) return 0;
      last = now;
      const elapsed = Math.min(maxStep, since);
      // Unwinding eases too, so returning part-way picks up from whatever is left.
      if (pointed) held = Math.min(maxHeld, held + elapsed);
      else held *= 1 - ease;
      const target = engaged ? hover + acceleration * held : idle;
      // Eased rather than switched, so pointing at the globe reads as spinning
      // it up instead of a jump cut — and letting go eases back the same way.
      speed += (target - speed) * ease;
      return speed * elapsed;
    }
  };
}
