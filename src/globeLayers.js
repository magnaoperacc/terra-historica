// ---------------------------------------------------------------------------
// Merged globe geometry.
//
// globe.gl's polygon layer builds one THREE Group (cap mesh + side mesh +
// stroke LineSegments) per single polygon. The worldwide province dataset has
// 8,538 single polygons, i.e. ~25,600 draw calls per frame, which stalls the
// render loop completely. Everything here is merged into a handful of buffers
// instead: one mesh for land (recolored through a vertex-color attribute), one
// for lakes, and one LineSegments per line layer. Draw calls stay constant no
// matter how many regions are displayed.
// ---------------------------------------------------------------------------

import { BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial } from 'three';
import { geoDistance } from 'd3-geo';
import earcut, { flatten } from 'earcut';
import GeoJsonGeometry from 'three-geojson-geometry';

// Height of the bottom layer above the globe sphere, as a fraction of the
// radius. Everything else is stacked on rungs above it; see LAYER_STEP.
export const SURFACE_ALTITUDE = 0.004;

// One rung of the layer ladder, as a fraction of the radius: 10 m.
//
// Separation and coplanarity both fail on their own. Stacking layers far apart
// — land at 0.004, lakes at 0.005, lines at 0.0062, some 14 km between them —
// is pure parallax: an outline slides off the coast it traces by
// `height × tan(viewing angle)`, tens of kilometres at a glancing angle.
//
// But layers cannot simply be coplanar either. A flat triangle or chord
// inscribed in a sphere sags below it, differently for each layer, and the lower
// layer wins the depth test wherever it sags less — that is how land
// surfaced through Lake Superior as slivers that looked like invented islands.
// polygonOffset cannot settle it either: its units track depth-buffer
// precision, which improves as you approach, so it silently stops covering the
// gap exactly when you zoom in far enough to notice.
//
// So the order is guaranteed geometrically, with the smallest separation that
// works. Each layer above the land is cut fine enough (see DETAIL) that it sags
// at most ~5.5 m, so a 10 m step always clears the layer beneath. Borders end
// up 40 m up, which parallaxes by 40 m × tan(viewing angle) — under two pixels
// even pressed right against the surface, against the 14 km that put outlines
// visibly off the coast.
const LAYER_STEP = 1.57e-6;

export const ALT = {
  land: SURFACE_ALTITUDE,
  lake: SURFACE_ALTITUDE + LAYER_STEP,
  rivers: SURFACE_ALTITUDE + 2 * LAYER_STEP,
  graticule: SURFACE_ALTITUDE + 3 * LAYER_STEP,
  borders: SURFACE_ALTITUDE + 4 * LAYER_STEP,
  // The focus outline and the selection outline share a rung. Neither writes
  // depth, so which one wins where they overlap is settled by RENDER_ORDER
  // below, and giving the pair one rung keeps the ladder — and the sag budget
  // the geometry tests assert — exactly as it was.
  focus: SURFACE_ALTITUDE + 5 * LAYER_STEP,
  points: SURFACE_ALTITUDE + 6 * LAYER_STEP,
  selection: SURFACE_ALTITUDE + 5 * LAYER_STEP
};

// Tie-break for layers the ladder leaves ambiguous — line layers do not write
// depth, so their order among themselves is decided here.
export const RENDER_ORDER = {
  land: 0,
  // Under the lakes, so that a sea that once reached further covers today's shore.
  coast: 0.5,
  lake: 1,
  rivers: 2,
  graticule: 3,
  borders: 4,
  focus: 5,
  selection: 6
};

