#!/usr/bin/env node
/**
 * Atlas build steps that need the app's own TopoJSON.
 *
 *   node scripts/atlas/pack_atlas.mjs inputs <workdir>
 *     Decode the app's land and the microstate outlines for build_atlas.py.
 *   node scripts/atlas/pack_atlas.mjs pack <workdir>/refined.json
 *     Simplify, quantize, and write public/data/atlas/.
 *   node scripts/atlas/pack_atlas.mjs waters <workdir>/waters.json
 *     Date the lakes and pack the old shorelines from build_waters.py.
 *   node scripts/atlas/pack_atlas.mjs colors
 *     Color the packed atlas so that no neighbors match.
 *   node scripts/atlas/pack_atlas.mjs preview
 *     Cut the landing page's years out of the packed atlas.
 */
import { createReadStream, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { packOutlines, readOutlines } from '../../src/atlas/outlines.js';
import { straighten } from './straighten.mjs';
import { dropHollow } from './hollow.mjs';
import { colorAtlas } from './color_atlas.mjs';
import { inlandLines } from '../../src/atlas/frames.js';
import { resolve } from 'node:path';
import { geoArea } from 'd3-geo';
import { feature, mesh, quantize } from 'topojson-client';
import { topology } from 'topojson-server';
import { presimplify, simplify } from 'topojson-simplify';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
// The years the landing page plays: tests/demo.test.mjs checks them.
const PREVIEW_YEARS = Array.from({ length: 11 }, (_, i) => 1900 + i * 10);
const OUT = resolve(ROOT, 'public/data/atlas');
const [, , command, target] = process.argv;
const read = path => JSON.parse(readFileSync(path, 'utf8'));

/** Outlines as one TopoJSON object, with a mark on every arc that is a border. */
function pack(features, weight, grid) {
  const topo = topology({
    shapes: { type: 'FeatureCollection', features: features.map(f => ({ type: 'Feature', id: f.shape, properties: {}, geometry: f.geometry })) },
    borders: { type: 'GeometryCollection', geometries: features.map(f => ({ type: 'MultiLineString', id: f.shape, coordinates: f.border })) }
  }, 1e6);
  // Every inland border is part of some shape's outline, so one mark per arc
  // says which parts of an outline to draw. Storing the lines again would add
  // 13 MB; hosting allows 25 MB for a file.
  const inland = new Set();
  const visit = arcs => { for (const a of arcs) if (Array.isArray(a)) visit(a); else inland.add(a < 0 ? ~a : a); };
  for (const g of topo.objects.borders.geometries) visit(g.arcs || []);
  delete topo.objects.borders;
  topo.inland = topo.arcs.map((_, i) => (inland.has(i) ? 1 : 0)).join('');
  return finish(topo, weight, grid);
}

/** Simplify, quantize, and store the outlines the short way. */
function finish({ inland, ...raw }, weight, grid) {
  const topo = dropHollow(quantize(straighten(simplify(presimplify(raw), weight)), grid));
  topo.inland = inland;
  topo.outlines = packOutlines(topo.objects.shapes.geometries);
  topo.objects = {};
  return topo;
}

function write(name, value) {
  const text = JSON.stringify(value);
  writeFileSync(resolve(OUT, name), text);
  console.log(name, (text.length / 1e6).toFixed(1), 'MB');
}

/** A few years for the landing page, coarser, so that it never loads the atlas. */
function writePreview(topo, meta) {
  const slices = [], years = {}, entities = {}, renumbered = new Map(), shapes = new Set();
  for (const year of PREVIEW_YEARS) {
    years[year] = { ...meta.years[year], events: [], slices: meta.years[year].slices.map(id => {
      if (!renumbered.has(id)) {
        const slice = meta.slices[id];
        renumbered.set(id, slices.push({ ...slice, id: slices.length }) - 1);
        entities[slice.eid] = meta.entities[slice.eid];
        shapes.add(slice.shape);
      }
      return renumbered.get(id);
    }) };
  }
  const shapeOf = readOutlines(topo.outlines);
  const features = [...shapes].filter(shapeOf).map(shape => {
    const outline = shapeOf(shape);
    return { shape, geometry: feature(topo, outline).geometry, border: feature(topo, inlandLines(outline, topo.inland)).geometry.coordinates };
  });
  write('preview.json', { topology: pack(features, 3e-3, 2e4), meta: { ...meta, slices, years, entities } });
}

if (command === 'inputs') {
  const topo = read(resolve(ROOT, 'public/data/ne_10m_admin_0_countries_dissolved.topo.json'));
  const countries = feature(topo, Object.values(topo.objects)[0]).features;
  const codeOf = f => f.properties.ADM0_A3 || f.properties.iso_a3 || f.properties.ISO_A3 || f.properties.adm0_a3 || f.id;
  const wanted = new Set(['microstates', 'outlines'].flatMap(key => read(resolve(ROOT, 'data/atlas/polity-rules.json'))[key].map(m => m[1])));
  const micro = countries.filter(f => wanted.has(codeOf(f)))
    .map(f => ({ type: 'Feature', properties: { code: codeOf(f), km2: Math.max(1, Math.round(geoArea(f) * 6371.0088 ** 2)) }, geometry: f.geometry }));
  if (micro.length !== wanted.size) throw new Error(`Found ${micro.length} of ${wanted.size} microstates; first feature: ${JSON.stringify(countries[0].properties)}`);
  mkdirSync(target, { recursive: true });
  writeFileSync(resolve(target, 'land.json'), JSON.stringify({ type: 'FeatureCollection', features: countries }));
  writeFileSync(resolve(target, 'microstates.json'), JSON.stringify({ type: 'FeatureCollection', features: micro }));
  // Present-day outlines that data/atlas/territories.json is built from.
  const states = read(resolve(ROOT, 'public/data/ne_10m_admin_1_states_provinces_sharp.topo.json'));
  const areas = [
    ...feature(states, Object.values(states.objects)[0]).features.filter(f => /^((US|CA)-[A-Z]{2}|UA-4[03]|RU-KDA|CL-AN|IN-AR|ES-CE|ES-ML)$/.test(f.properties.iso_3166_2)).map(f => [f.properties.iso_3166_2, f.geometry]),
    ...countries.filter(f => ['AUS', 'NZL', 'GRL', 'CHN', 'RUS', 'AZE'].includes(codeOf(f))).map(f => [codeOf(f), f.geometry])
  ].map(([code, geometry]) => ({ type: 'Feature', properties: { code }, geometry }));
  writeFileSync(resolve(target, 'areas.json'), JSON.stringify({ type: 'FeatureCollection', features: areas }));
  // Today's borders, for refine_borders.py: between countries, and between the
  // states or provinces of one. Where those are as small as a district, one lies
  // near any old border by chance, so they say nothing.
  const units = Object.values(states.objects)[0], sizes = new Map();
  for (const f of feature(states, units).features) {
    const { adm0_a3: country } = f.properties;
    sizes.set(country, [...(sizes.get(country) || []), geoArea(f) * 6371.0088 ** 2]);
  }
  const middle = list => list.sort((a, b) => a - b)[list.length >> 1];
  const lines = [
    mesh(topo, Object.values(topo.objects)[0], (a, b) => a !== b),
    mesh(states, units, (a, b) => a !== b && a.properties.adm0_a3 === b.properties.adm0_a3 && middle(sizes.get(a.properties.adm0_a3)) >= 4000)
  ];
  writeFileSync(resolve(target, 'modern.json'), JSON.stringify(lines.map(l => l.coordinates)));
  console.log(lines.map(l => l.coordinates.length).join(' and '), 'lines of present-day border');
  const lakes = read(resolve(ROOT, 'public/data/ne_10m_lakes_ranked.topo.json'));
  const large = feature(lakes, Object.values(lakes.objects)[0]).features.filter(f => f.properties.area_sqkm >= 100);
  writeFileSync(resolve(target, 'lakes.json'), JSON.stringify({ type: 'FeatureCollection', features: large }));
  console.log(`${areas.length} areas, ${large.length} lakes`);
  console.log(`${countries.length} land features, ${micro.length} microstates`);
} else if (command === 'pack') {
  // refine_borders.py has worked out which lines are shared, and which are borders.
  const records = [];
  for await (const line of createInterface({ input: createReadStream(target) })) records.push(JSON.parse(line));
  const [meta, { inland, ...raw }] = records;
  mkdirSync(OUT, { recursive: true });
  const topo = finish({ ...raw, inland }, Number(process.env.ATLAS_MIN_WEIGHT || 1e-6), 1e6);
  write('world_topology.json', topo);
  meta.colors = colorAtlas(topo, meta);
  write('atlas_metadata.json', meta);

  writePreview(topo, meta);
  console.log(topo.arcs.length, 'arcs,', topo.arcs.reduce((n, a) => n + a.length, 0), 'points,', (JSON.stringify(topo.outlines).length / 1e6).toFixed(1), 'MB of outlines');
} else if (command === 'waters') {
  const rules = read(resolve(ROOT, 'data/atlas/waters.json')), built = new Map(read(target).map(s => [s.id, s]));
  const packed = read(resolve(ROOT, 'public/data/ne_10m_lakes_ranked.topo.json'));
  const ranked = new Map(Object.values(packed.objects)[0].geometries.map(g => [g.properties.rank, g.properties]));
  // prepare-geography.mjs ranked the lakes by area; the same order finds each one's source row.
  const rows = read(resolve(ROOT, 'data/source/ne_10m_lakes.geojson')).features.map(f => ({ p: f.properties, area: geoArea(f) })).sort((a, b) => b.area - a.area);
  const named = ({ rank, name }) => { if (ranked.get(rank)?.name !== name) throw new Error(`Lake ${rank} is ${ranked.get(rank)?.name}, not ${name}`); return rank; };
  const natural = new Set(rules.natural.map(named)), lakes = {};
  rows.forEach(({ p }, i) => {
    if ((p.name_en || p.name || null) !== ranked.get(i + 1).name) throw new Error(`Lake ${i + 1} does not match its source`);
    if (p.year > 0 && !natural.has(i + 1)) lakes[i + 1] = [[p.year, null]];
  });
  for (const lake of rules.lakes) lakes[named(lake)] = lake.periods;
  // Features, because bare geometries lose their id and properties on the way in.
  const item = (geometry, id, properties = {}) => ({ type: 'Feature', id, properties, geometry });
  const collect = features => ({ type: 'FeatureCollection', features });
  const topo = topology({
    shapes: collect(rules.shapes.map(({ id, name, about, periods }) => item(built.get(id).geometry, id, { name, about, periods, area_sqkm: Number(built.get(id).area.toPrecision(2)) }))),
    shores: collect(rules.shapes.filter(({ id }) => built.get(id).shore).map(({ id }) => item(built.get(id).shore, id))),
    rivers: collect(rules.rivers.map(({ name, periods, line }) => item({ type: 'LineString', coordinates: line }, undefined, { name, periods })))
  }, 3e5);
  write('waters.json', { ...topo, lakes, today: rules.today.map(({ name, name_alt, periods }) => ({ name, name_alt, periods })) });
} else if (command === 'colors') {
  const topo = read(resolve(OUT, 'world_topology.json')), meta = read(resolve(OUT, 'atlas_metadata.json'));
  meta.colors = colorAtlas(topo, meta);
  write('atlas_metadata.json', meta);
  writePreview(topo, meta);
} else if (command === 'preview') {
  writePreview(read(resolve(OUT, 'world_topology.json')), read(resolve(OUT, 'atlas_metadata.json')));
} else {
  console.error('Usage: pack_atlas.mjs inputs <workdir> | pack <refined.json> | waters <waters.json> | colors | preview');
  process.exit(1);
}
