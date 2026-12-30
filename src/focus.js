import { geoDistance } from 'd3-geo';
import { mixColor } from './palette.js';

// ---------------------------------------------------------------------------
// Area of focus.
//
// One region — a country, a first-order subdivision, or any region of the
// active dataset — can be marked as the area under discussion. Nothing about
// the data changes: the focused region keeps whatever colour the choropleth,
// the timeline, or a manual override gives it, and everything around it is
// blended towards a neutral so the eye lands where it should.
//
// Everything here is shared by both views on purpose. `dimOutsideFocus` wraps
// the one colour function that already feeds the 2D fills, the globe's vertex
// colours, and the GIF frame renderer, so the treatment cannot drift between
// them; `focusCamera` and the `fitFeature` contract give each view the same
// framing decision expressed in its own coordinates.
// ---------------------------------------------------------------------------

const DEGREES = Math.PI / 180;

/** How far a region outside the focus is blended towards the neutral. */
export const FOCUS_DIM = 0.72;

/** The same treatment, applied to the border lines that cross the dimmed area. */
export const FOCUS_BORDER_DIM = 0.6;

/**
 * Accept a stored/shared focus in any shape this app has written.
 *
 * `detail` records the dataset the key belongs to, because a country code and a
 * subdivision code come from different files: keeping it lets the focus survive
 * a trip through the other detail level instead of being silently dropped or,
 * worse, matched against an unrelated region that happens to share a key.
 * A bare string is accepted so a hand-edited JSON import still loads.
 */
export function normalizeFocus(value) {
  if (typeof value === 'string') {
    const key = value.trim();
    return key ? { kind: 'region', key, detail: null, name: '' } : null;
  }
  if (!value || typeof value !== 'object') return null;

  if (value.kind === 'box') {
    const box = normalizeBox(value);
    return box && { kind: 'box', ...box, name: typeof value.name === 'string' ? value.name : '' };
  }
  const key = typeof value.key === 'string' ? value.key.trim() : '';
  if (!key) return null;
  return {
    // `kind` is absent from every focus written before drawn areas existed;
    // those are all regions.
    kind: 'region',
    key,
    detail: ['provinces', 'countries', 'history'].includes(value.detail) ? value.detail : null,
    name: typeof value.name === 'string' ? value.name : ''
  };
}

/** Accept a lng/lat rectangle, ordered and clamped, or null. */
export function normalizeBox(value) {
  if (!value || typeof value !== 'object') return null;
  const numbers = ['west', 'south', 'east', 'north'].map((k) => Number(value[k]));
  if (!numbers.every(Number.isFinite)) return null;
  let [west, south, east, north] = numbers;
  if (south > north) [south, north] = [north, south];
  south = Math.max(-90, Math.min(90, south));
  north = Math.max(-90, Math.min(90, north));
  // Longitude is kept as drawn rather than sorted: a box that runs east across
  // the antimeridian is a real selection, and `east < west` is how it says so.
  west = ((west + 540) % 360) - 180;
  east = ((east + 540) % 360) - 180;
  if (north - south < 1e-6) return null;
  return { west, south, east, north };
}

/** True when a lng/lat point lies inside a drawn box, antimeridian included. */
export function boxContains(box, lng, lat) {
  if (lat < box.south || lat > box.north) return false;
  const offset = ((lng - box.west + 540) % 360) - 180;
  const span = ((box.east - box.west + 540) % 360) - 180;
  const width = span < 0 ? span + 360 : span;
  const from = offset < 0 ? offset + 360 : offset;
  return from <= width;
}

/** A drawn box, described for a label. */
export function boxLabel(box) {
  const dms = (v, [pos, neg]) => `${Math.abs(v).toFixed(1)}°${v >= 0 ? pos : neg}`;
  return `${dms(box.north, ['N', 'S'])} ${dms(box.west, ['E', 'W'])} → ${dms(box.south, ['N', 'S'])} ${dms(box.east, ['E', 'W'])}`;
}

/** A focus record for one region of the named dataset. */
export function focusFor(region, detail) {
  return region ? { kind: 'region', key: region.key, detail, name: region.name } : null;
}

