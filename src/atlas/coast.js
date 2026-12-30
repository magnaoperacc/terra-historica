const MAX = 4096;
const cache = new WeakMap();
const ringsOf = land => { const g = land.geometry || land; return (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).flat(); };

/**
 * A polity's outline for highlights: its inland border, and the stretches of
 * the app's own Natural Earth coast that it holds. The atlas's shapes run a
 * little way out to sea, so their own edges are never drawn as a shore.
 */
export function atlasOutline(region, land) {
  const { feature, atlas: { border } } = region;
  if (!land) return border;
  if (!cache.has(feature)) cache.set(feature, { type: 'MultiLineString', coordinates: [...border.coordinates, ...coastWithin(feature.geometry, ringsOf(land))] });
  return cache.get(feature);
}

/** Runs of coast inside a shape, found by drawing it small and looking points up. */
function coastWithin(geometry, rings) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let west = 180, east = -180, south = 90, north = -90;
  for (const [outer] of polygons) for (const [x, y] of outer) {
    if (x < west) west = x; if (x > east) east = x; if (y < south) south = y; if (y > north) north = y;
  }
  if (east <= west || north <= south) return [];
  const scale = Math.min(MAX / (east - west), MAX / (north - south), 400);
  const width = Math.ceil((east - west) * scale) + 2, height = Math.ceil((north - south) * scale) + 2;
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.beginPath();
  for (const polygon of polygons) for (const ring of polygon) {
    ring.forEach(([x, y], i) => context[i ? 'lineTo' : 'moveTo']((x - west) * scale + 1, (north - y) * scale + 1));
    context.closePath();
  }
  context.fill('evenodd');
  const { data } = context.getImageData(0, 0, width, height);
  canvas.width = canvas.height = 0;
  const holds = ([x, y]) => x >= west && x <= east && y >= south && y <= north
    && data[(Math.round((north - y) * scale + 1) * width + Math.round((x - west) * scale + 1)) * 4 + 3] > 127;
  const lines = [];
  for (const ring of rings) {
    let line = null;
    for (const point of ring) {
      // The cut along 180° is not a shore.
      const seam = line && Math.abs(point[0]) > 179.99 && Math.abs(line.at(-1)[0]) > 179.99;
      if (holds(point) && !seam) { if (line) line.push(point); else line = [point]; }
      else { if (line?.length > 1) lines.push(line); line = holds(point) ? [point] : null; }
    }
    if (line?.length > 1) lines.push(line);
  }
  return lines;
}
