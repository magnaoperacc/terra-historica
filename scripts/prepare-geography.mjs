import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { geoArea } from 'd3-geo';
import { topology } from 'topojson-server';
import { presimplify } from 'topojson-simplify';
import { feature, merge, quantize } from 'topojson-client';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = resolve(root, 'public/data');

const sourceDir = resolve(root, 'data/source');
const read = (name) => JSON.parse(readFileSync(resolve(sourceDir, name), 'utf8'));
const write = (name, value) => {
  const path = resolve(dataDir, name.replace('.geojson', '.topo.json'));
  // A common one-millionth-degree grid keeps all layers aligned.
  const topo = quantize(topology({ geography: value }), { scale: [0.000001, 0.000001], translate: [-180, -90] });
  topo.metadata = value.metadata;
  writeFileSync(path, JSON.stringify(topo));
  console.log(`WROTE ${path} (${value.features.length} features)`);
};

const value = (p, ...keys) => {
  for (const key of keys) {
    const found = Object.entries(p || {}).find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1];
    if (found != null && found !== '' && found !== '-99') return found;
  }
  return null;
};

// Four decimals is about 11 m — finer than Natural Earth's own 1:10,000,000
// positional accuracy, and a fifth decimal only inflates the payload.
const PRECISION = 4;

// ---------------------------------------------------------------------------
// Detail budget
//
// Simplification is applied per *arc*, not globally, because the three kinds of
// boundary deserve very different budgets. A coastline is an irregular natural
// feature whose character lives entirely in its small vertices — decimate it
// and the Aegean turns into a handful of blobs. An internal province border is
// usually a survey line or a river generalized to death upstream anyway, and
// nobody notices it losing two thirds of its points.
//
// TopoJSON arcs make the classification free: an arc used by exactly one ring
// is a coastline, an arc whose users span two countries is an international
// border, and anything else is internal.
// ---------------------------------------------------------------------------
const DETAIL = {
  coast: 1,             // every vertex Natural Earth ships
  international: 0.7,
  internal: 0.3
};

const roundCoords = (node) => Array.isArray(node?.[0])
  ? node.map(roundCoords)
  : [Number(node[0].toFixed(PRECISION)), Number(node[1].toFixed(PRECISION))];

/** Rounding to 11 m can collapse neighbouring vertices onto each other. */
const dedupeRing = (ring) => {
  const out = [ring[0]];
  for (let i = 1; i < ring.length; i++) {
    const [x, y] = ring[i];
    const [px, py] = out[out.length - 1];
    if (x !== px || y !== py) out.push(ring[i]);
  }
  // a ring that collapsed below a triangle is degenerate; leave it for the
  // caller to drop rather than emitting an unclosed ring
  if (out.length > 1) {
    const [fx, fy] = out[0];
    const [lx, ly] = out[out.length - 1];
    if (fx !== lx || fy !== ly) out.push([fx, fy]);
  }
  return out;
};

const cleanPolygon = (polygon) => polygon.map(dedupeRing).filter((ring) => ring.length >= 4);

function compactGeometry(geometry) {
  const rounded = roundCoords(geometry.coordinates);
  if (geometry.type === 'Polygon') {
    const rings = cleanPolygon(rounded);
    return rings.length ? { type: 'Polygon', coordinates: rings } : null;
  }
  const polygons = rounded.map(cleanPolygon).filter((p) => p.length);
  return polygons.length ? { type: 'MultiPolygon', coordinates: polygons } : null;
}

// ---------------------------------------------------------------------------
// Sovereignty corrections
//
// Natural Earth v5 ships a de facto view of contested territory: Crimea and
// Sevastopol carry Russia as their admin-0 parent. This project follows the
// internationally recognised position (UN General Assembly Resolution 68/262)
// and shows them as Ukraine. Because the country view is now dissolved from
// these same admin-1 features, correcting the attribute also moves the
// peninsula inside Ukraine's outline — no separate polygon surgery needed.
// ---------------------------------------------------------------------------
const SOVEREIGNTY_FIXES = [{
  label: 'Crimea and Sevastopol',
  admin1Codes: new Set(['RUS-283', 'RUS-5482']),
  from: 'RUS',
  to: { adm0_a3: 'UKR', admin: 'Ukraine' }
}];

