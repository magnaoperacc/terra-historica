import { feature } from 'topojson-client';

const size = ring => Math.abs(ring.reduce((sum, [x, y], i) => { const [a, b] = ring[i ? i - 1 : ring.length - 1]; return sum + a * y - x * b; }, 0)) / 2;

/** Whether a polygon's holes, given as rings of arcs, take up all the land inside its outer ring. */
export function isHollow(topology, rings) {
  if (rings.length < 2) return false;
  const [outer, ...holes] = feature(topology, { type: 'Polygon', arcs: rings }).geometry.coordinates.map(size);
  return holes.reduce((sum, hole) => sum + hole, 0) >= outer;
}

/**
 * Leave out polygons with no land in them. Simplifying moves each ring on its
 * own, so a scrap a few kilometres wide can end up smaller than its holes. d3
 * takes such a polygon for the whole world and paints over every state.
 */
export function dropHollow(topology) {
  const geometries = topology.objects.shapes.geometries.map(g => (g.type === 'MultiPolygon'
    ? { ...g, arcs: g.arcs.filter(rings => !isHollow(topology, rings)) } : g));
  return { ...topology, objects: { ...topology.objects, shapes: { ...topology.objects.shapes, geometries } } };
}
