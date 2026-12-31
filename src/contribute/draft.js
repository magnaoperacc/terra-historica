import { useSyncExternalStore } from 'react';

// The report being written. It lives outside the panel so that closing the panel
// to look at the map, or stepping out to the atlas, does not lose it. It is never
// saved: it can hold someone's email address and large files.

const empty = {
  // `{ canvas, viewWidth, locate, polity, year }`: `locate` turns a point of the view, as it was then, into `[lng, lat]`.
  capture: null,
  strokes: [], // Lines drawn on the picture: `[[x, y], …]`, as fractions of the picture's width.
  name: '', from: '', to: '', yearsEdited: false,
  problem: '', source: '', contributorName: '', email: '',
  reference: null
};
let draft = empty;
const listeners = new Set();
const update = next => { draft = next; listeners.forEach(listener => listener()); };

export const getDraft = () => draft;
export const setDraft = patch => update({ ...draft, ...patch });
/** Starts another report. Who is reporting stays filled in. */
export const clearDraft = () => update({ ...empty, contributorName: draft.contributorName, email: draft.email });
export const hasDraft = () => !!(draft.capture || draft.problem.trim() || draft.reference);
export const useDraft = () => useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, getDraft);

/** A new picture brings its own polity and years, and drops the marks made on the last one. */
export function takeCapture(capture, borders) {
  const [from, to] = borders || [capture.year, capture.year];
  setDraft({ capture, strokes: [], name: capture.polity?.name || '', ...(draft.yearsEdited ? {} : { from: String(from), to: String(to) }) });
}
