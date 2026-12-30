// Longest run of longitude between two points of a border. d3 joins points by a
// great circle, which bows this far by under 0.03° at the 49th parallel.
const STEP = 4;

/**
 * Put points back along the straight borders of a simplified, unquantized
 * topology. Simplifying drops every point on a line as redundant, but one along
 * a parallel is what keeps it there: with none, the US border with Canada is a
 * single 27° segment that bows more than half a degree north.
 */
export function straighten(topology) {
  return { ...topology, arcs: topology.arcs.map((arc) => arc.flatMap((point, i) => {
    if (!i) return [point];
    const [x, y] = arc[i - 1], parts = Math.ceil(Math.abs(point[0] - x) / STEP) || 1;
    return Array.from({ length: parts }, (_, n) => (n === parts - 1 ? point : [x + (point[0] - x) * (n + 1) / parts, y + (point[1] - y) * (n + 1) / parts]));
  })) };
}
