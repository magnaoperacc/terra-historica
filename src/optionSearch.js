// The searchable dropdown's rules, kept apart from React so node can test them.

/** Fold case, accents and the typographic signs nobody types. */
const fold = (text) => String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[‘’]/g, "'").replace(/×/g, 'x').replace(/[−–—]/g, '-');

/** Options whose label contains every typed word, in their original order. */
export function filterOptions(options, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return options.filter(({ label }) => {
    const text = fold(label);
    return words.every((word) => text.includes(word));
  });
}

/** The next enabled option from `index`, wrapping; -1 when there is none. */
export function stepActive(options, index, delta) {
  const count = options.length;
  let next = index < 0 && delta < 0 ? 0 : index;
  for (let tries = 0; tries < count; tries++) {
    next = (next + delta + count) % count;
    if (!options[next].disabled) return next;
  }
  return -1;
}

const EDGE = 8, GAP = 4, PHONE = 600;

/**
 * Where the list goes, given its button and the visible part of the page. On a
 * phone it is a sheet pinned to the top, because the on-screen keyboard takes
 * the bottom half and usually covers the button itself.
 */
export function placePopup(rect, view) {
  const right = view.left + view.width, bottom = view.top + view.height;
  if (view.width <= PHONE) {
    return { left: view.left + EDGE, width: view.width - EDGE * 2, top: view.top + EDGE, maxHeight: view.height - EDGE * 2 };
  }
  const width = Math.min(Math.max(rect.width, 240), view.width - EDGE * 2);
  const left = Math.max(view.left + EDGE, Math.min(rect.left, right - EDGE - width));
  const below = bottom - EDGE - rect.bottom - GAP, above = rect.top - GAP - view.top - EDGE;
  return below >= 280 || below >= above
    ? { left, width, top: rect.bottom + GAP, maxHeight: Math.min(360, below) }
    : { left, width, bottomEdge: rect.top - GAP, maxHeight: Math.min(360, above) };
}
