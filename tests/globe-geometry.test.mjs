import { decodeDataset } from '../src/geo.js';
// Guards the merged globe cap geometry in src/globeLayers.js.
//
// The regression this exists for: three-conic-polygon-geometry triangulates
// with an unconstrained Delaunay and then discards triangles whose centroid
// tests outside the polygon, which punched wedge-shaped holes through concave
// regions — most visibly Greenland's Nationalparken, whose cap covered only
// 98.3% of the polygon. Any future change that reintroduces a hole shows up
// here as a mesh area below the region's own spherical area.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// three-conic-polygon-geometry reads window.THREE at module scope.
globalThis.window = globalThis;

const { geoArea } = await import('d3-geo');
const { ALT, DETAIL, SURFACE_ALTITUDE, WORST_SAG, buildLines, buildSurface } = await import('../src/globeLayers.js');
const { toRegions } = await import('../src/geo.js');
const { buildRegionIndex } = await import('../src/pick.js');

const RADIUS = 100;
const read = (name) => decodeDataset(JSON.parse(readFileSync(resolve('public/data', name), 'utf8')));

/**
 * Per-feature surface area, plus the smallest distance from the globe centre to
 * any triangle centroid. The mesh is indexed and every feature owns a
 * contiguous vertex range, so a triangle belongs to whichever range its
 * vertices fall in.
 */
function measure(geometry, ranges) {
  const position = geometry.getAttribute('position');
  const index = geometry.index;
  assert.ok(index, 'buildSurface should return an indexed mesh');

  const ownerOf = new Uint32Array(position.count);
  ranges.forEach(([start, count], feature) => ownerOf.fill(feature, start, start + count));

  const areas = new Float64Array(ranges.length);
  let minRadius = Infinity;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    const ax = position.getX(a), ay = position.getY(a), az = position.getZ(a);
    const bx = position.getX(b), by = position.getY(b), bz = position.getZ(b);
    const cx = position.getX(c), cy = position.getY(c), cz = position.getZ(c);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    areas[ownerOf[a]] += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    minRadius = Math.min(minRadius, Math.hypot((ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3));
  }
  return { areas, minRadius };
}

const DEG = Math.PI / 180;
const unit = (lng, lat) => {
  const phi = (90 - lat) * DEG, theta = (90 - lng) * DEG, ring = Math.sin(phi);
  return [ring * Math.cos(theta), Math.cos(phi), ring * Math.sin(theta)];
};

/** Möller–Trumbore distance along a ray leaving the globe centre, or null. */
function rayDistanceToTriangle(dir, a, b, c) {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const p = [dir[1] * e2[2] - dir[2] * e2[1], dir[2] * e2[0] - dir[0] * e2[2], dir[0] * e2[1] - dir[1] * e2[0]];
  const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
  if (Math.abs(det) < 1e-14) return null;
  const inv = 1 / det;
  const t = [-a[0], -a[1], -a[2]];
  const u = (t[0] * p[0] + t[1] * p[1] + t[2] * p[2]) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return null;
  const q = [t[1] * e1[2] - t[2] * e1[1], t[2] * e1[0] - t[0] * e1[2], t[0] * e1[1] - t[1] * e1[0]];
  const v = (dir[0] * q[0] + dir[1] * q[1] + dir[2] * q[2]) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return null;
  const distance = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv;
  return distance > 0 ? distance : null;
}

