// Colors the states so that no two neighbors match. Every year is read into one
// graph, so a country can keep a single color for all of its history.

import { createAtlas } from '../../src/atlas/frames.js';
import { readOutlines } from '../../src/atlas/outlines.js';
import { COLONY_SHADES, ERA, HUES, colorKey, empireOf } from '../../src/atlas/model.js';

const link = (graph, a, b) => {
  if (a === b) return;
  for (const [from, to] of [[a, b], [b, a]]) (graph.get(from) || graph.set(from, new Set()).get(from)).add(to);
};

/** Each year's frame, with every pair of its regions that share a line. */
export function eachBorder(topology, meta, visit) {
  const atlas = createAtlas(null, meta), shapeOf = readOutlines(topology.outlines), arcs = new Map();
  const arcsOf = shape => {
    if (!arcs.has(shape)) arcs.set(shape, [...new Set((shapeOf(shape)?.arcs || []).flat(2).map(a => (a < 0 ? ~a : a)))]);
    return arcs.get(shape);
  };
  for (const year of Object.keys(meta.years).map(Number)) {
    const frame = atlas.frame(year), on = new Map(), pairs = new Map();
    for (const region of frame.regions) {
      for (const arc of arcsOf(region.atlas.shape)) {
        const others = on.get(arc) || on.set(arc, []).get(arc);
        for (const other of others) pairs.set(`${other.key} ${region.key}`, [other, region]);
        others.push(region);
      }
    }
    visit(frame, [...pairs.values()]);
  }
}

/** { slot: color key -> index into HUES, step: polity -> index into COLONY_SHADES } */
export function colorAtlas(topology, meta) {
  const hueGraph = new Map(), shadeGraph = new Map(), weight = new Map(), wishes = new Map(), barred = new Map();
  // The empire a region is shown in on the empire lenses, which keep the empire's own color.
  const shownIn = ({ atlas: { era } }) => empireOf(era[ERA.ruler]) || empireOf(era[ERA.name]) || empireOf(era[ERA.bloc]);
  const bar = (region, neighbor) => {
    const empire = !shownIn(region) && shownIn(neighbor);
    if (!empire) return;
    for (const key of keys(region)) (barred.get(key) || barred.set(key, new Set()).get(key)).add(HUES.indexOf(empire.color));
  };
  // A colony also goes by its own name, for when territories are polities of their own.
  const keys = ({ key, atlas }) => (atlas.colony ? [colorKey(atlas.nation, key), key] : [colorKey(atlas.nation, key)]);
  eachBorder(topology, meta, (frame, pairs) => {
    for (const region of frame.regions) {
      const { nation, era, area } = region.atlas;
      for (const key of keys(region)) {
        weight.set(key, (weight.get(key) || 0) + area);
        if (!hueGraph.has(key)) hueGraph.set(key, new Set());
      }
      const empire = empireOf(nation) || empireOf(era[ERA.name]);
      if (empire) {
        const key = keys(region)[0], tally = wishes.get(key) || wishes.set(key, new Map()).get(key);
        const slot = HUES.indexOf(empire.color);
        tally.set(slot, (tally.get(slot) || 0) + area);
      }
    }
    for (const [a, b] of pairs) {
      bar(a, b);
      bar(b, a);
      for (const x of keys(a)) for (const y of keys(b)) link(hueGraph, x, y);
      if (a.atlas.colony && b.atlas.colony && a.atlas.nation === b.atlas.nation) link(shadeGraph, a.key, b.key);
    }
  });

  // Empires choose first, so they get their usual color; then the largest.
  const order = [...hueGraph.keys()].sort((a, b) => wishes.has(b) - wishes.has(a) || weight.get(b) - weight.get(a) || (a < b ? -1 : 1));
  const slot = {}, used = HUES.map(() => 0);
  for (const key of order) {
    const taken = new Set([...hueGraph.get(key)].map(other => slot[other]).concat(...(barred.get(key) || [])));
    const free = HUES.map((_, i) => i).filter(i => !taken.has(i));
    if (!free.length) throw new Error(`No color left for ${key}`);
    const wish = [...(wishes.get(key) || [])].sort((a, b) => b[1] - a[1]).map(([i]) => i).find(i => !taken.has(i));
    slot[key] = wish ?? free.reduce((best, i) => (used[i] < used[best] ? i : best));
    used[slot[key]]++;
  }

  const step = {};
  for (const key of [...shadeGraph.keys()].sort((a, b) => shadeGraph.get(b).size - shadeGraph.get(a).size || (a < b ? -1 : 1))) {
    const taken = new Set([...shadeGraph.get(key)].map(other => step[other]));
    const free = COLONY_SHADES.findIndex((_, i) => !taken.has(i));
    if (free < 0) throw new Error(`No shade left for ${key}`);
    step[key] = free;
  }
  return { slot, step };
}