// How finely each layer is cut, in great-circle degrees.
//
// A layer that has to sit above another is cut fine enough that its sag stays
// under LAYER_STEP: at 0.15° a triangle or chord dips only 5.5 m below the
// sphere, so a 10 m step always clears what is beneath. The land itself is the
// bottom of the ladder and only ever sags away from everything else, so its
// interior can stay comparatively coarse.
//
// `densify` must stay below `resolution` so a contour edge is never re-split,
// which would pull a boundary off the lng/lat path it is meant to trace. Land
// contours and the border lines share `land.densify`, which is what keeps an
// outline on exactly the points its filled region is built from.
export const DETAIL = {
  land: { densify: 0.15, resolution: 1.5 },  // caps, borders and the selection outline
  lake: { densify: 0.1, resolution: 0.15 },  // sags at most 5.5 m
  overlay: { densify: 0.1 }                  // rivers and graticule: tied to no contour
};

// Worst sag of any layer that has to sit above another, in fractions of the
// radius — the figure LAYER_STEP has to clear. Exported so a test can assert
// the ladder still holds if these numbers are ever retuned.
export const WORST_SAG = (1 - Math.cos((Math.max(DETAIL.lake.resolution, DETAIL.land.densify) / 2) * Math.PI / 180));

// three-geojson-geometry interpolates anything longer than this along a great
// circle; every line is pre-densified below it so it never gets the chance.
const LINE_RESOLUTION = 5;
const MAX_SEGMENTS = 400;  // guard against absurd densification of one edge
const MAX_SUBDIVISION = 9; // and against runaway triangle splitting

const DEG = Math.PI / 180;

function polygonsOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

/**
 * Insert points between consecutive ring vertices so no segment exceeds
 * `maxDegrees` of arc. Points are placed linearly in lng/lat, which is how
 * the 2D map and Natural Earth itself read a boundary: Yukon's southern border
 * is two points on the 60th parallel and is meant to follow it. Interpolating
 * that 17°-wide span along a great circle instead bowed it 0.28° north and
 * sliced a strip off the region. Consecutive points end up close enough that
 * the arc each triangle edge actually draws tracks the lng/lat path to well
 * under a pixel.
 *
 * Neighbouring regions share border vertices and densify them identically, so
 * their caps stay seamless.
 */
function densifyRing(ring, maxDegrees) {
  const out = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i];
    const b = ring[i + 1];
    out.push(a);
    const distance = (geoDistance(a, b) * 180) / Math.PI;
    if (!(distance > maxDegrees)) continue;
    const steps = Math.min(MAX_SEGMENTS, Math.ceil(distance / maxDegrees));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  out.push(ring[ring.length - 1]);
  return out;
}

/**
 * A ring that reaches a pole or wraps the antimeridian has no usable lng/lat
 * plane: Antarctica's outer ring runs along latitude -90 for a full turn, where
 * every longitude collapses onto one point and longitudes -180 and 180 are the
 * same place, so triangles spanning them come out degenerate.
 */
function needsRotation(polygon) {
  let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lng, lat] of polygon[0]) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return maxLat >= 89 || minLat <= -89 || maxLng - minLng > 180;
}

function unitVector(lng, lat) {
  const phi = (90 - lat) * DEG;
  const theta = (90 - lng) * DEG;
  const ring = Math.sin(phi);
  return [ring * Math.cos(theta), Math.cos(phi), ring * Math.sin(theta)];
}

function toLngLat([x, y, z]) {
  return [90 - Math.atan2(z, x) / DEG, 90 - Math.acos(Math.max(-1, Math.min(1, y))) / DEG];
}

/** Rodrigues rotation carrying unit vector `from` onto unit vector `to`. */
function rotationBetween(from, to) {
  const v = [
    from[1] * to[2] - from[2] * to[1],
    from[2] * to[0] - from[0] * to[2],
    from[0] * to[1] - from[1] * to[0]
  ];
  const c = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
  if (c < -0.999999) return [[1, 0, 0], [0, -1, 0], [0, 0, -1]]; // antipodal: half turn about x
  const k = 1 / (1 + c);
  return [
    [v[0] * v[0] * k + c, v[1] * v[0] * k - v[2], v[2] * v[0] * k + v[1]],
    [v[0] * v[1] * k + v[2], v[1] * v[1] * k + c, v[2] * v[1] * k - v[0]],
    [v[0] * v[2] * k - v[1], v[1] * v[2] * k + v[0], v[2] * v[2] * k + c]
  ];
}