/** Möller–Trumbore, for a ray leaving the globe centre. */
function rayHitsTriangle(dir, a, b, c) {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const p = [dir[1] * e2[2] - dir[2] * e2[1], dir[2] * e2[0] - dir[0] * e2[2], dir[0] * e2[1] - dir[1] * e2[0]];
  const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
  if (Math.abs(det) < 1e-14) return false;
  const inv = 1 / det;
  const t = [-a[0], -a[1], -a[2]];
  const u = (t[0] * p[0] + t[1] * p[1] + t[2] * p[2]) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return false;
  const q = [t[1] * e1[2] - t[2] * e1[1], t[2] * e1[0] - t[0] * e1[2], t[0] * e1[1] - t[1] * e1[0]];
  const v = (dir[0] * q[0] + dir[1] * q[1] + dir[2] * q[2]) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return false;
  return (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv > 0;
}

/**
 * Sample the whole sphere and assert every point that lands well inside a
 * region is actually covered by that region's triangles.
 *
 * The area check above cannot see a hairline crack, and hairline cracks are
 * exactly what a mismatched edge split produces: splitting an edge at its
 * lng/lat midpoint puts it up to 3 km to the side of the great-circle arc an
 * unrefined neighbour's chord projects onto, which striped Greenland and the
 * Canadian Arctic with thin lines of ocean. Random sampling finds those.
 */
function checkNoGaps(label, regions, geometry, ranges, samples) {
  const position = geometry.getAttribute('position');
  const index = geometry.index;
  const lookup = buildRegionIndex(regions);

  const ownerOf = new Uint32Array(position.count);
  ranges.forEach(([start, count], feature) => ownerOf.fill(feature, start, start + count));
  const byRegion = new Map();
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    let list = byRegion.get(ownerOf[a]);
    if (!list) byRegion.set(ownerOf[a], list = []);
    list.push(a, index.getX(i + 1), index.getX(i + 2));
  }
  const vertex = (v) => [position.getX(v), position.getY(v), position.getZ(v)];

  let seed = 20260829;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

  const around = [[0.02, 0], [-0.02, 0], [0, 0.02], [0, -0.02]];
  let tested = 0;
  const uncovered = [];
  for (let n = 0; n < samples; n++) {
    const lng = random() * 360 - 180;
    const lat = Math.asin(random() * 2 - 1) / DEG;
    const owner = lookup(lng, lat);
    if (owner < 0) continue; // ocean
    const neighbours = around.map(([dx, dy]) => lookup(lng + dx, lat + dy));
    // a miss beside the sea is only boundary rounding; a miss beside another
    // region is a seam, and seams are what this is looking for
    if (neighbours.some((o) => o < 0)) continue;
    tested++;
    const dir = unit(lng, lat);
    let covered = false;
    for (const region of new Set([owner, ...neighbours])) {
      const triangles = byRegion.get(region) || [];
      for (let i = 0; i < triangles.length; i += 3) {
        if (rayHitsTriangle(dir, vertex(triangles[i]), vertex(triangles[i + 1]), vertex(triangles[i + 2]))) {
          covered = true;
          break;
        }
      }
      if (covered) break;
    }
    if (!covered) uncovered.push(`${regions[owner].name} at ${lng.toFixed(4)},${lat.toFixed(4)}`);
  }
  assert.ok(tested > samples / 20, `${label}: too few land samples (${tested}) to mean anything`);
  assert.deepEqual(uncovered.slice(0, 8), [],
    `${label}: ${uncovered.length}/${tested} land points fall through the cap`);
  return tested;
}

/**
 * No region's cap may paint water it does not contain.
 *
 * Every coverage check here bounded the mesh from below — it could only catch a
 * cap that was too small. A cap that is too *large* spills its colour over open
 * sea, which is what happened when refinement split edges at the great-circle
 * midpoint: earcut triangulates in lng/lat, so converging on the spherical
 * triangle instead pushed Arctic coastlines tens of kilometres out over the
 * Laptev Sea. Sampling open water and asking whether anything covers it is the
 * assertion that was missing.
 */
