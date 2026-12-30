import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { geoEquirectangular, geoPath } from 'd3-geo';

globalThis.window = globalThis;
const { decodeDataset, toRegions } = await import('../src/geo.js');
const { outlineGeometry, geographicBorders } = await import('../src/mapProjections.js');
const { ALT, DETAIL, buildLines } = await import('../src/globeLayers.js');

// Natural Earth cuts every shape that crosses 180°. The cut is a storage
// detail, so no outline — border, selection or focus — may draw it.
const RADIUS = 100;
const load = (id, file) => toRegions(decodeDataset(JSON.parse(readFileSync(`public/data/${file}`, 'utf8'))), id);

/** Degrees of globe line that run along the 180° meridian. */
function seamDegrees(lines) {
  const p = lines.getAttribute('position'), index = lines.index.array;
  const at = (i) => {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    return { onSeam: z < 0 && Math.abs(x) < 1e-4, lat: Math.asin(y / Math.hypot(x, y, z)) * 180 / Math.PI };
  };
  let total = 0;
  for (let i = 0; i < index.length; i += 2) {
    const a = at(index[i]), b = at(index[i + 1]);
    if (a.onSeam && b.onSeam) total += Math.abs(a.lat - b.lat);
  }
  return total;
}

for (const [id, file, russia] of [
  ['countries', 'ne_10m_admin_0_countries_dissolved.topo.json', 'Russia'],
  ['provinces', 'ne_10m_admin_1_states_provinces_sharp.topo.json', /^Chuk/]
]) {
  const regions = load(id, file);
  const lines = (list, outline) => buildLines(list.map((r) => outline(r.feature.geometry)), RADIUS, ALT.borders, DETAIL.land.densify);
  const chukotka = regions.filter((r) => (russia instanceof RegExp ? russia.test(r.name) : r.name === russia));
  assert.equal(chukotka.length, 1, `${id}: found the region 180° cuts`);

  assert.ok(seamDegrees(lines(chukotka, (g) => g)) > 3, `${id}: the source data really does carry the cut`);
  assert.ok(seamDegrees(lines(regions, outlineGeometry)) < 1e-3, `${id}: no outline runs along 180° on the globe`);

  // On the flat map 180° is the left and right edge of the sheet.
  const path = geoPath(geoEquirectangular().scale(180 / Math.PI).translate([0, 0]).precision(0));
  const d = path(outlineGeometry(chukotka[0].feature.geometry));
  let onEdge = 0;
  for (const line of d.split('M').slice(1)) {
    const points = line.replace('Z', '').split('L').map((s) => s.split(',').map(Number));
    for (let i = 1; i < points.length; i++) {
      if ([points[i - 1], points[i]].every(([x]) => Math.abs(Math.abs(x) - 180) < 1e-4)) onEdge += Math.abs(points[i][1] - points[i - 1][1]);
    }
  }
  assert.ok(onEdge < 1e-3, `${id}: no outline runs down the edge of the flat map`);

  // Everything not on the cut must survive, and untouched shapes stay as they are.
  const inland = regions.find((r) => (id === 'countries' ? r.key === 'FRA' : r.key.startsWith('FRA'))).feature.geometry;
  assert.equal(outlineGeometry(inland), inland, `${id}: shapes away from 180° are passed through`);
}

const box = { type: 'Polygon', coordinates: [[[180, 60], [180, 70], [170, 70], [170, 60], [180, 60]]] };
assert.deepEqual(outlineGeometry(box), { type: 'MultiLineString', coordinates: [[[180, 70], [170, 70], [170, 60], [180, 60]]] });
assert.deepEqual(geographicBorders([{ geometry: box }]).coordinates, outlineGeometry(box).coordinates);
assert.equal(outlineGeometry(null), null);
console.log('PASS no outline is drawn along the 180° cut, on the globe or the flat map');