const applyMatrix = (m, [x, y, z]) => [
  m[0][0] * x + m[0][1] * y + m[0][2] * z,
  m[1][0] * x + m[1][1] * y + m[1][2] * z,
  m[2][0] * x + m[2][1] * y + m[2][2] * z
];
const transpose = (m) => [
  [m[0][0], m[1][0], m[2][0]],
  [m[0][1], m[1][1], m[2][1]],
  [m[0][2], m[1][2], m[2][2]]
];

/**
 * Rotation that carries a polygon's centroid to lng/lat 0,0 — far from both
 * poles and the antimeridian — so the ordinary planar triangulation applies.
 * The mesh is rotated back as its vertices are created.
 */
function framingRotation(ring) {
  let x = 0, y = 0, z = 0;
  for (const [lng, lat] of ring) {
    const v = unitVector(lng, lat);
    x += v[0]; y += v[1]; z += v[2];
  }
  const length = Math.hypot(x, y, z);
  if (!length) return null;
  return rotationBetween([x / length, y / length, z / length], unitVector(0, 0));
}

/**
 * Accumulates one feature's cap as an indexed mesh.
 *
 * Vertices are shared, and every split edge resolves to one cached midpoint, so
 * two triangles that meet along an edge reference bit-identical coordinates.
 * That is what makes the surface watertight — see refine() for why the midpoint
 * has to sit on the sphere rather than in the lng/lat plane.
 */
function createSink(radius) {
  const positions = [];
  const lngLats = [];  // where each vertex sits in the frame it was triangulated in
  const triangles = [];
  const midpoints = new Map();
  let unframe = null; // set while a rotated polygon is being triangulated

  const place = (lng, lat) => {
    let v = unitVector(lng, lat);
    if (unframe) v = applyMatrix(unframe, v);
    positions.push(v[0] * radius, v[1] * radius, v[2] * radius);
    lngLats.push(lng, lat);
    return positions.length / 3 - 1;
  };

  return {
    positions,
    triangles,
    /** Vertices arrive in the rotated frame and are placed back in the real one. */
    frame(rotation) { unframe = rotation && transpose(rotation); },
    addLngLat: place,
    /**
     * Midpoint in the lng/lat plane, created once and reused.
     *
     * It has to be the planar midpoint, not the great-circle one. earcut
     * triangulates in lng/lat, so a triangle covers the region its planar edges
     * enclose; refining towards great-circle midpoints instead converges on the
     * *spherical* triangle, which at high latitude bulges tens of kilometres
     * poleward of the planar one. That is what pushed Arctic regions out over
     * the Laptev Sea and painted open water with their colour.
     */
    midpoint(i, j) {
      const key = i < j ? i * 4294967296 + j : j * 4294967296 + i;
      const cached = midpoints.get(key);
      if (cached !== undefined) return cached;
      const index = place((lngLats[i * 2] + lngLats[j * 2]) / 2, (lngLats[i * 2 + 1] + lngLats[j * 2 + 1]) / 2);
      midpoints.set(key, index);
      return index;
    },
    chord(i, j) {
      return Math.hypot(
        positions[i * 3] - positions[j * 3],
        positions[i * 3 + 1] - positions[j * 3 + 1],
        positions[i * 3 + 2] - positions[j * 3 + 2]
      );
    },
    triangle(a, b, c) { triangles.push(a, b, c); }
  };
}

