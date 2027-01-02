// Writes the atlas as compare_ohm.py reads it: the shapes on the map in a span
// of years, the lines any two of them share, and who was who.
//   node scripts/atlas/compare/export_atlas.mjs 1886 2026 work/atlas_span.json
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { feature } from 'topojson-client';
import { readOutlines } from '../../../src/atlas/outlines.js';
import { createAtlas } from '../../../src/atlas/frames.js';

const [from, to, out] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]];
const json = name => JSON.parse(readFileSync(new URL(`../../../public/data/atlas/${name}.json`, import.meta.url), 'utf8'));
const topology = json('world_topology'), meta = json('atlas_metadata');
const atlas = createAtlas(topology, meta), shapeOf = readOutlines(topology.outlines);

const shapes = {}, inland = {}, arcs = {}, years = {};
for (let year = from; year <= to; year++) {
  years[year] = atlas.frame(year).regions.map(r => ({ key: r.key, name: r.name, shape: r.atlas.shape, owner: r.atlas.ownerName || '', aliases: [r.atlas.entity.base_name, r.atlas.entity.wiki].filter(Boolean) }));
  for (const { shape } of years[year]) {
    if (shapes[shape]) continue;
    const g = shapeOf(shape);
    shapes[shape] = feature(topology, g).geometry.coordinates;
    inland[shape] = [...new Set(g.arcs.flat(2).map(a => (a < 0 ? ~a : a)).filter(a => topology.inland[a] === '1'))];
    for (const a of inland[shape]) arcs[a] ||= feature(topology, { type: 'LineString', arcs: [a] }).geometry.coordinates;
  }
}
writeFileSync(out, JSON.stringify({ from, to, years, shapes, inland, arcs }));
const land = JSON.parse(readFileSync(new URL('../../../public/data/ne_10m_admin_0_countries_dissolved.topo.json', import.meta.url), 'utf8'));
writeFileSync(join(dirname(out), 'land.json'), JSON.stringify(feature(land, Object.values(land.objects)[0])));
console.log(`${Object.keys(shapes).length} shapes, ${Object.keys(arcs).length} inland lines`);
