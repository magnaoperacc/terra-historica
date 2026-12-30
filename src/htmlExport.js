import { isBoxFocus } from './focus.js';
import { formatAtlasYear } from './atlas/model.js';
import { decodeState, encodeState, gzip } from './share.js';

// ---------------------------------------------------------------------------
// Interactive HTML export.
//
// The exported file is the app's own single-file build (the "viewer shell")
// with two scripts placed ahead of it: the geography this map needs, and the
// map itself. Imported by the offline build script too, so keep it free of
// anything that needs a browser at import time.
// ---------------------------------------------------------------------------

/** Present only in a real shell; a host's fallback page must not pass for one. */
export const SHELL_MARKER = '<meta name="terra-historica-viewer">';

/** The script that hands embedded, gzipped JSON to `geo.js` on first use. */
export function dataLoaderScript(payloads) {
  return `<script>
(function () {
  var P = ${JSON.stringify(payloads)};
  function decode(b64) {
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var ds = new DecompressionStream('gzip');
    return new Response(new Blob([bytes]).stream().pipeThrough(ds))
      .arrayBuffer()
      .then(function (buf) { return JSON.parse(new TextDecoder().decode(buf)); });
  }
  window.__TH_DATA__ = {};
  Object.keys(P).forEach(function (k) {
    var promise = null;
    Object.defineProperty(window.__TH_DATA__, k, {
      get: function () { if (!promise) promise = decode(P[k]); return promise; }
    });
  });
})();
</script>`;
}

/** Only what the map on screen needs travels. */
export function exportAssets({ detail, destination }) {
  if (destination === 'history') return ['countries', 'rivers', 'lakes', 'atlas-topology', 'atlas-metadata', 'atlas-waters'];
  return [detail, 'rivers', 'lakes', ...(destination === 'explore' ? ['country-profiles', 'world-bank-wdi'] : [])];
}

const escapeHTML = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const exportTitle = (state) => state.shareMeta?.title?.trim() || (state.destination === 'history' ? `The world in ${formatAtlasYear(state.atlasYear)}` : state.choropleth?.field) || 'Terra Historica map';

export const exportFilename = (title) =>
  `${title.replace(/[\\/:*?"<>|\s.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'terra-historica-map'}.html`;

/**
 * @param shell  the viewer shell's HTML
 * @param load   name → parsed asset, normally `loadData`
 * @param views  { map, globe } from each view's `getView()`, where it has one
 */
export async function buildHTMLExport(state, { shell, load, views = {}, flags }) {
  if (!shell.includes(SHELL_MARKER)) throw new Error('the map viewer is missing from this copy of Terra Historica');
  // A focus set at the other detail level is not drawn, and the geography that
  // would bring it back is not in the file.
  const focus = state.focus && !isBoxFocus(state.focus) && state.focus.detail && state.focus.detail !== state.detail
    && state.destination !== 'history' ? null : state.focus;
  const encoded = await encodeState({ ...state, focus }, { viewOnly: true, meta: state.shareMeta });
  // Prove the file will open before handing it over: the decoder has a size limit.
  try { await decodeState(encoded); } catch (error) {
    throw error instanceof RangeError ? new Error('this map holds more than 32 MB of data') : error;
  }

  const payloads = {};
  for (const name of exportAssets(state)) {
    payloads[name] = toBase64(await gzip(new TextEncoder().encode(JSON.stringify(await load(name)))));
  }
  const config = JSON.stringify({ state: encoded, views, flags }).replace(/</g, '\\u003c');
  // Function replacements throughout: `$&` in a title is text, not a pattern.
  return shell
    .replace('<head>', () => `<head><script>window.__TH_EXPORT__ = ${config};</script>${dataLoaderScript(payloads)}`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHTML(exportTitle(state))}</title>`);
}

/** The offline build carries its own shell; the hosted app fetches it when asked. */
export async function loadViewerShell() {
  const embedded = window.__TH_DATA__?.['viewer-shell'];
  if (embedded) return embedded;
  const response = await fetch('viewer-shell.html');
  if (!response.ok) throw new Error(`could not load the map viewer (HTTP ${response.status})`);
  return response.text();
}