// Natural Earth's admin-1 layer uses its own codes for three territories where
// the admin-0 layer (and every dataset a user is likely to import) uses the
// ISO 3166-1 alpha-3 code.
const CODE_ALIASES = { SDS: 'SSD', SAH: 'ESH', PSX: 'PSE' };

/** Reassign a contested admin-1 feature, including the code the UI shows. */
function correctAdmin1(properties) {
  for (const fix of SOVEREIGNTY_FIXES) {
    const code = value(properties, 'adm1_code');
    if (!code || !fix.admin1Codes.has(code)) continue;
    return {
      ...properties,
      // the adm1_code is what the region panel prints beside the ISO code, so a
      // stale "RUS-" prefix would keep showing the attribution being corrected
      adm1_code: code.replace(`${fix.from}-`, `${fix.to.adm0_a3}-`),
      adm0_a3: fix.to.adm0_a3,
      admin: fix.to.admin
    };
  }
  return properties;
}

const countryCode = (properties) => {
  const code = value(properties, 'adm0_a3', 'ADM0_A3');
  return code ? (CODE_ALIASES[code] || code) : null;
};

// ---------------------------------------------------------------------------
// One shared topology drives both views
//
// The country outline is dissolved from the very admin-1 features the province
// view draws, so the two can never disagree: a province edge on a coast IS the
// country's coast, vertex for vertex. It also means the country view inherits
// 10m coastlines instead of the 110m outline it used to carry, which is the
// difference between Greece having 74 islands and having four blobs.
// ---------------------------------------------------------------------------
const admin1 = read('ne_10m_admin_1_states_provinces.geojson');
const reference = read('ne_110m_admin_0_countries.geojson');

const sourceFeatures = admin1.features
  .filter((f) => f.geometry && ['Polygon', 'MultiPolygon'].includes(f.geometry.type))
  .map((f) => {
    const p = correctAdmin1(f.properties);
    return {
      type: 'Feature',
      properties: {
        name: value(p, 'name', 'NAME'),
        name_en: value(p, 'name_en', 'NAME_EN'),
        iso_3166_2: value(p, 'iso_3166_2'),
        adm1_code: value(p, 'adm1_code'),
        code_hasc: value(p, 'code_hasc'),
        adm0_a3: countryCode(p),
        admin: value(p, 'admin', 'ADMIN'),
        type_en: value(p, 'type_en', 'type')
      },
      geometry: f.geometry
    };
  });

const missing = reference.features
  .map((f) => value(f.properties, 'ISO_A3', 'ADM0_A3', 'SOV_A3'))
  .filter((code) => code && !sourceFeatures.some((f) => f.properties.adm0_a3 === code));
if (missing.length) throw new Error(`admin-1 layer does not cover ${missing.join(', ')}`);

// No quantization: Natural Earth's admin-1 layer already stores byte-identical
// coordinates on both sides of a shared border, so snapping buys no extra arc
// sharing (17,017 shared arcs unquantized vs 16,996 on a 1e6 grid) and only
// risks collapsing microstates — a 1e6 grid is 40 m, and the Vatican is 145 m
// across.
console.time('topology');
const topo = presimplify(topology({ regions: { type: 'FeatureCollection', features: sourceFeatures } }));
console.timeEnd('topology');

