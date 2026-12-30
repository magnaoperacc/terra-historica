import { normalizeDataset } from './datasets.js';

export const DESTINATIONS = ['history', 'explore', 'create'];
export const DESTINATION_PANELS = { history: 'history', explore: 'explore', create: 'data' };

/** A document without a destination opens where its content belongs. */
export function destinationFor(state) {
  if (DESTINATIONS.includes(state.destination)) return state.destination;
  if (Object.values(state.sources?.series || {}).some(source => source?.kind === 'world-bank')) return 'explore';
  return hasUserContent(state) ? 'create' : 'history';
}

export function hasUserContent(scene) {
  return Object.keys(scene?.data || {}).length > 0 || scene?.timeline?.years?.length > 0
    || Object.keys(scene?.timeline?.series || {}).length > 0 || scene?.points?.length > 0;
}

// These are contexts inside the existing document, using the same renderers,
// importers and timeline. Camera, projection, theme and layers remain global,
// and so are the atlas year and lens, which only History uses.
export const SCENE_KEYS = ['data', 'timeline', 'choropleth', 'points', 'derived', 'sources', 'shareMeta', 'detail', 'frameIndex', 'selection', 'focus', 'atlas'];
export const sceneSlice = state => Object.fromEntries(SCENE_KEYS.map(key => [key, state[key]]));

/** Settle the geography a saved document or link asks for on one this app has. */
export const withKnownDetail = doc => ({ ...doc, detail: normalizeDataset(doc.detail) });