/**
 * Split a triangle until no edge is longer than maxChord.
 *
 * Two properties make the surface watertight, and both were learned the hard
 * way from thin lines of ocean showing through Greenland:
 *
 * 1. Whether an edge splits depends only on that edge's own length. Splitting
 *    all three edges whenever any one was too long let a region subdivide a
 *    border its neighbour left whole; the two surfaces then met at a step of
 *    open space you could see the ocean through. Per-edge decisions are
 *    identical from both sides, inside a region and across a shared border
 *    alike, so no T-junction can form at all.
 * 2. Because of that, the split point can be — and must be — the lng/lat
 *    midpoint (see sink.midpoint). Contour edges sit well under the threshold
 *    and are never split, so the choice only ever affects a region's own
 *    interior edges, where matching earcut's planar triangulation is what keeps
 *    the cap inside its polygon.
 */
function refine(sink, a, b, c, maxChord, depth) {
  const longAB = sink.chord(a, b) > maxChord;
  const longBC = sink.chord(b, c) > maxChord;
  const longCA = sink.chord(c, a) > maxChord;
  const count = (longAB ? 1 : 0) + (longBC ? 1 : 0) + (longCA ? 1 : 0);
  if (!count || depth >= MAX_SUBDIVISION) {
    sink.triangle(a, b, c);
    return;
  }
  const next = depth + 1;

  if (count === 3) {
    const ab = sink.midpoint(a, b);
    const bc = sink.midpoint(b, c);
    const ca = sink.midpoint(c, a);
    refine(sink, a, ab, ca, maxChord, next);
    refine(sink, ab, b, bc, maxChord, next);
    refine(sink, ca, bc, c, maxChord, next);
    refine(sink, ab, bc, ca, maxChord, next);
    return;
  }

  if (count === 1) {
    // rotate so p-q is the long edge and r the opposite corner
    const [p, q, r] = longAB ? [a, b, c] : longBC ? [b, c, a] : [c, a, b];
    const m = sink.midpoint(p, q);
    refine(sink, p, m, r, maxChord, next);
    refine(sink, m, q, r, maxChord, next);
    return;
  }

  // two long edges: rotate so p-q and q-r are the long ones
  const [p, q, r] = !longCA ? [a, b, c] : !longAB ? [b, c, a] : [c, a, b];
  const pq = sink.midpoint(p, q);
  const qr = sink.midpoint(q, r);
  refine(sink, q, qr, pq, maxChord, next);
  refine(sink, p, pq, qr, maxChord, next);
  refine(sink, p, qr, r, maxChord, next);
}

/**
 * Triangulate one polygon (outer ring plus holes) into the sink.
 *
 * three-conic-polygon-geometry — which globe.gl uses — triangulates with an
 * unconstrained Delaunay over the ring plus an interior lattice and then throws
 * away triangles whose centroid tests outside the polygon. That heuristic both
 * keeps triangles the polygon does not contain and drops ones it does, which is
 * what punched wedge-shaped holes through concave regions such as Greenland's
 * Nationalparken. earcut respects the ring exactly, so refining its output keeps
 * the coverage exact.
 */
function polygonCap(polygon, capRadius, sink, detail) {
  const rotation = needsRotation(polygon) ? framingRotation(polygon[0]) : null;
  const source = rotation
    ? polygon.map((ring) => ring.map(([lng, lat]) => toLngLat(applyMatrix(rotation, unitVector(lng, lat)))))
    : polygon;

  sink.frame(rotation);
  try {
    const rings = source.map((ring) => densifyRing(ring, detail.densify));
    const { vertices, holes } = flatten(rings);
    const indices = earcut(vertices, holes, 2);
    const contour = [];
    for (let i = 0; i < vertices.length; i += 2) contour.push(sink.addLngLat(vertices[i], vertices[i + 1]));
    const maxChord = 2 * capRadius * Math.sin((detail.resolution / 2) * DEG);
    for (let i = 0; i < indices.length; i += 3) {
      refine(sink, contour[indices[i]], contour[indices[i + 1]], contour[indices[i + 2]], maxChord, 0);
    }
  } finally {
    sink.frame(null);
  }
}