function checkNoSpill(label, regions, geometry, ranges, samples, clearanceDegrees = 0.12) {
  const position = geometry.getAttribute('position');
  const index = geometry.index;
  const lookup = buildRegionIndex(regions);

  // Every mesh vertex is a contour point or a midpoint of two, so a triangle
  // never leaves its region's lng/lat box — a 1° grid of triangle boxes finds
  // every candidate for a given point.
  const CELL = 1;
  const COLUMNS = 360 / CELL;
  const cells = new Map();
  const wrapped = [];
  const lngLat = new Float64Array(position.count * 2);
  for (let v = 0; v < position.count; v++) {
    const x = position.getX(v), y = position.getY(v), z = position.getZ(v);
    const r = Math.hypot(x, y, z);
    let lng = 90 - Math.atan2(z / r, x / r) / DEG;
    lng = ((lng + 180) % 360 + 360) % 360 - 180;
    lngLat[v * 2] = lng;
    lngLat[v * 2 + 1] = 90 - Math.acos(Math.max(-1, Math.min(1, y / r))) / DEG;
  }
  const cellOf = (lng, lat) => {
    const col = Math.min(COLUMNS - 1, Math.max(0, Math.floor((lng + 180) / CELL)));
    const row = Math.min(180 / CELL - 1, Math.max(0, Math.floor((lat + 90) / CELL)));
    return row * COLUMNS + col;
  };
  for (let i = 0; i < index.count; i += 3) {
    const v = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const k of v) {
      minLng = Math.min(minLng, lngLat[k * 2]);
      maxLng = Math.max(maxLng, lngLat[k * 2]);
      minLat = Math.min(minLat, lngLat[k * 2 + 1]);
      maxLat = Math.max(maxLat, lngLat[k * 2 + 1]);
    }
    if (maxLng - minLng > 180) { wrapped.push(v[0], v[1], v[2]); continue; }
    for (let lat = Math.floor(minLat); lat <= maxLat; lat += CELL) {
      for (let lng = Math.floor(minLng); lng <= maxLng; lng += CELL) {
        const key = cellOf(lng, lat);
        let list = cells.get(key);
        if (!list) cells.set(key, list = []);
        list.push(v[0], v[1], v[2]);
      }
    }
  }
  const vertex = (v) => [position.getX(v), position.getY(v), position.getZ(v)];

  let seed = 31337;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  // stay clear of the shore, where a boundary-rounding overlap means nothing
  const near = clearanceDegrees;
  const diag = clearanceDegrees * 0.75;
  const clearance = [[near, 0], [-near, 0], [0, near], [0, -near],
    [diag, diag], [-diag, -diag], [diag, -diag], [-diag, diag]];

  let tested = 0;
  const spilled = [];
  for (let n = 0; n < samples; n++) {
    const lng = random() * 360 - 180;
    const lat = Math.asin(random() * 2 - 1) / DEG;
    if (lookup(lng, lat) >= 0) continue;                                  // land
    if (clearance.some(([a, b]) => lookup(lng + a, lat + b) >= 0)) continue; // near a shore
    tested++;
    const dir = unit(lng, lat);
    const candidates = cells.get(cellOf(lng, lat)) || [];
    let covered = false;
    for (let i = 0; i < candidates.length && !covered; i += 3) {
      if (rayHitsTriangle(dir, vertex(candidates[i]), vertex(candidates[i + 1]), vertex(candidates[i + 2]))) covered = true;
    }
    for (let i = 0; i < wrapped.length && !covered; i += 3) {
      if (rayHitsTriangle(dir, vertex(wrapped[i]), vertex(wrapped[i + 1]), vertex(wrapped[i + 2]))) covered = true;
    }
    if (covered) spilled.push(`${lng.toFixed(3)},${lat.toFixed(3)}`);
  }
  assert.ok(tested > samples / 20, `${label}: too few open-water samples (${tested})`);
  assert.deepEqual(spilled.slice(0, 8), [],
    `${label}: ${spilled.length}/${tested} points outside every polygon are painted by a cap`);
  return tested;
}

/**
 * A lake must be the higher surface everywhere the land also covers.
 *
 * Both layers sit at the same altitude, but a flat triangle inscribed in a
 * sphere sags below it by R·(1-cos(edge/2)), and the two layers are tessellated
 * differently. Where a lake's triangles were coarser than the land's, the lake
 * dipped further — over a kilometre inside Lake Superior — and the land showed
 * through as long grey slivers that looked like invented islands. No depth-buffer
 * nudge can settle a kilometre of world space, so lakes are cut fine enough that
 * they are always the surface on top.
 */
