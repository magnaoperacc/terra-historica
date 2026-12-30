// ---------------------------------------------------------------------------
// Is this page an exported map?
//
// `htmlExport.js` writes `window.__TH_EXPORT__` into the head of the file it
// produces, ahead of the application. Everything that must behave differently
// in such a file asks here.
// ---------------------------------------------------------------------------

/**
 * { state, views, flags } in an exported file; null in the app itself. Beside an
 * AI assistant's chat there is also `host`: { theme, open } (worker/mapView.js in
 * Terra Cognita).
 */
export const exportedMap = globalThis.__TH_EXPORT__ || null;

/** No server behind this page: the offline build, or an exported map wherever it is hosted. */
export const isStandalone = !!exportedMap || (typeof location !== 'undefined' && location.protocol === 'file:');

const noStorage = { getItem: () => null, setItem() {}, removeItem() {} };

/**
 * The only way to browser storage. Browsers give every file:// page one shared
 * localStorage, so an exported map that touched it would read and rewrite the
 * projects of whoever opened it.
 */
export const storage = () => (exportedMap ? noStorage : localStorage);
