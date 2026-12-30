import { formatCell, parseNumeric, prefixFor, valueFor, withPrefix } from './choropleth.js';

// ---------------------------------------------------------------------------
// The numbers drawn over the map.
//
// Two pure steps, shared by the on-screen overlay and by every export:
//
//   frameLabels — which regions get a number this frame, and what it reads
//   placeLabels — where each one goes, and which ones lose to a collision
//
// They are here rather than inside `ValueLabels` because an exported animation
// frame is a year the view is *not* showing. Reading the placement back off the
// live DOM — which is what the GIF encoder used to do — meant every frame of
// the animation carried the numbers of whichever year happened to be on screen,
// while the colours advanced underneath them.
// ---------------------------------------------------------------------------

/**
 * Capped because the province set is 4,596 regions and a screen full of
 * overlapping numbers is not a reading of the data; the largest values win.
 */
export const LABEL_LIMIT = 400;

/** Grid pitch for the collision buckets, in screen pixels. */
const CELL = 64;

/**
 * The labels one frame of the data asks for, largest value first.
 *
 * Driven by the coloured field rather than by the timeline specifically. The
 * timeline folds its active year into that same field, so animated data behaves
 * exactly as it always did, and an ordinary imported column gets numbers too.
 */
export function frameLabels(frameData, choropleth, regions, { compact = true, limit = LABEL_LIMIT, pointFor }) {
  const field = choropleth?.field;
  if (!field || !regions?.length) return [];
  // The unit belongs to the field, so a label reads the same as the legend.
  const prefix = prefixFor(choropleth, field);
  const rows = [];
  for (const region of regions) {
    const raw = valueFor(frameData[region.key], field);
    if (raw == null || raw === '') continue;
    const n = parseNumeric(raw);
    rows.push({
      region,
      text: withPrefix(formatCell(raw, compact), prefix),
      weight: n == null ? -Infinity : Math.abs(n)
    });
  }
  rows.sort((a, b) => b.weight - a.weight);
  return rows.slice(0, limit)
    .map(({ region, text }) => {
      const point = pointFor(region);
      return point && { key: region.key, text, lng: point[0], lat: point[1] };
    })
    .filter(Boolean);
}

/**
 * Where each label lands, and which ones are dropped.
 *
 * Labels arrive largest-value first, so a greedy pass keeps the significant
 * ones and drops whatever would collide with them. Without it Europe is an
 * unreadable stack of a dozen overlapping numbers. Boxes are bucketed into
 * every cell they touch, so a wide number is still compared against a neighbour
 * more than one cell away.
 *
 * `measure` returns the label's box as `{ w, h }` — from the DOM on screen, and
 * from a canvas when the frame being laid out is not the one showing.
 *
 * Returns only the survivors, each carrying the `index` it had in `labels` so a
 * caller holding parallel DOM nodes can tell which of them to hide.
 */
export function placeLabels(labels, { project, width, height, measure }) {
  const taken = new Map();
  const placed = [];
  labels.forEach((label, index) => {
    const point = project(label.lng, label.lat);
    if (!point) return;
    const box = measure(label, index);
    const [x, y] = point;
    if (!(x > -box.w && x < width + box.w && y > -box.h && y < height + box.h)) return;

    const rect = [x - box.w / 2, y - box.h / 2, x + box.w / 2, y + box.h / 2];
    const x0 = Math.floor(rect[0] / CELL), x1 = Math.floor(rect[2] / CELL);
    const y0 = Math.floor(rect[1] / CELL), y1 = Math.floor(rect[3] / CELL);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        for (const other of taken.get(`${gx},${gy}`) || []) {
          if (rect[0] < other[2] && rect[2] > other[0] && rect[1] < other[3] && rect[3] > other[1]) return;
        }
      }
    }
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const key = `${gx},${gy}`;
        if (!taken.has(key)) taken.set(key, []);
        taken.get(key).push(rect);
      }
    }
    placed.push({ index, key: label.key, text: label.text, x, y });
  });
  return placed;
}
