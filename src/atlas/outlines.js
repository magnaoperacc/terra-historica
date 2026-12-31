// Outlines as the atlas files store them. Most polygons, an island or a steady
// state, recur in many shapes, so each is written once and shapes list them by
// number. Neighbours and later years also share long runs of arcs, so a pair of
// arcs seen often is written once and named by a number of its own, and so are
// pairs of pairs. Such numbers start at `first`; pair n is entries 2n and 2n + 1
// of `pairs`. As in TopoJSON, ~n is n backwards. Rings are joined by "/", and
// "12+3" is the run of numbers 12 13 14 15.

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

// A pair must save more than writing it down costs.
const OFTEN = 4;

/** Name the pairs that recur in rings, most frequent first, rewriting the rings. */
function pairUp(rings, first) {
  const pairs = [], SPAN = 2 ** 25, HALF = SPAN / 2;
  const code = (a, b) => (a + HALF) * SPAN + b + HALF;
  // The same two arcs walked the other way are the same pair.
  const key = (a, b) => Math.min(code(a, b), code(~b, ~a));
  for (let least = Infinity; ;) {
    const counts = new Map();
    let most = 0;
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) {
        const k = key(ring[i - 1], ring[i]), n = (counts.get(k) || 0) + 1;
        counts.set(k, n);
        if (n > most) most = n;
      }
    }
    if (most < OFTEN) return pairs;
    least = Math.max(OFTEN, Math.min(least, most) / 2);
    const named = new Map();
    for (const ring of rings) {
      let n = 0;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[i + 1], k = i + 1 < ring.length ? key(a, b) : null;
        if (k === null || counts.get(k) < least) { ring[n++] = a; continue; }
        const ahead = code(a, b) === k;
        if (!named.has(k)) {
          named.set(k, first + pairs.length / 2);
          pairs.push(...(ahead ? [a, b] : [~b, ~a]));
        }
        ring[n++] = ahead ? named.get(k) : ~named.get(k);
        i++;
      }
      ring.length = n;
    }
  }
}

/** TopoJSON geometries, all polygonal, as { polygons, shapes: [[id, ...numbers]], first, pairs }. */
export function packOutlines(geometries) {
  const numbers = new Map(), unique = [];
  const shapes = geometries.map(g => [g.id, ...(g.type === 'Polygon' ? [g.arcs] : g.arcs || []).map(rings => {
    const text = rings.map(packRing).join('/');
    if (!numbers.has(text)) { numbers.set(text, numbers.size); unique.push(rings.map(ring => [...ring])); }
    return numbers.get(text);
  })]);
  const rings = unique.flat();
  let first = 0;
  for (const ring of rings) for (const arc of ring) first = Math.max(first, (arc < 0 ? ~arc : arc) + 1);
  const pairs = pairUp(rings, first);
  return { polygons: unique.map(polygon => polygon.map(packRing).join('/')), shapes, first, pairs };
}

/** The way back: a lookup from shape id to its TopoJSON geometry. */
export function readOutlines({ polygons, shapes, first = Infinity, pairs = [] }) {
  const rows = new Map(shapes.map(([id, ...list]) => [id, list]));
  const read = [];
  const spell = (number, out) => {
    const back = number < 0, n = back ? ~number : number;
    if (n < first) { out.push(number); return; }
    const a = pairs[2 * (n - first)], b = pairs[2 * (n - first) + 1];
    spell(back ? ~b : a, out);
    spell(back ? ~a : b, out);
  };
  const ringOf = text => { const out = []; for (const n of unpackRing(text)) spell(n, out); return out; };
  return id => {
    const list = rows.get(id);
    if (!list?.length) return null;
    return { type: 'MultiPolygon', id, arcs: list.map(n => (read[n] ||= polygons[n].split('/').map(ringOf))) };
  };
}
