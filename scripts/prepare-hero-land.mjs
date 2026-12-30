// Builds the coarse land outline the landing page's globe draws.
//
// The workspace's own geography is megabytes and is deliberately not loaded
// until a visitor asks for it, so the hero cannot use it. This derives a very
// small outline from the 110m Natural Earth countries already checked in:
// dissolved to a single land shape, simplified hard, rounded to a tenth of a
// degree — about 11 km, invisible at the size it is drawn — and written as one
// MultiPolygon that is bundled with the site chunk.
//
// Run with `npm run prepare:hero` after changing the source or the thresholds.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { topology } from 'topojson-server';
import { presimplify, simplify } from 'topojson-simplify';
import { merge } from 'topojson-client';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = 'data/source/ne_110m_admin_0_countries.geojson';
const OUT = 'src/site/hero-land.json';

// Degrees² of simplification tolerance, and the smallest ring worth keeping.
const TOLERANCE = 0.12;
const MIN_AREA = 3;

const source = JSON.parse(readFileSync(resolve(root, SOURCE), 'utf8'));

// One shape, not 177 outlined countries: internal borders would double every
// shared edge and are not what the hero is drawing.
let topo = topology({ land: source }, 1e4);
topo = simplify(presimplify(topo), TOLERANCE);
const land = merge(topo, topo.objects.land.geometries);

const ringArea = (ring) => {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(sum / 2);
};

const round = (ring) => ring.map(([lng, lat]) => [Math.round(lng * 10) / 10, Math.round(lat * 10) / 10]);

const polygons = land.coordinates
  .map((polygon) => [round(polygon[0])])
  .filter(([ring]) => ring.length > 3 && ringArea(ring) >= MIN_AREA);

const out = { type: 'MultiPolygon', coordinates: polygons };
const json = JSON.stringify(out);
writeFileSync(resolve(root, OUT), json);

const points = polygons.reduce((n, [ring]) => n + ring.length, 0);
console.log(`WROTE ${OUT}: ${polygons.length} landmasses, ${points} points, ${(json.length / 1024).toFixed(1)} KB`);