function checkLakesAboveLand(lakeFeatures, landRegions) {
  const lake = buildSurface(lakeFeatures, RADIUS, ALT.lake, DETAIL.lake);
  const land = buildSurface(landRegions.map((r) => r.feature), RADIUS, ALT.land, DETAIL.land);
  const landLookup = buildRegionIndex(landRegions);

  const byOwner = (geometry, ranges) => {
    const position = geometry.getAttribute('position');
    const index = geometry.index;
    const ownerOf = new Uint32Array(position.count);
    ranges.forEach(([start, count], i) => ownerOf.fill(i, start, start + count));
    const map = new Map();
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i);
      let list = map.get(ownerOf[a]);
      if (!list) map.set(ownerOf[a], list = []);
      list.push(a, index.getX(i + 1), index.getX(i + 2));
    }
    return { map, vertex: (v) => [position.getX(v), position.getY(v), position.getZ(v)] };
  };
  const lakeTris = byOwner(lake.geometry, lake.ranges);
  const landTris = byOwner(land.geometry, land.ranges);

  // distance along the ray at which it leaves a triangle set: the surface height
  const surfaceAt = (tris, list, dir) => {
    let furthest = null;
    for (let i = 0; i < list.length; i += 3) {
      const d = rayDistanceToTriangle(dir, tris.vertex(list[i]), tris.vertex(list[i + 1]), tris.vertex(list[i + 2]));
      if (d !== null && (furthest === null || d > furthest)) furthest = d;
    }
    return furthest;
  };

  const ringOf = (feature) => (feature.geometry.type === 'Polygon'
    ? feature.geometry.coordinates[0]
    : feature.geometry.coordinates[0][0]);

  let seed = 7717;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

  let tested = 0;
  const sunken = [];
  lakeFeatures.forEach((feature, index) => {
    const ring = ringOf(feature);
    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lng, lat] of ring) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    if ((maxLng - minLng) * (maxLat - minLat) < 0.02) return; // too small to sample meaningfully
    const lakeList = lakeTris.map.get(index);
    if (!lakeList) return;
    for (let attempt = 0; attempt < 60; attempt++) {
      const lng = minLng + random() * (maxLng - minLng);
      const lat = minLat + random() * (maxLat - minLat);
      const owner = landLookup(lng, lat);
      if (owner < 0) continue;                     // no land underneath: nothing to lose to
      const landList = landTris.map.get(owner);
      if (!landList) continue;
      const dir = unit(lng, lat);
      const lakeHeight = surfaceAt(lakeTris, lakeList, dir);
      if (lakeHeight === null) continue;           // sample fell outside the lake polygon
      const landHeight = surfaceAt(landTris, landList, dir);
      if (landHeight === null) continue;
      tested++;
      if (landHeight >= lakeHeight) {
        sunken.push(`${feature.properties?.name || `lake ${index}`} at ${lng.toFixed(3)},${lat.toFixed(3)}`
          + ` (land ${((landHeight - lakeHeight) / RADIUS * 6371 * 1000).toFixed(0)} m in front)`);
      }
    }
  });

  assert.ok(tested > 500, `lakes-above-land: only ${tested} usable samples`);
  assert.deepEqual(sunken.slice(0, 6), [],
    `${sunken.length}/${tested} points inside lakes are overtaken by the land beneath them`);
  return tested;
}

/**
 * Two regions sharing a border must subdivide that border identically.
 *
 * A large region's triangles need refining and a thin neighbour's do not, so a
 * rule that splits all three edges whenever any one is too long makes the big
 * region cut the shared edge while the small one leaves it whole. The two caps
 * then meet at a step of open space, which renders as a hairline of ocean along
 * the border. A radial coverage sample cannot see that — it is a depth
 * mismatch, not a hole — so the invariant is checked directly.
 */
function checkSharedBorder() {
  const meridian = -44;
  const wide = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[
    [meridian - 30, 60], [meridian, 60], [meridian, 82], [meridian - 30, 82], [meridian - 30, 60]
  ]] } };
  const sliver = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[
    [meridian, 60], [meridian + 0.2, 60], [meridian + 0.2, 82], [meridian, 82], [meridian, 60]
  ]] } };

  const onBorder = (feature) => {
    const { geometry } = buildSurface([feature], RADIUS, ALT.land);
    const position = geometry.getAttribute('position');
    const seen = new Set();
    for (let v = 0; v < position.count; v++) {
      const x = position.getX(v), y = position.getY(v), z = position.getZ(v);
      const lng = 90 - Math.atan2(z, x) / DEG;
      if (Math.abs(lng - meridian) > 1e-4) continue;
      seen.add((90 - Math.acos(Math.max(-1, Math.min(1, y / Math.hypot(x, y, z)))) / DEG).toFixed(6));
    }
    return [...seen].sort();
  };

  const a = onBorder(wide);
  const b = onBorder(sliver);
  assert.ok(a.length >= 2, 'the shared border should carry vertices on both sides');
  assert.deepEqual(a, b,
    `shared border subdivided differently: ${a.length} vertices on the wide side, ${b.length} on the thin side`);
  return a.length;
}

/**
 * Every vertex of the border layer must coincide exactly with a vertex of the
 * filled cap.
 *
 * Two separate faults put the outline off the coast. The layers used to sit at
 * different altitudes — borders 0.0022 R, about 14 km, above the land — which
 * reads as parallax from any angle but straight down. And three-geojson-geometry
 * interpolates long segments along great circles while cap contours are placed
 * linearly in lng/lat, so a straight administrative line came out bowed on one
 * layer and not the other. Same radius plus the same densification means the
 * two layers are built from literally the same points.
 */
