import { geoArea } from 'd3-geo';

// ---------------------------------------------------------------------------
// The "try an example" dataset.
//
// It is measured from the Natural Earth polygons the app already has loaded
// rather than shipped as a table, so it is real, self-describing, and cannot go
// stale or misrepresent a source. Land area also makes an honest choropleth:
// the values span six orders of magnitude, which is exactly the case the log
// and quantile scales exist for.
// ---------------------------------------------------------------------------

const EARTH_RADIUS_KM = 6371.0088;

export const EXAMPLE_FIELD = 'Land area (km²)';

export function exampleDataset(regions) {
  const data = {};
  for (const region of regions) {
    const area = geoArea(region.feature) * EARTH_RADIUS_KM ** 2;
    if (!Number.isFinite(area) || area <= 0) continue;
    // Keep sub-km² regions (Vatican) at 1 so the log scale's minimum stays positive.
    data[region.key] = { fields: [{ k: EXAMPLE_FIELD, v: String(Math.max(1, Math.round(area))) }] };
  }
  return data;
}

export const EXAMPLE_CHOROPLETH = {
  field: EXAMPLE_FIELD,
  kind: 'numeric',
  ramp: 'viridis',
  scale: 'log',
  min: null,
  max: null,
  midpoint: null,
  reverse: false,
  categoryColors: {}
};

// Set by the landing page's "Try an example dataset" button and consumed once
// by the workspace after its geography resolves.
let pending = false;
export function requestExample() { pending = true; }
export function consumeExample() {
  const wanted = pending;
  pending = false;
  return wanted;
}