/** A focus record for a drawn area. */
export function focusForBox(box, name) {
  const clean = normalizeBox(box);
  return clean && { kind: 'box', ...clean, name: name || boxLabel(clean) };
}

export const isBoxFocus = (focus) => focus?.kind === 'box';

/**
 * The region a focus points at, or null when it belongs to the other detail
 * level (or to a dataset this session has not loaded). The focus itself is kept
 * either way — switching back to its own detail level restores the highlight.
 */
export function resolveFocus(focus, regionsByKey, detail) {
  if (!focus || isBoxFocus(focus)) return null;
  if (focus.detail && detail && focus.detail !== detail) return null;
  return regionsByKey.get(focus.key) || null;
}

/**
 * Which regions a focus covers, as a membership test.
 *
 * A region focus is one key. A drawn box has no key at all, so membership is
 * decided geographically — by the same representative point the value labels
 * use, which is the largest polygon's centroid rather than the spherical one,
 * so an overseas department does not drag a country into a box drawn nowhere
 * near it. The result is a Set: the dimmer asks this per region per repaint,
 * across 4,596 of them.
 */
export function focusMembership(focus, regions, pointOf) {
  if (!focus) return null;
  if (!isBoxFocus(focus)) return (key) => key === focus.key;
  const inside = new Set();
  for (const region of regions) {
    const point = pointOf(region);
    if (point && boxContains(focus, point[0], point[1])) inside.add(region.key);
  }
  return (key) => inside.has(key);
}

/**
 * Wrap a colour function so everything outside the focus recedes.
 *
 * Whatever is inside the focus — one region, or every region inside a drawn box
 * — is passed straight through, so a choropleth class, a timeline value, or a
 * manual override still decides its fill exactly as it would with no focus set.
 * Results are memoized per input colour: a repaint asks for 4,596 fills drawn
 * from a couple of hundred distinct colours.
 */
export function dimOutsideFocus(colorFor, isFocused, palette, amount = FOCUS_DIM) {
  if (!isFocused) return colorFor;
  const cache = new Map();
  return function focusedColor(key) {
    const base = colorFor(key);
    if (isFocused(key)) return base;
    let dimmed = cache.get(base);
    if (dimmed === undefined) {
      dimmed = mixColor(base, palette.focusDim, amount);
      cache.set(base, dimmed);
    }
    return dimmed;
  };
}

/** Border lines outside the focus recede with the fills they divide. */
export function dimBorderColor(palette, active) {
  return active ? mixColor(palette.border, palette.focusDim, FOCUS_BORDER_DIM) : palette.border;
}

// --- framing -----------------------------------------------------------------

const outerRings = (geometry) => {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates[0]];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.map((p) => p[0]);
  return [];
};

/** Longitude expressed relative to `origin`, in (-180, 180]. */
const relative = (lng, origin) => ((lng - origin + 540) % 360) - 180;

/**
 * One ring's size and extent, measured about its own centre.
 *
 * The centre is a circular mean rather than the midpoint of min and max
 * longitude: a ring that crosses the antimeridian has vertices at both +179 and
 * −179, and a plain midpoint puts its centre on the Greenwich meridian, half a
 * planet from the shape. Everything else — half-width and area — is then
 * measured relative to that centre, so it is wrap-free by construction.
 *
 * Area is narrowed by the cosine of the mean latitude so that pieces at
 * different latitudes compare fairly; it only has to rank them.
 */
