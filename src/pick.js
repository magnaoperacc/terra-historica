// ---------------------------------------------------------------------------
// Region hit-testing.
//
// The globe renders every region inside one merged mesh, so per-object
// raycasting is no longer available (and would be far too slow across 8,538
// province polygons). Instead the pointer ray is intersected analytically with
// the land sphere, and the resulting lng/lat is resolved through this index:
// a coarse degree grid of candidate bounding boxes plus an even-odd
// point-in-polygon test on the few candidates a cell holds.
// ---------------------------------------------------------------------------

const CELL_DEGREES = 4;
const COLUMNS = Math.ceil(360 / CELL_DEGREES);
const ROWS = Math.ceil(180 / CELL_DEGREES);

const cellIndex = (col, row) => row * COLUMNS + col;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function ringContains(ring, lng, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polygonContains(polygon, lng, lat) {
  if (!ringContains(polygon[0], lng, lat)) return false;
  for (let h = 1; h < polygon.length; h++) if (ringContains(polygon[h], lng, lat)) return false;
  return true;
}

function polygonsOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function bounds(polygon) {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const [lng, lat] of polygon[0]) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return [minLng, minLat, maxLng, maxLat];
}

/**
 * Build a lng/lat lookup over regions. `regions[i].feature` supplies geometry;
 * lookup() returns the index of the containing region, or -1.
 */
export function buildRegionIndex(regions) {
  const cells = new Array(COLUMNS * ROWS);
  const entries = [];
  regions.forEach((region, regionIndex) => {
    for (const polygon of polygonsOf(region.feature.geometry)) {
      const box = bounds(polygon);
      const entry = { regionIndex, polygon, area: (box[2] - box[0]) * (box[3] - box[1]) };
      const entryIndex = entries.push(entry) - 1;
      const colLow = clamp(Math.floor((box[0] + 180) / CELL_DEGREES), 0, COLUMNS - 1);
      const colHigh = clamp(Math.floor((box[2] + 180) / CELL_DEGREES), 0, COLUMNS - 1);
      const rowLow = clamp(Math.floor((box[1] + 90) / CELL_DEGREES), 0, ROWS - 1);
      const rowHigh = clamp(Math.floor((box[3] + 90) / CELL_DEGREES), 0, ROWS - 1);
      for (let row = rowLow; row <= rowHigh; row++) {
        for (let col = colLow; col <= colHigh; col++) {
          const key = cellIndex(col, row);
          (cells[key] || (cells[key] = [])).push(entryIndex);
        }
      }
    }
  });
  // Smallest polygon first, so an enclave wins over the territory around it.
  for (const bucket of cells) if (bucket) bucket.sort((a, b) => entries[a].area - entries[b].area);

  return function lookup(lng, lat) {
    const col = clamp(Math.floor((lng + 180) / CELL_DEGREES), 0, COLUMNS - 1);
    const row = clamp(Math.floor((lat + 90) / CELL_DEGREES), 0, ROWS - 1);
    const bucket = cells[cellIndex(col, row)];
    if (!bucket) return -1;
    for (const entryIndex of bucket) {
      const entry = entries[entryIndex];
      if (polygonContains(entry.polygon, lng, lat)) return entry.regionIndex;
    }
    return -1;
  };
}