function checkBordersOnLand(label, allFeatures) {
  // A ring that reaches a pole or wraps the antimeridian is triangulated in a
  // rotated frame, so its contour is densified there while the border line is
  // densified unrotated. Both trace the same path, they just sample it at
  // different points, which this vertex-level check cannot tell from a real
  // offset. In these datasets that is Antarctica and nothing else.
  const rotated = (f) => {
    const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    return polygons.some((polygon) => {
      let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
      for (const [lng, lat] of polygon[0]) {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
      return maxLat >= 89 || minLat <= -89 || maxLng - minLng > 180;
    });
  };
  const features = allFeatures.filter((f) => !rotated(f));
  const surface = buildSurface(features, RADIUS, ALT.land, DETAIL.land);
  const borders = buildLines(features.map((f) => f.geometry), RADIUS, ALT.borders, DETAIL.land.densify);
  assert.ok(borders, `${label}: no border geometry`);

  const cap = surface.geometry.getAttribute('position');
  const line = borders.getAttribute('position');

  // Borders sit one rung of the layer ladder above the land, so compare
  // *direction* — where a vertex is on the globe — and check separately that the
  // radial rung is the small one intended. Direction is what parallax is made of.
  // Positions are float32, so bin coarsely and probe the neighbouring bins
  // rather than demanding an exact hash hit on a rounding boundary.
  const GRID = 1e5;
  const bin = (x, y, z) => {
    const r = Math.hypot(x, y, z);
    return [Math.round((x / r) * GRID), Math.round((y / r) * GRID), Math.round((z / r) * GRID)];
  };
  const capDirections = new Set();
  for (let v = 0; v < cap.count; v++) capDirections.add(bin(cap.getX(v), cap.getY(v), cap.getZ(v)).join(','));

  let missing = 0;
  let checked = 0;
  let worstLift = 0;
  const capRadius = RADIUS * (1 + ALT.land);
  for (let v = 0; v < line.count; v++) {
    const x = line.getX(v), y = line.getY(v), z = line.getZ(v);
    worstLift = Math.max(worstLift, Math.abs(Math.hypot(x, y, z) - capRadius));
    if (v % 5) continue; // sampling: a systematic offset shows up either way
    checked++;
    const [bx, by, bz] = bin(x, y, z);
    let found = false;
    for (let dx = -1; dx <= 1 && !found; dx++) {
      for (let dy = -1; dy <= 1 && !found; dy++) {
        for (let dz = -1; dz <= 1 && !found; dz++) {
          if (capDirections.has(`${bx + dx},${by + dy},${bz + dz}`)) found = true;
        }
      }
    }
    if (!found) missing++;
  }

  // 250 m of lift parallaxes by well under a pixel; 14 km, which is what
  // stacking layers by altitude used to cost, threw outlines right off the coast
  const liftMetres = worstLift / RADIUS * 6371000;
  assert.ok(liftMetres < 250,
    `${label}: border sits ${(liftMetres / 1000).toFixed(2)} km above the land — that is parallax waiting to happen`);
  const rate = missing / checked;
  assert.ok(rate < 0.001,
    `${label}: ${missing} of ${checked} sampled border vertices (${(rate * 100).toFixed(2)}%) are not above a cap vertex`);
  return { vertices: line.count, missing, checked, liftMetres };
}

function checkLayer(label, features, altitude, detail = DETAIL.land) {
  const surface = buildSurface(features, RADIUS, altitude, detail);
  assert.ok(surface, `${label}: buildSurface produced no geometry`);
  const position = surface.geometry.getAttribute('position');

  assert.equal(surface.ranges.length, features.length, `${label}: one vertex range per feature`);
  const covered = surface.ranges.reduce((total, [, count]) => total + count, 0);
  assert.equal(covered, position.count, `${label}: ranges must tile the whole buffer`);
  assert.equal(surface.geometry.getAttribute('color').count, position.count,
    `${label}: every vertex needs a color slot`);

  const { areas, minRadius } = measure(surface.geometry, surface.ranges);

  let worst = { ratio: Infinity, name: null };
  features.forEach((feature, index) => {
    const coordinates = feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;
    const spherical = geoArea({ type: 'MultiPolygon', coordinates }) * RADIUS * RADIUS;
    if (spherical < 0.05) return; // too small for the comparison to mean anything
    const ratio = areas[index] / spherical;
    if (ratio < worst.ratio) worst = { ratio, name: feature.properties?.name || `#${index}` };
  });
  // The residual under 1.0 is a definitional gap, not a hole: geoArea measures a
  // polygon whose edges are great circles, while these boundaries follow lng/lat.
  // The old Delaunay bug sat at 97-98%, so this still catches it, and checkNoGaps
  // below is the authoritative hole detector.
  assert.ok(worst.ratio >= 0.99,
    `${label}: ${worst.name} covers only ${(worst.ratio * 100).toFixed(1)}% of its own area — the cap has holes`);

  // Flat triangles sag towards the centre; land must still clear the ocean sphere.
  assert.ok(minRadius > RADIUS * 1.0005,
    `${label}: triangles sag to ${minRadius.toFixed(3)}, at or under the globe sphere at ${RADIUS}`);

  return {
    vertices: position.count,
    triangles: surface.geometry.index.count / 3,
    worst,
    sagged: minRadius,
    geometry: surface.geometry,
    ranges: surface.ranges
  };
}

const provinceRegions = toRegions(read('ne_10m_admin_1_states_provinces_sharp.topo.json'), 'provinces');
const countryRegions = toRegions(read('ne_10m_admin_0_countries_dissolved.topo.json'), 'countries');

const provinces = checkLayer('provinces', provinceRegions.map((r) => r.feature), ALT.land);
const countries = checkLayer('countries', countryRegions.map((r) => r.feature), ALT.land);
const lakeFeatures = read('ne_10m_lakes_ranked.topo.json').features
  .filter((f) => ['Polygon', 'MultiPolygon'].includes(f.geometry?.type));
const lakes = checkLayer('lakes', lakeFeatures, ALT.lake, DETAIL.lake);
const lakeSamples = checkLakesAboveLand(lakeFeatures, provinceRegions);

const rungMetres = (ALT.lake - SURFACE_ALTITUDE) * 6371000;
const sagMetres = WORST_SAG * 6371000;
assert.ok(rungMetres > sagMetres,
  `layer ladder rung (${rungMetres.toFixed(1)} m) must clear the worst layer sag (${sagMetres.toFixed(1)} m),`
  + ' or a lower layer will surface through the one above it');

const borderVertices = checkSharedBorder();

const provinceBorders = checkBordersOnLand('provinces', provinceRegions.map((r) => r.feature));
const countryBorders = checkBordersOnLand('countries', countryRegions.map((r) => r.feature));

// A lake cap that reaches past its own shoreline paints water over land, which
// is the "lakes spill onto the surrounding land" symptom. Lakes are cut ten
// times finer than the land (0.15 degrees against 1.5), so they are held to a
// much tighter shore clearance than the region caps are.
const lakeSpill = checkNoSpill(
  'lakes', lakeFeatures.map((feature) => ({ feature })), lakes.geometry, lakes.ranges, 150000, 0.02
);
const provinceSpill = checkNoSpill('provinces', provinceRegions, provinces.geometry, provinces.ranges, 120000);
const countrySpill = checkNoSpill('countries', countryRegions, countries.geometry, countries.ranges, 60000);

const provinceSamples = checkNoGaps('provinces', provinceRegions, provinces.geometry, provinces.ranges, 120000);
const countrySamples = checkNoGaps('countries', countryRegions, countries.geometry, countries.ranges, 40000);

console.log(`  no gaps: ${provinceSamples} province and ${countrySamples} country land points all covered;`
  + ` a shared border subdivides to the same ${borderVertices} vertices from both sides`);
console.log(`  borders on land: ${provinceBorders.missing}/${provinceBorders.checked} province and`
  + ` ${countryBorders.missing}/${countryBorders.checked} country border vertices off the land direction,`
  + ` sitting ${provinceBorders.liftMetres.toFixed(0)} m above it`);
console.log(`  lakes above land: ${lakeSamples} in-lake points, none overtaken by the land beneath`);
console.log(`  no spill: ${lakeSpill} lake-exterior, ${provinceSpill} province and ${countrySpill} country open-water points, none painted`);
console.log('globe geometry tests passed:'
  + ` provinces ${provinces.vertices} verts / ${provinces.triangles} tris (min coverage ${provinces.worst.ratio.toFixed(3)}),`
  + ` countries ${countries.vertices} verts,`
  + ` lakes ${lakes.vertices} verts`);