function ringExtent(ring) {
  let x = 0, y = 0, south = Infinity, north = -Infinity;
  for (const [lng, lat] of ring) {
    x += Math.cos(lng * DEGREES);
    y += Math.sin(lng * DEGREES);
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  const center = x || y ? Math.atan2(y, x) / DEGREES : 0;
  let west = Infinity, east = -Infinity;
  let sum = 0;
  let previous = relative(ring[ring.length - 1][0], center);
  let previousLat = ring[ring.length - 1][1];
  for (const [lng, lat] of ring) {
    const local = relative(lng, center);
    if (local < west) west = local;
    if (local > east) east = local;
    sum += previous * lat - local * previousLat;
    previous = local;
    previousLat = lat;
  }
  const area = Math.abs(sum / 2) * Math.cos(((south + north) / 2) * DEGREES);
  return { area, center, west, east, south, north };
}

const gapX = (a, b) => Math.max(0, a.west - b.east, b.west - a.east);
const gapY = (a, b) => Math.max(0, a.south - b.north, b.south - a.north);

/**
 * The part of a feature worth framing.
 *
 * Natural Earth's admin-0 France is metropolitan France *and* French Guiana,
 * Réunion, Martinique and the rest; its bounding box is most of the Atlantic
 * and half the Indian Ocean, and fitting to that puts the camera nowhere near
 * France. `labelPoint` in geo.js already had to make this call for exactly the
 * same reason.
 *
 * So framing starts at the largest piece and grows: another piece joins when it
 * is within a fifth again of the gathered box's own width of it, and within the
 * same margin of its height — measured on each axis separately, because a
 * country can be long and thin, and a single combined reach would let Chile
 * annex Easter Island on the strength of how tall Chile is. The rule repeats
 * until nothing else is close enough, so an archipelago gathers itself, Alaska
 * comes along with the United States, and a department an ocean away does not.
 * Longitudes are held relative to the largest piece, so a feature that straddles
 * the antimeridian is measured across itself rather than around the planet.
 */
export function focusBounds(feature) {
  const rings = outerRings(feature?.geometry).filter((r) => r && r.length > 2);
  if (!rings.length) return null;
  const pieces = rings.map(ringExtent).sort((a, b) => b.area - a.area);
  const origin = pieces[0].center;

  // Every piece is placed in the largest piece's frame by its own centre, so a
  // shape that straddles the antimeridian is measured across itself rather than
  // the long way round the planet.
  const local = pieces.map((p) => {
    const at = relative(p.center, origin);
    return { west: at + p.west, east: at + p.east, south: p.south, north: p.north };
  });

  let box = { ...local[0] };
  const taken = new Set([0]);
  for (let changed = true; changed;) {
    changed = false;
    const reachX = Math.max(6, (box.east - box.west) * 1.2);
    const reachY = Math.max(6, (box.north - box.south) * 1.2);
    for (let i = 1; i < local.length; i++) {
      if (taken.has(i)) continue;
      if (gapX(box, local[i]) > reachX || gapY(box, local[i]) > reachY) continue;
      box = {
        west: Math.min(box.west, local[i].west),
        east: Math.max(box.east, local[i].east),
        south: Math.min(box.south, local[i].south),
        north: Math.max(box.north, local[i].north)
      };
      taken.add(i);
      changed = true;
    }
  }

  const west = origin + box.west;
  return {
    west,
    east: origin + box.east,
    south: Math.max(-90, box.south),
    north: Math.min(90, box.north),
    lng: ((origin + (box.west + box.east) / 2 + 540) % 360) - 180,
    lat: (box.south + box.north) / 2,
    pieces: taken.size,
    of: local.length
  };
}

/**
 * The framing box as points along its own perimeter, for a caller to project.
 *
 * Points rather than a polygon: d3-geo reads a ring spherically, so a box
 * handed over as a `Polygon` with the wrong winding is not the box at all —
 * it is everything else on the planet, and `geoPath.bounds` duly reports the
 * whole map. Points carry no winding to get wrong.
 *
 * The edges are sampled rather than just cornered because every projection here
 * curves meridians and parallels: Natural Earth's top edge bows well above its
 * own corners. For all of them the extremes of a lng/lat rectangle lie on its
 * boundary, so the perimeter is enough.
 */
export function framePoints(box, step = 5) {
  if (!box) return null;
  const span = box.east - box.west;
  const count = Math.max(2, Math.min(180, Math.ceil(span / step)));
  const at = (i) => box.west + (span * i) / count;
  const points = [];
  for (let i = 0; i <= count; i++) {
    points.push([at(i), box.south], [at(i), box.north], [at(i), box.lat]);
  }
  points.push([box.west, box.lat], [box.east, box.lat]);
  return points;
}

/** Projected bounds of a framing box, or null when it projects to nothing. */
export function projectedBounds(box, project, step = 5) {
  const points = framePoints(box, step);
  if (!points) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const point of points) {
    const at = project([((point[0] + 540) % 360) - 180, point[1]]);
    if (!at || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) continue;
    if (at[0] < x0) x0 = at[0];
    if (at[0] > x1) x1 = at[0];
    if (at[1] < y0) y0 = at[1];
    if (at[1] > y1) y1 = at[1];
  }
  return Number.isFinite(x0) ? [[x0, y0], [x1, y1]] : null;
}

