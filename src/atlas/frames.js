import { feature, mergeArcs } from 'topojson-client';
import { loadData } from '../geo.js';
import { ATLAS_END, ATLAS_START, ERA, entityEra, isColonyEra } from './model.js';
import { readOutlines } from './outlines.js';
import { createWaters } from './waters.js';
import { ATLAS_SOURCES, atlasCoverage } from './sources.js';

// ---------------------------------------------------------------------------
// The historical atlas as frames.
//
// The data stores one outline per slice of a polity's life and, for each year,
// which slices are on the map. A frame turns that list into the region contract
// the rest of the app uses: { key, name, feature }. Decoded outlines are kept
// and reused, so stepping a year only touches what changed.
// ---------------------------------------------------------------------------

const EMPTY = { type: 'MultiLineString', coordinates: [] };

/**
 * d3 reads rings as spherical and takes the inside to be on a clockwise ring's
 * right. The builder writes GeoJSON order, so every ring is turned by its
 * planar area: outer rings clockwise, holes the other way.
 */
export function wind(geometry) {
  const signed = ring => ring.reduce((sum, [x, y], i) => { const [px, py] = ring[i ? i - 1 : ring.length - 1]; return sum + px * y - x * py; }, 0);
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  for (const rings of polygons) rings.forEach((ring, i) => { if ((signed(ring) > 0) === (i === 0)) ring.reverse(); });
  return geometry;
}

/**
 * The part of an outline that is a border rather than a shore. The file marks
 * which arcs run inland; a ring breaks wherever it meets the sea.
 */
export function inlandLines(shape, inland) {
  const lines = [];
  for (const ring of (shape.type === 'Polygon' ? [shape.arcs] : shape.arcs).flat()) {
    let line = null;
    for (const arc of ring) {
      if (inland[arc < 0 ? ~arc : arc] === '1') { if (!line) lines.push(line = []); line.push(arc); } else line = null;
    }
  }
  return { type: 'MultiLineString', arcs: lines };
}

/** Without a topology the frames say who was on the map but not where, which is all worker/history.js needs. */
export function createAtlas(topology, meta, waters = null) {
  const shapeOf = topology && readOutlines(topology.outlines);
  const decoded = new Map();
  const outline = id => {
    if (!topology) return { feature: null, border: EMPTY };
    let hit = decoded.get(id);
    if (!hit) {
      const g = shapeOf(id);
      const geometry = g?.type ? wind(feature(topology, g).geometry) : null;
      decoded.set(id, hit = { feature: geometry && { type: 'Feature', properties: {}, geometry }, border: g?.type ? feature(topology, inlandLines(g, topology.inland)).geometry : EMPTY });
    }
    return hit;
  };

  // Who owns what: a ruler named in an era, and the states that spoke for it.
  const owners = meta.owners || {};
  const nationOf = new Map();
  for (const [ruler, ids] of Object.entries(owners)) for (const id of ids) if (!nationOf.has(id)) nationOf.set(id, ruler);
  function link(regions) {
    const present = new Map(regions.map(r => [r.key, r]));
    for (const { key, name, atlas } of regions) {
      const ruler = atlas.colony ? atlas.era[ERA.ruler] : '';
      const owner = present.get(owners[ruler]?.find(id => id !== key && present.has(id)));
      atlas.owner = owner?.key || null;
      atlas.ownerName = owner?.name || '';
      atlas.nation = nationOf.get(atlas.owner || key) || ruler || null;
      if (owner) owner.atlas.holds.push({ key, name, area: atlas.area });
    }
    for (const { atlas } of regions) atlas.holds.sort((a, b) => b.area - a.area);
  }

  /** One year with every possession drawn as part of its owner. */
  const joined = new Map();
  function mergeRegions(regions) {
    const moved = new Map();
    const merged = regions.filter(r => !r.atlas.owner).map(region => {
      const parts = [region, ...regions.filter(r => r.atlas.owner === region.key)];
      if (parts.length === 1) return region;
      parts.slice(1).forEach(part => moved.set(part.key, region.key));
      const key = parts.map(p => p.atlas.shape).join();
      let hit = joined.get(key);
      if (!hit && !topology) hit = { feature: null, border: EMPTY };
      if (!hit) {
        const whole = mergeArcs(topology, parts.map(p => shapeOf(p.atlas.shape)));
        hit = { feature: { type: 'Feature', properties: {}, geometry: wind(feature(topology, whole).geometry) }, border: feature(topology, inlandLines(whole, topology.inland)).geometry };
        joined.set(key, hit);
        if (joined.size > 200) joined.delete(joined.keys().next().value);
      }
      return { ...region, feature: hit.feature, atlas: { ...region.atlas, border: hit.border, core: region.atlas.area,
        area: parts.reduce((sum, p) => sum + p.atlas.area, 0), from: Math.max(...parts.map(p => p.atlas.from)), to: Math.min(...parts.map(p => p.atlas.to)) } };
    });
    return { merged, moved };
  }

  // The years each polity is really on the map; some leave and come back.
  const spans = new Map();
  for (const slice of meta.slices) {
    const span = spans.get(slice.eid);
    if (!span) spans.set(slice.eid, [slice.syr, slice.eyr]);
    else { span[0] = Math.min(span[0], slice.syr); span[1] = Math.max(span[1], slice.eyr); }
  }
  const index = Object.entries(meta.entities).map(([id, entity]) => {
    const [from, to] = spans.get(id);
    const aliases = [...new Set([...entity.eras.map(era => era[ERA.name]), entity.base_name])];
    return { id, name: entity.base_name, from, to, aliases, text: aliases.join(' | ').toLowerCase() };
  });

  const cache = new Map();
  function frame(year, merge = false) {
    const cacheKey = merge ? `${year}+` : year;
    const hit = cache.get(cacheKey);
    if (hit) return hit;
    if (merge) {
      const plain = frame(year), { merged, moved } = mergeRegions(plain.regions);
      const byKey = new Map(merged.map(r => [r.key, r]));
      return keep(cacheKey, { ...plain, regions: merged, byKey, moved, changed: new Set([...plain.changed].filter(key => byKey.has(key))) });
    }
    const record = meta.years[year];
    if (!record) throw new Error(`No atlas map for ${year}`);
    const before = new Set((meta.years[year - 1] || record).slices);
    const regions = [], changed = new Set();
    for (const id of record.slices) {
      const slice = meta.slices[id], entity = meta.entities[slice.eid], shape = outline(slice.shape);
      if (topology && !shape.feature) continue;
      const era = entityEra(entity, year);
      if (!before.has(id)) changed.add(slice.eid);
      regions.push({
        key: slice.eid, name: era[ERA.name], iso: '', admin: '', feature: shape.feature,
        atlas: { entityId: slice.eid, entity, era, area: slice.area, from: slice.syr, to: slice.eyr, point: slice.pt, shape: slice.shape, border: shape.border, colony: isColonyEra(era), holds: [] }
      });
    }
    link(regions);
    return keep(cacheKey, {
      year, regions, changed, byKey: new Map(regions.map(r => [r.key, r])), moved: new Map(),
      era: record.era, events: record.events, coverage: atlasCoverage(year), credits: ATLAS_SOURCES
    });
  }
  function keep(key, result) {
    cache.set(key, result);
    if (cache.size > 24) cache.delete(cache.keys().next().value);
    return result;
  }
  return { meta, index, spans, frame, waters: waters && createWaters(waters) };
}