// --- per-arc classification --------------------------------------------------
const uses = topo.arcs.map(() => 0);
const owners = topo.arcs.map(() => new Set());
for (const geometry of topo.objects.regions.geometries) {
  const code = geometry.properties.adm0_a3;
  const visit = (index) => { const i = index < 0 ? ~index : index; uses[i]++; owners[i].add(code); };
  const rings = geometry.type === 'Polygon' ? [geometry.arcs] : geometry.arcs;
  for (const polygon of rings) for (const ring of polygon) ring.forEach(visit);
}
const tier = topo.arcs.map((_, i) => (uses[i] <= 1 ? 'coast' : owners[i].size > 1 ? 'international' : 'internal'));

// Weights are only comparable within a tier's own distribution, so each tier
// gets its own quantile rather than one global threshold.
const weights = { coast: [], international: [], internal: [] };
topo.arcs.forEach((arc, i) => {
  for (const point of arc) if (Number.isFinite(point[2])) weights[tier[i]].push(point[2]);
});
const quantileOf = (values, p) => {
  if (!values.length) return 0;
  values.sort((a, b) => b - a);
  if (p <= 0) return values[0];
  if (p >= 1) return values[values.length - 1];
  const h = (values.length - 1) * p;
  const i = Math.floor(h);
  return values[i] + (values[i + 1] - values[i]) * (h - i);
};
const threshold = Object.fromEntries(
  Object.entries(weights).map(([k, v]) => [k, quantileOf(v, DETAIL[k])])
);

// A quantile threshold knows nothing about how long the arc it is cutting is,
// so a short arc whose vertices all happen to be low-weight can be erased
// entirely — which is how enclaves like Naftalan and the City of Hamilton
// vanished. No arc is ever taken below four points.
const ARC_FLOOR = 4;

function thinArc(arc, min) {
  const out = [];
  for (const point of arc) if (point[2] >= min) out.push(point);
  if (out.length >= Math.min(arc.length, ARC_FLOOR)) return out.map((p) => [p[0], p[1]]);
  const rank = arc.map((p, i) => [p[2], i]).sort((a, b) => b[0] - a[0]).slice(0, ARC_FLOOR);
  const keep = new Set(rank.map(([, i]) => i));
  return arc.filter((_, i) => keep.has(i)).map((p) => [p[0], p[1]]);
}

const simplified = {
  type: 'Topology',
  objects: topo.objects,
  arcs: topo.arcs.map((arc, i) => thinArc(arc, threshold[tier[i]]))
};
const kept = simplified.arcs.reduce((n, a) => n + a.length, 0);
console.log(
  `arcs by tier: ${Object.entries(weights).map(([k, v]) => `${k} ${v.length} pts @ ${DETAIL[k]}`).join(', ')}` +
  ` -> ${kept} retained`
);

// --- provinces ----------------------------------------------------------------
const provinceFeatures = feature(simplified, simplified.objects.regions).features
  .map((f) => ({ ...f, geometry: compactGeometry(f.geometry) }))
  .filter((f) => f.geometry);

write('ne_10m_admin_1_states_provinces_sharp.geojson', {
  type: 'FeatureCollection',
  metadata: {
    source: 'Natural Earth 10m admin-1 v5.1.1',
    simplification: `per-arc weighted Visvalingam: coastlines ${DETAIL.coast * 100}%, international ${DETAIL.international * 100}%, internal ${DETAIL.internal * 100}%`,
    adjustments: SOVEREIGNTY_FIXES.map((f) => `${f.label} shown as ${f.to.admin}`)
  },
  features: provinceFeatures
});

// --- countries, dissolved from the same arcs -----------------------------------
const referenceByCode = new Map(
  reference.features.map((f) => [value(f.properties, 'ISO_A3', 'ADM0_A3', 'SOV_A3'), f.properties])
);
const groups = new Map();
for (const geometry of simplified.objects.regions.geometries) {
  const code = geometry.properties.adm0_a3;
  if (!code) continue;
  if (!groups.has(code)) groups.set(code, []);
  groups.get(code).push(geometry);
}

