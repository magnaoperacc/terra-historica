import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// Support promises that a view-only link locks data, colours, scales and
// appearance while leaving the ways of looking at the map. Each control is
// rendered both ways, so a control that vanished for everyone fails too.
const vite = await createServer({ configFile: false, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const store = await vite.ssrLoadModule('/src/store.js');
  const { ExplorePanel } = await vite.ssrLoadModule('/src/ui/panels/ExplorePanel.jsx');
  const { AppearancePanel } = await vite.ssrLoadModule('/src/ui/panels/AppearancePanel.jsx');
  const { FieldSwitch } = await vite.ssrLoadModule('/src/ui/overlays/FieldSwitch.jsx');
  const { TimelinePanel } = await vite.ssrLoadModule('/src/ui/timeline/TimelinePanel.jsx');
  const { getState, set, commit, loadDocument, undo, redo } = store;

  const viewPanel = () => renderToStaticMarkup(h(ExplorePanel,
    { projections: { mercator: { label: 'Mercator' } }, hasFocus: false, onDraw() {}, drawing: false }, h(AppearancePanel)));
  const locked = ['Projection', 'Default land', 'Borders', 'Water', 'Reset all colors', 'Layers', 'Graticule', 'Rivers'];
  set({ destination: 'create', view: 'map', viewOnly: false });
  for (const label of locked) assert(viewPanel().includes(label), `an editable map offers ${label}`);
  set({ viewOnly: true });
  for (const label of locked) assert(!viewPanel().includes(label), `a view-only map does not offer ${label}`);
  assert(viewPanel().includes('Draw an area'));
  assert(viewPanel().includes('Make an editable copy'));
  set({ view: 'globe' });
  assert(viewPanel().includes('Rotations per minute'), 'a visitor can still turn the globe');
  for (const label of locked) assert(!viewPanel().includes(label), `a view-only globe does not offer ${label}`);
  console.log('PASS view-only locks projection, map colors and layers');

  const fields = [{ field: 'gdp', kind: 'numeric', coverage: 3 }, { field: 'bloc', kind: 'categorical', coverage: 3 }];
  const fieldSwitch = () => renderToStaticMarkup(h(FieldSwitch, { fields }));
  assert.equal(fieldSwitch(), '');
  set({ viewOnly: false });
  assert(fieldSwitch().includes('Showing'));

  const years = ['2000', '2001'], values = { USA: { 2000: '1', 2001: '2' } };
  const timeline = store.normalizeTimeline({ label: 'gdp', years, values, series: { gdp: { years, values }, pop: { years, values } } });
  set({ timeline });
  const dock = readOnly => renderToStaticMarkup(h(TimelinePanel, { readOnly }));
  assert(dock(false).includes('Switch which imported series'));
  assert(!dock(true).includes('Switch which imported series'));
  for (const label of ['aria-label="Play"', 'aria-label="Year"', 'sec / frame', 'Show numbers']) assert(dock(true).includes(label), `a visitor keeps ${label}`);
  console.log('PASS view-only keeps the shared measure and its playback');

  // An exported map is view-only as well, but keeps every way of looking at it.
  globalThis.__TH_EXPORT__ = { state: '' };
  vite.moduleGraph.invalidateAll();
  const exported = {
    store: await vite.ssrLoadModule('/src/store.js'),
    ...await vite.ssrLoadModule('/src/ui/panels/ExplorePanel.jsx'),
    ...await vite.ssrLoadModule('/src/ui/panels/AppearancePanel.jsx'),
    ...await vite.ssrLoadModule('/src/ui/overlays/FieldSwitch.jsx'),
    ...await vite.ssrLoadModule('/src/ui/timeline/TimelinePanel.jsx')
  };
  exported.store.set({ destination: 'create', view: 'map', viewOnly: true });
  const exportedView = renderToStaticMarkup(h(exported.ExplorePanel,
    { projections: { mercator: { label: 'Mercator' } }, hasFocus: false, onDraw() {}, drawing: false }, h(exported.AppearancePanel)));
  for (const label of ['Projection', 'Layers', 'Graticule', 'Rivers']) assert(exportedView.includes(label), `an exported map offers ${label}`);
  for (const label of ['Default land', 'Reset all colors', 'Make an editable copy', 'Subnational']) assert(!exportedView.includes(label), `an exported map does not offer ${label}`);
  assert(renderToStaticMarkup(h(exported.FieldSwitch, { fields })).includes('Showing'));
  exported.store.set({ timeline });
  assert(renderToStaticMarkup(h(exported.TimelinePanel, { readOnly: true })).includes('Switch which imported series'));
  delete globalThis.__TH_EXPORT__;
  console.log('PASS exported maps keep projection, layers and measures');

  // Opening a link pushes the visitor's previous map onto the undo history.
  const data = { USA: { fields: [{ k: 'gdp', v: '1' }] } };
  loadDocument({ data }, { viewOnly: true, projection: 'mercator' });
  undo(); redo();
  assert.deepEqual(getState().data, data, 'undo cannot step back past the shared map');
  assert.equal(getState().projection, 'mercator');
  set({ viewOnly: false });
  commit({ data: {} }); undo();
  assert.deepEqual(getState().data, data, 'undo works again in an editable copy');
  redo(); assert.deepEqual(getState().data, {});
  console.log('PASS view-only ignores undo and redo');
} finally {
  await vite.close();
}