let loading = null;
export function loadAtlas() {
  loading ||= Promise.all([loadData('atlas-topology'), loadData('atlas-metadata'), loadData('atlas-waters')])
    .then(files => createAtlas(...files))
    .catch(error => { loading = null; throw error; });
  return loading;
}

/** The handful of years on the landing page, a small file of its own. */
export const loadAtlasPreview = () => loadData('atlas-preview').then(({ topology, meta }) => createAtlas(topology, meta));

/** Search every polity, whatever the year. */
export function searchAtlas(index, query, year) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const alive = item => year >= item.from && year <= item.to;
  return index.filter(item => item.text.includes(q))
    .sort((a, b) => b.aliases.some(n => n.toLowerCase().startsWith(q)) - a.aliases.some(n => n.toLowerCase().startsWith(q))
      || alive(b) - alive(a) || (b.to - b.from) - (a.to - a.from))
    .slice(0, 10)
    .map(item => ({ ...item, match: item.aliases.find(n => n.toLowerCase().includes(q)) }));
}

/** The year to open for a search hit: this one if the polity is on the map, else its nearest. */
export function yearFor(atlas, id, year, name) {
  const runs = atlas.meta.slices.filter(s => s.eid === id).map(s => [s.syr, s.eyr]);
  const eras = atlas.meta.entities[id].eras.filter(era => era[ERA.name] === name);
  const fits = (from, to) => (name && eras.length ? eras.map(e => [Math.max(from, e[0]), Math.min(to, e[1])]).filter(([a, b]) => a <= b) : [[from, to]]);
  let best = null;
  for (const [from, to] of runs.flatMap(([a, b]) => fits(a, b))) {
    const y = Math.max(from, Math.min(to, year));
    if (best === null || Math.abs(y - year) < Math.abs(best - year)) best = y;
  }
  return best ?? atlas.spans.get(id)[0];
}

/** Polity names, largest territory first, for the label overlay. */
export const nameLabels = frame => frame.regions
  .map(r => ({ key: r.key, text: r.name, lng: r.atlas.point[0], lat: r.atlas.point[1], area: r.atlas.area }))
  .sort((a, b) => b.area - a.area);

export const atlasYears = (from, to, step = 1) => {
  const years = [];
  for (let y = Math.max(ATLAS_START, from); y <= Math.min(ATLAS_END, to); y += step) years.push(y);
  return years;
};