/** Degrees of longitude past which a box goes all the way round. */
const WHOLE = 359.9;

/** The framing box for a drawn area, in the shape `focusBounds` returns. */
export function boxBounds(box) {
  const span = ((box.east - box.west + 540) % 360) - 180;
  const width = span <= 0 ? span + 360 : span;
  const west = box.west;
  return {
    west,
    east: west + width,
    south: box.south,
    north: box.north,
    lng: ((west + width / 2 + 540) % 360) - 180,
    // A cap is centred on its pole, not halfway down one of its meridians.
    lat: width > WHOLE && box.north > 89.9 ? 90 : width > WHOLE && box.south < -89.9 ? -90 : (box.south + box.north) / 2,
    pieces: 1,
    of: 1
  };
}

/** The perimeter of a drawn box as a GeoJSON ring, for the outline layers. */
export function boxRing(box, step = 2, wrap = (lng) => ((lng + 540) % 360) - 180) {
  const bounds = boxBounds(box);
  const width = bounds.east - bounds.west;
  const count = Math.max(2, Math.min(360, Math.ceil(width / step)));
  const at = (i) => bounds.west + (width * i) / count;
  const ring = [];
  for (let i = 0; i <= count; i++) ring.push([wrap(at(i)), bounds.south]);
  for (let i = count; i >= 0; i--) ring.push([wrap(at(i)), bounds.north]);
  ring.push([wrap(bounds.west), bounds.south]);
  return ring;
}

/**
 * The outline of a drawn box, for a projection to stroke.
 *
 * A line, not a polygon, for the reason `framePoints` gives: d3-geo reads this
 * ring's inside as the rest of the planet, and strokes the edge of the map too.
 */
export function boxOutline(box) {
  // Longitudes run on past 180 rather than wrapping, because the globe joins
  // points as numbers: 179 to -179 would be a line round the rest of the planet.
  const ring = boxRing(box, 2, (lng) => lng);
  const { west, east } = boxBounds(box);
  if (east - west <= WHOLE) return { type: 'LineString', coordinates: ring };
  // All the way round there are no sides, only a parallel at the top and bottom.
  const half = (ring.length - 1) / 2;
  return { type: 'MultiLineString', coordinates: [ring.slice(0, half), ring.slice(half, -1)] };
}

/**
 * The lng/lat box covered by a rectangle drawn on a projected map, or null when
 * the rectangle misses the globe altogether.
 *
 * Two things make this more than inverting two corners. An inverse does not
 * fail outside the globe's outline: it answers with some unrelated place, so a
 * point only counts if projecting the answer leads back to it. And where
 * meridians curve, a rectangle's corners are not its extremes, so the whole
 * rectangle is sampled; where a sample on the globe neighbours one off it, the
 * outline between them is searched for, since that is where the extreme lies.
 */
