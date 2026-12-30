import { feature } from 'topojson-client';

// ---------------------------------------------------------------------------
// Lakes, inland seas and rivers in the year on screen.
//
// Natural Earth draws the water of today. The atlas's own file says when each
// of its lakes was there, and adds shapes for water that has since gone or
// moved. Both views draw what this returns the way they draw any lake.
// ---------------------------------------------------------------------------

export const during = (periods, year) => !periods || periods.some(([from, to]) => year >= from && (to === null || year <= to));

export function createWaters(topology) {
  const { shapes, shores, rivers } = topology.objects;
  const shoreOf = new Map(shores.geometries.map(g => [g.id, feature(topology, g).geometry]));
  const extra = feature(topology, shapes).features.map(f => ({ ...f, shore: shoreOf.get(f.id) || null }));
  const courses = feature(topology, rivers).features;
  const lakeYears = f => (f.properties.rank ? topology.lakes[f.properties.rank] : f.properties.periods);
  const riverYears = f => f.properties.periods || topology.today.find(r => r.name === f.properties.name && r.name_alt === f.properties.name_alt)?.periods;

  // Few years differ, so one collection serves every year that shows the same
  // water. The views compare by identity and redraw only when it changes.
  const dated = (added, yearsOf) => {
    const sources = new WeakMap();
    return (collection, year) => {
      if (!collection) return collection;
      if (!sources.has(collection)) sources.set(collection, { all: [...collection.features, ...added], sets: new Map() });
      const { all, sets } = sources.get(collection);
      const features = all.filter(f => during(yearsOf(f), year));
      const key = all.map((f, i) => (yearsOf(f) && during(yearsOf(f), year) ? i : '')).filter(String).join();
      if (!sets.has(key)) sets.set(key, { ...collection, features, all });
      return sets.get(key);
    };
  };
  return { lakesIn: dated(extra, lakeYears), riversIn: dated(courses, riverYears) };
}
