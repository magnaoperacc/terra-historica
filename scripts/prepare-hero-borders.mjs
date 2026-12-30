#!/usr/bin/env node
// The landing page's top globe plays the same decades as the demo below it, at
// a size where a coarse outline is all that shows. This cuts them out of the
// packed atlas into one small file: shared arcs, and for each year the shapes
// on the map with the color each polity has in the app's own coloring.
//
//   npm run prepare:hero

import { readFileSync, writeFileSync } from 'node:fs';
import { quantize } from 'topojson-client';
import { topology } from 'topojson-server';
import { filter, filterWeight, planarRingArea, presimplify, simplify } from 'topojson-simplify';
import { createAtlas } from '../src/atlas/frames.js';
import { atlasStyle } from '../src/atlas/model.js';
import { straighten } from './atlas/straighten.mjs';
import { DEMO_VIEW } from '../src/site/demo.js';

const OUT = new URL('../src/site/hero-borders.json', import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(`../public/data/atlas/${name}.json`, import.meta.url), 'utf8'));

// Degrees² of simplification tolerance, and the smallest ring worth keeping.
const TOLERANCE = 0.12;
const MIN_AREA = 1.5;

const { topology: packed, meta } = read('preview');
const atlas = createAtlas(packed, meta);
const shapes = new Map(), placed = {};
for (const year of Object.keys(meta.years).map(Number)) {
  placed[year] = atlas.frame(year).regions.map((region) => {
    const { shape } = region.atlas;
    shapes.set(shape, { type: 'Feature', id: shape, properties: {}, geometry: region.feature.geometry });
    return [shape, ...['light', 'dark'].map((theme) => atlasStyle(region, DEMO_VIEW, theme).color)];
  });
}

let topo = topology({ shapes: { type: 'FeatureCollection', features: [...shapes.values()] } });
topo = simplify(presimplify(topo), TOLERANCE);
topo = quantize(straighten(filter(topo, filterWeight(topo, MIN_AREA, planarRingArea))), 3600);

const geometries = topo.objects.shapes.geometries.filter((g) => g.type && g.arcs?.length);
const index = new Map(geometries.map((g, i) => [g.id, i]));
const years = Object.fromEntries(Object.entries(placed).map(([year, list]) => [year,
  list.filter(([shape]) => index.has(shape)).map(([shape, ...colors]) => [index.get(shape), ...colors])]));
const json = JSON.stringify({
  type: 'Topology', transform: topo.transform, arcs: topo.arcs, objects: {},
  shapes: geometries.map(({ type, arcs }) => ({ type, arcs })), years
});
writeFileSync(OUT, json);
console.log(`WROTE hero-borders.json: ${geometries.length} shapes, ${topo.arcs.reduce((n, a) => n + a.length, 0)} points, ${(json.length / 1024).toFixed(0)} KB`);