export function screenBox(projection, [ax, ay], [bx, by], steps = 32) {
  const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx);
  const y0 = Math.min(ay, by), y1 = Math.max(ay, by);
  const locate = (x, y) => {
    const at = projection.invert?.([x, y]);
    if (!at || !(Math.abs(at[0]) <= 180) || !(Math.abs(at[1]) <= 90)) return null;
    const back = projection(at);
    return back && Math.hypot(back[0] - x, back[1] - y) < 0.5 ? at : null;
  };
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  const include = ([lng, lat]) => {
    west = Math.min(west, lng); east = Math.max(east, lng);
    south = Math.min(south, lat); north = Math.max(north, lat);
  };
  const includeOutline = (on, off) => {
    let found = null;
    for (let i = 0; i < 16; i++) {
      const middle = [(on[0] + off[0]) / 2, (on[1] + off[1]) / 2];
      const at = locate(...middle);
      if (at) { on = middle; found = at; } else off = middle;
    }
    if (found) include(found);
  };

  const grid = [];
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const point = [x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * j) / steps];
      const at = locate(...point);
      if (at) include(at);
      const here = { point, at };
      for (const other of [j && grid[grid.length - 1], i && grid[grid.length - steps - 1]]) {
        if (!other || !other.at === !at) continue;
        if (at) includeOutline(point, other.point); else includeOutline(other.point, point);
      }
      grid.push(here);
    }
  }
  if (west === Infinity) return null;
  // Just inside the antimeridian: at exactly ±180 the two sides are the same
  // number, and a box around the whole world would wrap to one of no width.
  return { west: Math.max(west, -179.999), south, east: Math.min(east, 179.999), north };
}

/**
 * The lng/lat box for a rectangle drawn on the globe, or null when it misses.
 * `locate(x, y)` gives the [lng, lat] under a screen point, or null off the globe.
 *
 * Not `screenBox`: meridians converge so fast on a sphere that a box covering
 * the whole rectangle would, for one drawn around Europe, also cover Canada.
 * The middles of the rectangle's sides decide instead, so the box is about as
 * big as what was drawn. Longitudes are measured from the rectangle's centre,
 * which is what lets it lie across the antimeridian.
 */
export function globeBox(locate, [ax, ay], [bx, by], steps = 16) {
  const x0 = Math.min(ax, bx), y0 = Math.min(ay, by);
  const dx = Math.abs(ax - bx) / steps, dy = Math.abs(ay - by) / steps;
  const hits = [];
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const at = locate(x0 + dx * i, y0 + dy * j);
      if (at) hits.push({ i, j, at });
    }
  }
  if (!hits.length) return null;

  // Only the part over the globe counts, or background would shift the middle.
  const is = hits.map((h) => h.i), js = hits.map((h) => h.j);
  const left = Math.max(0, Math.min(...is) - 1), right = Math.min(steps, Math.max(...is) + 1);
  const top = Math.max(0, Math.min(...js) - 1), bottom = Math.min(steps, Math.max(...js) + 1);
  const ci = (left + right) / 2, cj = (top + bottom) / 2;
  const far = (h) => Math.hypot(h.i - ci, h.j - cj);
  const middle = hits.reduce((best, h) => (far(h) < far(best) ? h : best));

  // A side off the globe stops at the globe's edge.
  const side = (i, j) => {
    let on = [middle.i, middle.j], off = [i, j];
    let at = locate(x0 + dx * i, y0 + dy * j);
    if (at) return at;
    at = middle.at;
    for (let n = 0; n < 14; n++) {
      const half = [(on[0] + off[0]) / 2, (on[1] + off[1]) / 2];
      const found = locate(x0 + dx * half[0], y0 + dy * half[1]);
      if (found) { on = half; at = found; } else off = half;
    }
    return at;
  };
  const sides = [side(left, cj), side(right, cj), side(ci, top), side(ci, bottom)];
  const [w, e, n, s] = sides;

  // Drawn around a pole: everything from there to the furthest side.
  const reach = Math.min(...sides.map((at) => geoDistance(middle.at, at)));
  for (const pole of [90, -90]) {
    if (geoDistance(middle.at, [0, pole]) > reach / 2) continue;
    const edge = pole > 0 ? Math.min(...sides.map((at) => at[1])) : Math.max(...sides.map((at) => at[1]));
    return { west: -179.999, east: 179.999, south: Math.min(pole, edge), north: Math.max(pole, edge) };
  }

  const from = middle.at[0];
  const across = [relative(w[0], from), relative(e[0], from)];
  // A side past the pole comes back on the far side of the globe.
  const past = (at) => Math.abs(relative(at[0], from)) > 90;
  return {
    west: from + Math.min(...across),
    east: from + Math.max(...across),
    south: past(s) && middle.at[1] < 0 ? -90 : Math.min(n[1], s[1]),
    north: past(n) && middle.at[1] > 0 ? 90 : Math.max(n[1], s[1])
  };
}

