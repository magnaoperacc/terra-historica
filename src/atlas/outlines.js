// Outlines as the atlas files store them. Most polygons, an island or a steady
// state, recur in many shapes, so each is written once and shapes list them by
// number. Rings are joined by "/", and "12+3" is the run of arcs 12 13 14 15.

const packRing = ring => {
  const runs = [];
  for (let i = 0, j; i < ring.length; i = j + 1) {
    j = i;
    while (j + 1 < ring.length && ring[j + 1] === ring[j] + 1) j++;
    runs.push(j > i ? `${ring[i]}+${j - i}` : `${ring[i]}`);
  }
  return runs.join(' ');
};

const unpackRing = text => text.split(' ').flatMap(run => {
  const [first, more = 0] = run.split('+').map(Number);
  return Array.from({ length: more + 1 }, (_, i) => first + i);
});

/** TopoJSON geometries, all polygonal, as { polygons, shapes: [[id, ...numbers]] }. */
export function packOutlines(geometries) {
  const numbers = new Map();
  const shapes = geometries.map(g => [g.id, ...(g.type === 'Polygon' ? [g.arcs] : g.arcs || []).map(rings => {
    const text = rings.map(packRing).join('/');
    if (!numbers.has(text)) numbers.set(text, numbers.size);
    return numbers.get(text);
  })]);
  return { polygons: [...numbers.keys()], shapes };
}

/** The way back: a lookup from shape id to its TopoJSON geometry. */
export function readOutlines({ polygons, shapes }) {
  const rows = new Map(shapes.map(([id, ...list]) => [id, list]));
  const read = [];
  return id => {
    const list = rows.get(id);
    if (!list?.length) return null;
    return { type: 'MultiPolygon', id, arcs: list.map(n => (read[n] ||= polygons[n].split('/').map(unpackRing))) };
  };
}