/**
 * One merged, vertex-colored surface for every feature's cap.
 * `ranges[i]` maps feature i to its slice of the color attribute. Vertices are
 * shared inside a feature but never across features, so each range stays a
 * contiguous block that one color can be written over.
 */
export function buildSurface(features, radius, altitude, detail = DETAIL.land) {
  const capRadius = radius * (1 + altitude);
  const sinks = features.map((feature) => {
    const sink = createSink(capRadius);
    for (const polygon of polygonsOf(feature.geometry)) {
      try {
        polygonCap(polygon, capRadius, sink, detail);
      } catch { /* skip rings the triangulators cannot resolve, not the layer */ }
    }
    return sink;
  });

  const vertexCount = sinks.reduce((total, sink) => total + sink.positions.length / 3, 0);
  const indexCount = sinks.reduce((total, sink) => total + sink.triangles.length, 0);
  if (!vertexCount || !indexCount) return null;

  const positions = new Float32Array(vertexCount * 3);
  const indices = vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  const ranges = new Array(features.length);
  const spans = new Array(features.length);
  let vertex = 0;
  let cursor = 0;
  sinks.forEach((sink, index) => {
    const start = vertex;
    positions.set(sink.positions, vertex * 3);
    for (let i = 0; i < sink.triangles.length; i++) indices[cursor + i] = sink.triangles[i] + start;
    spans[index] = [cursor, sink.triangles.length];
    cursor += sink.triangles.length;
    vertex += sink.positions.length / 3;
    ranges[index] = [start, vertex - start];
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(vertexCount * 3), 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return { geometry, ranges, spans, indices };
}

/**
 * Draw only some of a surface's features, without cutting any of them again.
 * `shown` says for each feature, by position, whether it is drawn.
 */
export function showFeatures({ geometry, spans, indices }, shown) {
  const kept = spans.filter((_, i) => shown(i));
  const index = new indices.constructor(kept.reduce((n, [, count]) => n + count, 0));
  let at = 0;
  for (const [start, count] of kept) { index.set(indices.subarray(start, start + count), at); at += count; }
  geometry.setIndex(new BufferAttribute(index, 1));
}

const scratchColor = new Color();

/** Rewrite the color attribute for one feature's range. */
export function paintRange(geometry, range, cssColor) {
  const attribute = geometry.getAttribute('color');
  // Color.set() already converts an sRGB CSS string into three's linear
  // working color space, which is exactly what a vertex-color attribute wants.
  scratchColor.set(cssColor);
  const [start, count] = range;
  const array = attribute.array;
  for (let i = start; i < start + count; i++) {
    array[i * 3] = scratchColor.r;
    array[i * 3 + 1] = scratchColor.g;
    array[i * 3 + 2] = scratchColor.b;
  }
}

/** Merge line geometries into one buffer, dropping any that came out empty. */
function mergeLines(parts) {
  const usable = parts.filter((g) => {
    const position = g && g.getAttribute('position');
    if (position && position.count) return true;
    g?.dispose();
    return false;
  });
  if (!usable.length) return null;

  let vertexCount = 0;
  let indexCount = 0;
  for (const g of usable) {
    vertexCount += g.getAttribute('position').count;
    indexCount += g.index ? g.index.count : g.getAttribute('position').count;
  }
  const positions = new Float32Array(vertexCount * 3);
  const indices = vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);

  let vOffset = 0;
  let iOffset = 0;
  for (const g of usable) {
    const position = g.getAttribute('position');
    positions.set(position.array.subarray(0, position.count * 3), vOffset * 3);
    if (g.index) {
      const source = g.index.array;
      for (let i = 0; i < source.length; i++) indices[iOffset + i] = source[i] + vOffset;
      iOffset += source.length;
    } else {
      for (let i = 0; i < position.count; i++) indices[iOffset + i] = vOffset + i;
      iOffset += position.count;
    }
    vOffset += position.count;
    g.dispose();
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Densify every ring or line in a geometry the same way a cap contour is
 * densified, so an outline traces exactly the points its filled region does.
 *
 * three-geojson-geometry interpolates any segment longer than its resolution
 * along a great circle. Cap contours are placed linearly in lng/lat, so a long
 * segment — Greenland's straight administrative lines, Yukon's border on the
 * 60th parallel — came out bowed on the border layer and straight on the land,
 * leaving the outline visibly off the coast. Pre-densifying below that
 * resolution leaves it nothing to interpolate.
 */
function densifyGeometry(geometry, maxDegrees) {
  const line = (coordinates) => densifyRing(coordinates, maxDegrees);
  switch (geometry.type) {
    case 'Polygon':
      return { type: 'Polygon', coordinates: geometry.coordinates.map(line) };
    case 'MultiPolygon':
      return { type: 'MultiPolygon', coordinates: geometry.coordinates.map((p) => p.map(line)) };
    case 'LineString':
      return { type: 'LineString', coordinates: line(geometry.coordinates) };
    case 'MultiLineString':
      return { type: 'MultiLineString', coordinates: geometry.coordinates.map(line) };
    default:
      return geometry;
  }
}

/** Merge polygon outlines / line features into one LineSegments geometry. */
export function buildLines(geometries, radius, altitude, densify = DETAIL.land.densify) {
  const parts = [];
  for (const geometry of geometries) {
    if (!geometry) continue;
    try {
      parts.push(new GeoJsonGeometry(
        densifyGeometry(geometry, densify), radius * (1 + altitude), LINE_RESOLUTION
      ));
    } catch { /* skip geometry types GeoJsonGeometry cannot express */ }
  }
  return mergeLines(parts);
}

/** A graticule as plain LineString geometries, ready for buildLines. */
export function graticuleGeometries(step = 15) {
  const out = [];
  for (let lng = -180; lng < 180; lng += step) {
    const coordinates = [];
    for (let lat = -80; lat <= 80; lat += 2) coordinates.push([lng, lat]);
    out.push({ type: 'LineString', coordinates });
  }
  for (let lat = -75; lat <= 75; lat += step) {
    const coordinates = [];
    for (let lng = -180; lng <= 180; lng += 2) coordinates.push([lng, lat]);
    out.push({ type: 'LineString', coordinates });
  }
  return out;
}

/** One merged point layer, with per-point pixel sizes and literal colors. */
export function buildPoints(points, radius) {
  const positions = [], colors = [], sizes = [];
  for (const point of points) {
    const lat = point.lat * Math.PI / 180, lng = point.lng * Math.PI / 180;
    const r = radius * (1 + ALT.points);
    positions.push(r * Math.cos(lat) * Math.sin(lng), r * Math.sin(lat), r * Math.cos(lat) * Math.cos(lng));
    const color = new Color(point.color); colors.push(color.r, color.g, color.b);
    sizes.push(point.size * 2);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('pointColor', new BufferAttribute(new Float32Array(colors), 3));
  geometry.setAttribute('pointSize', new BufferAttribute(new Float32Array(sizes), 1));
  const material = new ShaderMaterial({
    depthTest: true, depthWrite: false, uniforms: { pixelRatio: { value: 1 } },
    vertexShader: 'uniform float pixelRatio; attribute vec3 pointColor; attribute float pointSize; varying vec3 vColor; void main() { vColor = pointColor; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = pointSize * pixelRatio; }',
    fragmentShader: 'varying vec3 vColor; void main() { if (distance(gl_PointCoord, vec2(0.5)) > 0.5) discard; gl_FragColor = vec4(vColor, 1.0); #include <colorspace_fragment> }'.replace(' #include', '\n#include').replace('> }', '>\n}')
  });
  const object = new Points(geometry, material);
  object.onBeforeRender = (renderer) => { material.uniforms.pixelRatio.value = renderer.getPixelRatio(); };
  object.renderOrder = 7;
  object.raycast = () => {};
  return object;
}