/** Centre of the framing box. */
export function featureCenter(feature) {
  const box = feature?.west === undefined ? focusBounds(feature) : feature;
  return box ? { lng: box.lng, lat: box.lat } : { lng: 0, lat: 0 };
}

/**
 * Half the angular size of the framing box, in radians, measured from its own
 * centre. Sampled from the box rather than the geometry: a country's outline
 * can be a quarter of a million points, and the box already decides framing.
 */
export function featureRadius(feature) {
  const box = feature?.west === undefined ? focusBounds(feature) : feature;
  if (!box) return 0;
  const center = [box.lng, box.lat];
  let max = 0;
  for (const lng of [box.west, (box.west + box.east) / 2, box.east]) {
    for (const lat of [box.south, (box.south + box.north) / 2, box.north]) {
      const d = geoDistance(center, [((lng + 540) % 360) - 180, lat]);
      if (d > max) max = d;
    }
  }
  return max;
}

/**
 * Where the globe camera has to sit for a feature to fill the viewport.
 *
 * With the camera `D` from the globe's centre, a surface point `θ` away from
 * the sub-camera point sits `R·sin θ` off-axis at a depth of `D − R·cos θ`, so
 * asking for it to land at `target` degrees from the centre of the frame gives
 * `D = R(cos θ + sin θ / tan target)` — and altitude is `D/R − 1`, which is the
 * unit globe.gl's `pointOfView` takes.
 *
 * The floor is not arbitrary: the atmosphere shell is drawn at 0.18 radii, and
 * a camera inside it renders the haze over the whole frame.
 */
export function focusCamera(feature, { fov = 50, fill = 0.8, min = 0.26, max = 2.5 } = {}) {
  // Accepts either a feature or an already-computed framing box, so a drawn
  // area and a region reach the camera through exactly one code path.
  const box = feature?.west === undefined ? focusBounds(feature) : feature;
  const { lng, lat } = box || { lng: 0, lat: 0 };
  const theta = Math.max(featureRadius(box), 0.001);
  const target = Math.atan(Math.tan((fov / 2) * DEGREES) * fill);
  const altitude = Math.cos(theta) + Math.sin(theta) / Math.tan(target) - 1;
  return { lng, lat, altitude: Math.max(min, Math.min(max, altitude)) };
}

/**
 * A d3-zoom transform that frames projected bounds inside a viewport.
 *
 * `padding` leaves the area some room rather than pressing it to the edges: an
 * area with no surroundings visible is not a map of anywhere, and the legend,
 * the focus chip and the timeline dock all float over the same viewport.
 *
 * Returns null when the feature projects to nothing — a region entirely behind
 * a clipped projection, for instance — so the caller leaves the view alone
 * rather than jumping somewhere meaningless.
 */
export function fitTransform(bounds, width, height, { padding = 0.7, minScale = 0.8, maxScale = 40 } = {}) {
  if (!bounds || !width || !height) return null;
  const [[x0, y0], [x1, y1]] = bounds;
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  const dx = Math.max(x1 - x0, 1e-6);
  const dy = Math.max(y1 - y0, 1e-6);
  const k = Math.max(minScale, Math.min(maxScale, padding * Math.min(width / dx, height / dy)));
  return { k, x: width / 2 - k * ((x0 + x1) / 2), y: height / 2 - k * ((y0 + y1) / 2) };
}

/**
 * Whether a flight to the focus should be animated at all.
 *
 * Reduced motion is the obvious case. The hidden-document case is the one that
 * bites in practice: neither `requestAnimationFrame` nor globe.gl's tween loop
 * runs in a backgrounded tab, so a flight started there would freeze part-way
 * and still be part-way when the user came back. Jumping straight to the
 * framing is the only answer that is correct when they look again.
 */
export function shouldAnimate() {
  if (typeof document !== 'undefined' && document.hidden) return false;
  return !(typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
}
