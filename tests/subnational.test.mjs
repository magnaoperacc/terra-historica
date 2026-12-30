import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// Subnational detail is offered in both destinations. World Bank indicators are
// national, so no route may leave one on screen over subdivision geography.
const vite = await createServer({ configFile: false, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { getState, set, commit, setDetail, undo, redo } = await vite.ssrLoadModule('/src/store.js');
  const { ExplorePanel } = await vite.ssrLoadModule('/src/ui/panels/ExplorePanel.jsx');
  const { ExplorerCountryDetail } = await vite.ssrLoadModule('/src/ui/panels/CountryExplorer.jsx');
  const { Tooltip } = await vite.ssrLoadModule('/src/ui/overlays/Tooltip.jsx');

  const button = () => renderToStaticMarkup(h(ExplorePanel, { projections: {}, hasFocus: false, onDraw() {}, drawing: false }))
    .match(/<button[^>]*>Subnational<\/button>/)?.[0];
  for (const destination of ['explore', 'create']) {
    set({ destination, viewOnly: false, atlas: null });
    assert(button(), `${destination} offers Subnational`);
    assert(!button().includes('disabled'), `${destination} can choose Subnational`);
  }
  set({ viewOnly: true }); assert(!button(), 'a view-only map keeps its detail');
  set({ viewOnly: false, destination: 'explore', atlas: { a: 'NY.GDP.MKTP.CD' }, detail: 'countries' });
  assert(button().includes('disabled'), 'a national indicator holds National');
  setDetail('provinces'); assert.equal(getState().detail, 'countries');
  console.log('PASS both destinations offer subnational detail');

  const box = { kind: 'box', west: 0, south: 0, east: 10, north: 10, name: '' };
  set({ atlas: null, selection: 'USA', focus: { kind: 'region', key: 'USA', detail: 'countries', name: 'United States' } });
  setDetail('provinces');
  assert.equal(getState().detail, 'provinces'); assert.equal(getState().selection, null);
  assert.equal(getState().focus, null, 'the focus a selection set goes with it');
  set({ focus: box }); setDetail('countries'); assert.deepEqual(getState().focus, box, 'a drawn area survives');
  set({ destination: 'create', focus: { kind: 'region', key: 'USA', detail: 'countries', name: 'United States' } });
  setDetail('provinces'); assert.equal(getState().focus.key, 'USA', 'Create keeps its focus across detail levels');

  // Clear an indicator, switch to subdivisions, then undo the clearing.
  set({ destination: 'explore', detail: 'countries', focus: null, atlas: { a: 'NY.GDP.MKTP.CD' } });
  commit({ atlas: null }); setDetail('provinces');
  undo(); assert(getState().atlas); assert.equal(getState().detail, 'countries', 'undo brings the indicator back on its own geography');
  redo(); assert.equal(getState().atlas, null);
  console.log('PASS indicators never land on subdivision geography');

  const region = { key: 'USA-3521', name: 'California', iso: 'US-CA', admin: 'USA-3521',
    feature: { properties: { adm0_a3: 'USA', admin: 'United States of America', type_en: 'State' } } };
  set({ atlas: null, detail: 'provinces' });
  const detail = renderToStaticMarkup(h(ExplorerCountryDetail, { region, onClose() {}, onFocus() {} }));
  assert(detail.includes('State · United States of America'));
  assert(detail.includes('About United States of America'), 'the guide is labelled as the country’s, not the state’s');
  assert(!detail.includes('About California'));
  const tip = renderToStaticMarkup(h(Tooltip, { hover: region.key, regionsByKey: new Map([[region.key, region]]) }));
  assert(tip.includes('State · United States of America')); assert(!tip.includes('World Bank'), 'no national figures under a state’s name');
  console.log('PASS subdivisions name their country');
} finally { await vite.close(); }