const countryFeatures = [];
for (const [code, geometries] of groups) {
  const geometry = compactGeometry(merge(simplified, geometries));
  if (!geometry) continue;
  const known = referenceByCode.get(code);
  const admin = geometries[0].properties.admin || code;
  countryFeatures.push({
    type: 'Feature',
    properties: known
      // keep the exact names and codes the 110m view used, so saved documents
      // and share links keyed by ISO_A3 keep matching
      ? {
        NAME: value(known, 'NAME', 'ADMIN', 'name'),
        NAME_EN: value(known, 'NAME_EN', 'NAME'),
        ADMIN: value(known, 'ADMIN', 'NAME'),
        ISO_A3: code,
        ADM0_A3: code,
        ISO_A2: value(known, 'ISO_A2', 'iso_a2'),
        CONTINENT: value(known, 'CONTINENT'),
        subdivisions: geometries.length
      }
      : {
        NAME: admin,
        NAME_EN: admin,
        ADMIN: admin,
        ISO_A3: code,
        ADM0_A3: code,
        ISO_A2: null,
        CONTINENT: null,
        subdivisions: geometries.length
      },
    geometry
  });
}
countryFeatures.sort((a, b) => a.properties.NAME.localeCompare(b.properties.NAME));

write('ne_10m_admin_0_countries_dissolved.geojson', {
  type: 'FeatureCollection',
  metadata: {
    source: 'dissolved from Natural Earth 10m admin-1 v5.1.1, named from 110m admin-0',
    note: 'country outlines share their arcs with the province view, vertex for vertex',
    adjustments: SOVEREIGNTY_FIXES.map((f) => `${f.label} shown as ${f.to.admin}`)
  },
  features: countryFeatures
});

const countPoints = (features) => features.reduce((total, f) => {
  const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  return total + polygons.reduce((n, p) => n + p.reduce((m, r) => m + r.length, 0), 0);
}, 0);
console.log(`provinces ${provinceFeatures.length} features / ${countPoints(provinceFeatures)} points`);
console.log(`countries ${countryFeatures.length} features / ${countPoints(countryFeatures)} points`);

// --- lakes ---------------------------------------------------------------------
// Every lake polygon in the source, largest first. The rank and calculated area
// are approximations, suitable for ordering and concise hover metadata. Keeping
// the whole set is what puts the Canadian Shield, Fennoscandia and the Rift
// Valley lakes on the map rather than only the hundred biggest.
const EARTH_RADIUS_KM = 6371.0088;
const lakes = read('ne_10m_lakes.geojson').features
  .filter((f) => f.geometry && ['Polygon', 'MultiPolygon'].includes(f.geometry.type))
  .map((f) => ({ ...f, _area: geoArea(f) * EARTH_RADIUS_KM ** 2 }))
  .filter((f) => f._area > 0)
  .sort((a, b) => b._area - a._area)
  .map((f, index) => ({
    type: 'Feature',
    properties: {
      name: value(f.properties, 'name_en', 'name', 'NAME'),
      name_local: value(f.properties, 'name', 'NAME'),
      rank: index + 1,
      area_sqkm: Number(f._area.toPrecision(4)), // keeps the smallest lakes above zero
      admin: value(f.properties, 'admin'),
      note: value(f.properties, 'note'),
      wikidataid: value(f.properties, 'wikidataid')
    },
    geometry: compactGeometry(f.geometry)
  }))
  .filter((f) => f.geometry);

write('ne_10m_lakes_ranked.geojson', {
  type: 'FeatureCollection',
  metadata: {
    source: 'Natural Earth 10m lakes v5.0.0',
    selection: 'every lake polygon, ranked by spherical geometry area'
  },
  features: lakes
});

console.log('Largest lakes:', lakes.slice(0, 8).map((f) => `${f.properties.rank}. ${f.properties.name}`).join(', '));
console.log(`Named lakes: ${lakes.filter((f) => f.properties.name).length} of ${lakes.length}`);

write('ne_50m_rivers_lake_centerlines.geojson', read('ne_50m_rivers_lake_centerlines.geojson'));
