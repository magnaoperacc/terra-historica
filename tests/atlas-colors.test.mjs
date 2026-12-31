// No two neighbors share a color, in any year, on any lens that colors states
// one by one. The other lenses color by category, where matching is the point.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAtlas } from '../src/atlas/frames.js';
import { eachBorder } from '../scripts/atlas/color_atlas.mjs';
import { DEFAULT_ATLAS_VIEW, HUES, atlasStyle } from '../src/atlas/model.js';

const json = name => JSON.parse(readFileSync(new URL(`../public/data/atlas/${name}.json`, import.meta.url), 'utf8'));
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const apart = (a, b) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));

assert.equal(new Set(HUES).size, HUES.length);
const full = json('atlas_metadata'), topology = json('world_topology'), preview = json('preview');
const views = [
  { lens: 'distinct' }, { lens: 'distinct', seed: 7 }, { lens: 'distinct', colonies: false }, { lens: 'distinct', merge: true },
  { lens: 'empire_colonies' }, { lens: 'empire_colonies', seed: 7 }, { lens: 'empire_colonies', colonies: false }
].map(v => ({ ...DEFAULT_ATLAS_VIEW, ...v }));

for (const [name, topo, meta] of [['atlas', topology, full], ['preview', preview.topology, preview.meta]]) {
  const merged = createAtlas(null, meta), failures = new Map();
  eachBorder(topo, meta, (frame, pairs) => {
    for (const view of views) {
      const { moved, byKey } = view.merge ? merged.frame(frame.year, true) : { moved: new Map(), byKey: frame.byKey };
      for (const [a, b] of pairs) {
        const x = byKey.get(moved.get(a.key) || a.key), y = byKey.get(moved.get(b.key) || b.key);
        // One country in two records, as in a year of changing government, is not two neighbors.
        if (x === y || (x.atlas.nation && x.atlas.nation === y.atlas.nation && !x.atlas.colony && !y.atlas.colony)) continue;
        const [s, t] = [x, y].map(r => atlasStyle(r, view, 'light'));
        // Two parts of one empire share its color by design on the empire lens.
        if (view.lens === 'empire_colonies' && s.group === t.group && s.group !== 'Other states' && s.colony === t.colony) continue;
        if (apart(s.color, t.color) < 16) failures.set(`${view.lens}/${view.seed}/${view.colonies}/${view.merge}: ${x.name} ${s.color} | ${y.name} ${t.color}`, frame.year);
      }
    }
  });
  assert.equal(failures.size, 0, `${name}: ${failures.size} neighbors match, e.g.\n${[...failures].slice(0, 15).map(([text, year]) => `${year} ${text}`).join('\n')}`);
}
console.log('atlas color tests passed: no neighbors match');
