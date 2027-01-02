import { PixelMapPanel } from './ui/panels/PixelMapPanel.jsx';
import { exportPixelPNG } from './pixelPng.js';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MapView, { PROJECTIONS } from './MapView.jsx';
import { useStore, set, undo, redo, getState, loadDocument, viewDocument, leaveView, keepViewedCopy, commit, normalizeTimeline, normalizeRotation, setFocus, setDetail, clearFocus, clearSelection, putSeries, createProject, switchDestination } from './store.js';
import { loadData, loadLand, loadRegions, loadRaw, labelPoint, regionCentroid } from './geo.js';
import { clampIndex, hasTimeline, timelineExtent, timelineFrame, yearAt } from './timeline.js';
import { codesTemplateCSV, csvToData, csvToTimeline, dataToCSV, isTimelineCSV, timelineTemplateCSV, mergeDataPatch, parseCSV } from './parsers.js';
import { decodeState, sanitizePayload } from './share.js';
import { createShareLink, loadSavedMap } from './savedMap.js';
import { getMapPalette } from './palette.js';
import { dimOutsideFocus, focusFor, focusForBox, focusMembership, isBoxFocus, normalizeFocus, resolveFocus } from './focus.js';
import { analyzeFields, analyzeFrameFields, buildColorModel, defaultChoropleth, suggestScale } from './choropleth.js';
import {
  SearchBox, RegionPanel, Tooltip, TimelinePanel, ThemeSwitch, SharePanel, HistoryButtons, Toast,
  download, downloadBlob, DataPanel, ChoroplethPanel, Legend, AppearancePanel, ValueLabels,
  WorkPanel, WorkNav, ExplorePanel, Onboarding, FocusBar, FieldSwitch, NumbersPanel
} from './ui.jsx';
import { exportedMap, isStandalone } from './exportedMap.js';
import { buildHTMLExport, exportFilename, exportTitle, loadViewerShell } from './htmlExport.js';
import { loadWorldBank } from './worldBankCache.js';
import { CSVPreview } from './ui/overlays/CSVPreview.jsx';
import { ResponsiveBrand } from './site/Brand.jsx';
import { consumeExample, exampleDataset, EXAMPLE_CHOROPLETH } from './example.js';
import { GIF_MAX_WIDTH, composeFrame, createGIFWriter, createWebMWriter, webmSupported, canvasToDataURL, labelFont, loadImage, readChrome, EXPORT_FORMATS } from './exporter.js';
import { frameLabels, placeLabels } from './labels.js';
import { ProjectsPanel } from './ui/panels/ProjectsPanel.jsx';
import logoMarkLight from './assets/logo-mark-light.svg';
import logoMarkDark from './assets/logo-mark-dark.svg';

import { DESTINATION_PANELS, destinationFor } from './workspace.js';
import { ProjectsMenu } from './ui/common/ProjectsMenu.jsx';
import { HelpLink } from './ui/common/HelpLink.jsx';
import { CopyableBlock } from './ui/common/CopyButton.jsx';
import { copyText } from './copyText.js';
import { CountryExplorer, ExplorerCountryDetail } from './ui/panels/CountryExplorer.jsx';
import { sourceCredits, observationCSV } from './worldBank.js';
import { normalizeDataset } from './datasets.js';
import { exporting as serving, useExportService } from './exportService.js';
import { atlasCSV } from './atlas/csv.js';
import { atlasYears, loadAtlas, nameLabels } from './atlas/frames.js';
import { buildAtlasColorModel } from './atlas/colors.js';
import { ATLAS_END, clampAtlasYear, formatAtlasYear, mergesTerritories, normalizeAtlasView } from './atlas/model.js';
import { ATLAS_SOURCES } from './atlas/sources.js';
import { AtlasCredit, AtlasInspector, AtlasLegend, AtlasPanel, AtlasSearch, AtlasTimeline } from './ui/atlas/AtlasPanels.jsx';
import { useFeatureFlags, refreshFeatureFlags } from './features.js';
import { detectWebGL } from './webgl.js';
import { navigate } from './router.js';
import { ContributePanel } from './contribute/ContributePanel.jsx';

const AdminPortal = lazy(() => import('./ui/panels/AdminPortal.jsx'));
const GlobeView = lazy(() => import('./GlobeView.jsx'));

// Sheets that open over the right of the stage, on either destination.
const NO_REGIONS = [];
const UTILITY_PANELS = ['view', 'export'];

/** `contribute` is `public` or `owner` where the atlas is open for reporting a border: the map and its timeline, without the rest. */
export default function App({ contribute = null }) {
  const homePanel = contribute ? 'contribute' : null;
  const featureFlags = useFeatureFlags();
  const s = useStore((x) => x);
  const [globeMounted, setGlobeMounted] = useState(false);
  useEffect(() => {
    if (s.webglOk && s.view === 'globe') setGlobeMounted(true);
  }, [s.webglOk, s.view]);
  const [landRegions, setLandRegions] = useState([]);
  // History draws its own territories over present-day land. Everything that
  // reads or paints "the regions" sees the year's polities instead.
  const historical = s.destination === 'history';
  const [atlas, setAtlas] = useState(null);
  const [land, setLand] = useState(null);
  const [atlasError, setAtlasError] = useState('');
  const mergeOwned = mergesTerritories(s.atlasView);
  const atlasFrame = useMemo(() => (historical && atlas && land ? atlas.frame(s.atlasYear, mergeOwned) : null), [historical, atlas, land, s.atlasYear, mergeOwned]);
  // A territory that was picked, then merged, is its owner from here on.
  useEffect(() => {
    const owner = atlasFrame?.moved.get(s.selection);
    if (owner) set({ selection: owner });
  }, [atlasFrame, s.selection]);
  const regions = historical ? atlasFrame?.regions || NO_REGIONS : landRegions;
  const focusDetail = historical ? 'history' : s.detail;
  // An exported map holds one detail level, so nothing may load until the map
  // inside the file has said which.
  const [opening, setOpening] = useState(!!exportedMap);
  // Views the file arrives already pointed at, where fitting the focus must not
  // move them again.
  const framedViews = useRef(new Set());
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [rivers, setRivers] = useState(null);
  const [lakes, setLakes] = useState(null);
  const [hover, setHover] = useState(null);
  const [named, setNamed] = useState(null);
  const namedRef = useRef(null);
  const [toast, setToast] = useState('');
  const [loading, setLoading] = useState(true);
  // An ordinary visit opens on the panel of the destination last used. A link
  // arrives already composed — its sharer chose the view, and `applyPayload`
  // decides what (if anything) should be open.
  const [panel, setPanel] = useState(() => {
    if (exportedMap) return null;
    if (contribute) return homePanel;
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('admin') === '1') return 'admin';
    if (typeof location !== 'undefined' && /^#[dm]=/.test(location.hash)) return null;
    return DESTINATION_PANELS[getState().destination] || 'explore';
  });
  useEffect(() => {
    if ((!featureFlags.timeline && panel === 'timeline') || (s.viewOnly && panel === 'admin')) setPanel(null);
    if (!featureFlags.timeline && !historical) set({ playing: false });
    if (!featureFlags.export_to_url) setPendingShare(null);
  }, [panel, s.viewOnly, featureFlags, historical]);
  const [jsonDraft, setJsonDraft] = useState('');
  const [pendingPanel, setPendingPanel] = useState(undefined);
  const showPanel = (next) => {
    if (getState().viewOnly && ['data', 'style', 'timeline'].includes(next)) next = 'export';
    if (!featureFlags.timeline && next === 'timeline') next = 'data';
    const destination = ['history', 'explore'].includes(next) ? next : ['data', 'style', 'timeline'].includes(next) ? 'create' : null;
    if (destination && !s.viewOnly) switchDestination(destination);
    setPanel(next);
  };
  const lastDestination = useRef(s.destination);
  useEffect(() => {
    if (lastDestination.current !== s.destination && !s.viewOnly && !contribute) setPanel(DESTINATION_PANELS[s.destination]);
    lastDestination.current = s.destination;
  }, [s.destination, s.viewOnly, contribute]);
  const pickPanel = (next) => {
    if (panel === 'data' && jsonDraft.trim() && next !== 'data') setPendingPanel(next);
    else showPanel(next);
  };
  const [jsonError, setJsonError] = useState('');
  const [exporting, setExporting] = useState('');
  const [savingHTML, setSavingHTML] = useState(false);
  const [exportingPixels, setExportingPixels] = useState(false);
  const [exportProgress, setExportProgress] = useState(null);
  const [exportOptions, setExportOptions] = useState({
    format: 'png', legend: true, caption: true, scale: 2,
    // GIF-only. `seconds` is null until the user overrides it, so the export
    // follows whatever the timeline is set to play at unless they say otherwise.
    gifSeconds: null, gifSpin: 0, highlight: true
  });
  const [exampleBusy, setExampleBusy] = useState(false);
  const [shareOptions, setShareOptions] = useState({ viewOnly: false, interactiveTimeline: true });
  const [incomingShare, setIncomingShare] = useState(null);
  const [linkError, setLinkError] = useState('');
  // For the export service: is the linked map on screen, and did it have to be drawn flat?
  const linked = useRef(!serving);
  const fellBack = useRef(false);
  const [csvPreview, setCSVPreview] = useState(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const dragDepth = useRef(0);
  const [pendingShare, setPendingShare] = useState(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const globeApi = useRef(null);
  const mapApi = useRef(null);
  const comparisonApi = useRef(null);
  const comparisonLabels = useRef([]);
  const importRef = useRef(null);
  const labelPlacement = useRef([]);
  const importMode = useRef('auto');

  const pickFile = (mode) => {
    importMode.current = mode;
    importRef.current?.click();
  };

  // The timer is held in a ref and cleared on unmount. It used to be stashed on
  // the callback itself, which meant the last one always outlived the component
  // and fired setState into nothing.
  const toastTimer = useRef(0);
  const say = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3500);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // --- startup: WebGL check + share-link hash ---------------------------------
  useEffect(() => {
    const webglOk = detectWebGL();
    const patch = { webglOk };
    if (!webglOk) { patch.view = 'map'; }
    set(patch);
    if (!webglOk) say('WebGL unavailable — using the 2D map.');

    if (exportedMap) {
      decodeState(exportedMap.state)
        .then((p) => {
          if (p.focus) framedViews.current = new Set(Object.keys(exportedMap.views || {}).filter((view) => exportedMap.views[view]));
          applyPayload(p);
          setOpening(false);
        })
        .catch(() => { setLoading(false); setLoadError('This map file is damaged. Ask for a new copy.'); });
      return undefined;
    }

    if (contribute) return undefined;

    // Pasting a share link into an already-open tab only changes the hash, so
    // the load has to be driven by hashchange as well as by first paint.
    let lastHash = '';
    const openFromHash = (announce) => {
      const match = location.hash.match(/^#([dm])=(.+)$/);
      if (!match || match[0] === lastHash) return;
      const opened = lastHash = match[0];
      setLinkError('');
      // Links used to carry the whole map after #d=. Say so rather than open nothing.
      (match[1] === 'm' ? loadSavedMap(match[2]) : Promise.reject(new Error('it is an old type of link that no longer works. Ask the sender for a new one')))
        .then((p) => {
          // A slow saved map must not replace a link opened after it.
          if (opened !== lastHash) return;
          // A view-only map is looked at, not opened as a project, so there is
          // nothing to replace. Any other link becomes the visitor's to edit.
          if (!p.viewOnly) leaveView();
          const current = getState();
          if (!p.viewOnly && (Object.keys(current.data).length || hasTimeline(current.timeline) || current.points?.length)) setIncomingShare(p);
          else { setIncomingShare(null); applyPayload(p); linked.current = true; if (announce) say('Loaded visualization from share link.'); }
        })
        .catch((e) => { if (opened === lastHash) setLinkError(e.message); });
    };
    openFromHash(true);
    const onHash = () => openFromHash(true);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
     
  }, [say, contribute]);

  // Theme and favicon are applied for every route by `useThemeSync` in Root.

  // --- dataset loading ---------------------------------------------------------
  useEffect(() => {
    if (opening) return undefined;
    let dead = false;
    setLoading(true);
    setLoadError('');
    setLandRegions([]);
    loadRegions(s.detail)
      .then((r) => { if (!dead) { setLandRegions(r); setLoading(false); } })
      .catch((e) => { if (!dead) { setLoading(false); setLoadError(`Failed to load map data: ${e.message}`); say(`Failed to load map data: ${e.message}`); } });
    return () => { dead = true; };
  }, [s.detail, say, loadAttempt, opening]);

  useEffect(() => {
    if (opening || !historical || atlas) return undefined;
    let dead = false;
    setAtlasError('');
    Promise.all([loadAtlas(), loadLand()])
      .then(([nextAtlas, nextLand]) => { if (!dead) { setAtlas(nextAtlas); setLand(nextLand); } })
      .catch((e) => { if (!dead) setAtlasError(`Failed to load the historical atlas: ${e.message}`); });
    return () => { dead = true; };
  }, [opening, historical, atlas, loadAttempt]);

  useEffect(() => {
    if (s.layers.rivers && !rivers) loadRaw('rivers').then(setRivers).catch(() => say('Failed to load rivers layer.'));
  }, [s.layers.rivers, rivers, say]);
  useEffect(() => {
    if (s.layers.lakes && !lakes) loadRaw('lakes').then(setLakes).catch(() => say('Failed to load lakes layer.'));
  }, [s.layers.lakes, lakes, say]);

  // --- keyboard undo/redo --------------------------------------------------------
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      // Loading a map is itself an undo step; in view-only it would undo to nothing.
      if (getState().viewOnly || contribute || !mod || e.key.toLowerCase() !== 'z') return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      e.shiftKey ? redo() : undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [contribute]);

  const regionsByKey = useMemo(() => new Map(regions.map((r) => [r.key, r])), [regions]);
  const selected = s.selection ? regionsByKey.get(s.selection) : null;

  const pal = useMemo(() => getMapPalette(s.theme, s.mapColors), [s.theme, s.mapColors]);

  // The project's own focus would dim the map for someone comparing borders.
  const mapFocus = contribute ? null : s.focus;
  // A focus set at the other detail level is kept but cannot be drawn: its key
  // comes from a different Natural Earth file. Switching back restores it.
  const focused = useMemo(
    () => resolveFocus(mapFocus, regionsByKey, focusDetail),
    [mapFocus, regionsByKey, focusDetail]
  );
  const focusKey = focused ? focused.key : null;
  const focusBox = isBoxFocus(mapFocus) ? mapFocus : null;

  // Which regions the focus covers. One key for a region focus; for a drawn
  // area, every region whose label point falls inside it — computed once per
  // box rather than per repaint.
  const isFocused = useMemo(
    () => focusMembership(focusBox || focused, regions, (r) => labelPoint(r.feature)),
    [focusBox, focused, regions]
  );

  // The timeline is not a second colouring path: the active year is folded into
  // the ordinary region data and everything downstream is unchanged.
  const frameData = useMemo(
    () => timelineFrame(s.data, s.timeline, s.frameIndex, s.derived),
    [s.data, s.timeline, s.frameIndex, s.derived]
  );
  // Locking the scale keeps the ramp fitted to every year at once, so a frame
  // change shows the data moving rather than the legend rescaling under it.
  const frameChoropleth = useMemo(() => {
    if (!hasTimeline(s.timeline) || s.timeline.lockScale === false) return s.choropleth;
    if (s.choropleth.field !== (s.timeline.label || 'Value')) return s.choropleth;
    const extent = timelineExtent(s.timeline);
    if (!extent) return s.choropleth;
    return {
      ...s.choropleth,
      min: s.choropleth.min ?? extent.min,
      max: s.choropleth.max ?? extent.max
    };
  }, [s.choropleth, s.timeline]);

  const baseFields = useMemo(() => analyzeFields(s.data), [s.data]);
  const colorModel = useMemo(
    () => atlasFrame ? buildAtlasColorModel(atlasFrame, s.atlasView, s.theme, getMapPalette(s.theme, s.mapColors)) : buildColorModel(frameData, frameChoropleth, getMapPalette(s.theme, s.mapColors),
      s.derived.length ? analyzeFields(frameData) : hasTimeline(s.timeline) ? analyzeFrameFields(frameData, s.timeline.label || 'Value', baseFields) : baseFields),
    [frameData, frameChoropleth, s.theme, s.mapColors, s.timeline, s.derived, baseFields, atlasFrame, s.atlasView]
  );
  const comparing = s.destination === 'explore' && s.atlas?.mode === 'maps' && s.view === 'map';
  const comparisonField = Object.entries(s.sources.series || {}).find(([, source]) => source?.code === s.atlas?.b)?.[0];
  const comparisonTimeline = useMemo(() => ({ ...s.timeline, ...(s.timeline.series?.[comparisonField] || {}), label: comparisonField, years: s.timeline.years }), [s.timeline, comparisonField]);
  const comparisonData = useMemo(() => comparing ? timelineFrame({}, comparisonTimeline, s.frameIndex) : {}, [comparing, comparisonTimeline, s.frameIndex]);
  const comparisonModel = useMemo(() => {
    const extent = s.timeline.lockScale !== false ? timelineExtent(comparisonTimeline) : null;
    return buildColorModel(comparisonData, { ...s.choropleth, field: comparisonField, min: extent?.min ?? null, max: extent?.max ?? null }, pal);
  }, [comparisonData, comparisonTimeline, comparisonField, s.choropleth, s.timeline.lockScale, pal]);
  const tooltipData = useMemo(() => {
    if (!comparing) return frameData;
    return Object.fromEntries([...new Set([...Object.keys(frameData), ...Object.keys(comparisonData)])].map(key => [key, { fields: [...(frameData[key]?.fields || []), ...(comparisonData[key]?.fields || [])] }]));
  }, [comparing, frameData, comparisonData]);
  const comparisonModelRef = useRef(comparisonModel);
  comparisonModelRef.current = comparisonModel;
  const comparisonValueLabels = useMemo(() => comparing && s.timeline.showValues ? frameLabels(comparisonData, { ...s.choropleth, field: comparisonField }, regions, { compact: s.timeline.compactValues !== false, pointFor: region => labelPoint(region.feature) }) : [], [comparing, comparisonData, comparisonField, s.choropleth, s.timeline.showValues, s.timeline.compactValues, regions]);
  useEffect(() => {
    if (!comparing || !mapApi.current || !comparisonApi.current) return;
    let syncing = false;
    const sync = (from, to) => {
      if (syncing || !from.current || !to.current) return;
      syncing = true; to.current.setCamera(from.current.getCamera()); syncing = false;
    };
    sync(mapApi, comparisonApi);
    const left = mapApi.current.onViewChange(() => sync(mapApi, comparisonApi));
    const right = comparisonApi.current.onViewChange(() => sync(comparisonApi, mapApi));
    return () => { left(); right(); };
  }, [comparing]);
  // The export loop advances the frame and reads the model back on the next
  // commit; a value captured in the loop's own closure would be the first
  // year's colours for every frame.
  const colorModelRef = useRef(colorModel);
  colorModelRef.current = colorModel;

  /**
   * The focus treatment is a wrapper around the one colour function, never a
   * second colouring path: the choropleth model, manual overrides and the
   * timeline all still decide what a region *is*, and this only decides how far
   * back the ones outside the focus sit. Both views and the GIF renderer take
   * the wrapped function, so they cannot disagree.
   */
  const focusColor = useMemo(
    () => dimOutsideFocus(colorModel.color, isFocused, pal),
    [colorModel.color, isFocused, pal]
  );
  const focusRef = useRef(isFocused);
  focusRef.current = isFocused;

  /**
   * The colour model for one frame, computed directly rather than read back
   * from the render. The export loop used to advance `frameIndex` and then wait
   * two animation frames for React to commit before it could capture; that is
   * 33 ms of pure waiting per year at 60 Hz, and unbounded when the tab is
   * throttled. Colouring is a pure function of (data, choropleth, palette), so
   * the loop can just ask for it.
   */
  const modelForFrame = (index, baseFields) => {
    const st = getState();
    let choro = st.choropleth;
    if (hasTimeline(st.timeline) && st.timeline.lockScale !== false
      && st.choropleth.field === (st.timeline.label || 'Value')) {
      const extent = timelineExtent(st.timeline);
      if (extent) choro = { ...choro, min: choro.min ?? extent.min, max: choro.max ?? extent.max };
    }
    const data = timelineFrame(st.data, st.timeline, index, st.derived);
    return buildColorModel(data, choro, getMapPalette(st.theme, st.mapColors),
      st.derived.length ? analyzeFields(data) : analyzeFrameFields(data, st.timeline.label || 'Value', baseFields));
  };

  // Field metadata is derived from the current frame, so with a locked scale the
  // panel would report this year's extremes while the legend showed every
  // year's. Show the range that is actually colouring the map.
  const panelFields = useMemo(() => {
    if (frameChoropleth === s.choropleth) return colorModel.fields;
    const label = s.timeline.label || 'Value';
    return colorModel.fields.map((f) => (f.field === label && f.kind === 'numeric'
      ? { ...f, min: frameChoropleth.min, max: frameChoropleth.max, allYears: true }
      : f));
  }, [colorModel.fields, frameChoropleth, s.choropleth, s.timeline.label]);

  useEffect(() => {
    if (historical || !colorModel.fields.length) return;
    if (!colorModel.fields.some((f) => f.field === s.choropleth.field)) {
      set({ choropleth: defaultChoropleth(frameData, s.choropleth) });
    }
  }, [frameData, colorModel.fields, s.choropleth, historical]);

  // Keep the scrubber inside the loaded range when a new CSV shortens it.
  useEffect(() => {
    const i = clampIndex(s.timeline, s.frameIndex);
    if (i !== s.frameIndex) set({ frameIndex: i });
  }, [s.timeline, s.frameIndex]);

  // Every region with a value for this year, as a positioned label. The rows
  // themselves are built in `labels.js`, so the overlay and an exported
  // animation frame ask the same function for the same year's numbers.
  const valueLabels = useMemo(() => {
    if (historical) return atlasFrame && s.atlasView.labels ? nameLabels(atlasFrame) : [];
    if (!s.timeline.showValues) return [];
    return frameLabels(frameData, s.choropleth, regions, {
      compact: s.timeline.compactValues !== false,
      pointFor: (region) => labelPoint(region.feature)
    });
  }, [s.timeline.showValues, s.timeline.compactValues, frameData, regions, s.choropleth, historical, atlasFrame, s.atlasView.labels]);

  // "Try an example dataset" from the landing page, and the same action from
  // the first-visit card.
  const applyExample = useCallback(() => {
    const rows = regions;
    if (!rows.length) { say('Map data is still loading — try again in a moment.'); return; }
    commit({ data: exampleDataset(rows), choropleth: { ...getState().choropleth, ...EXAMPLE_CHOROPLETH } });
    set({ onboarded: true });
    say(`Example dataset loaded — land area for ${rows.length} regions.`);
  }, [regions, say]);

  useEffect(() => {
    if (!regions.length) return;
    if (!historical && consumeExample()) applyExample();
  }, [regions, applyExample, historical]);

  /**
   * View-only is only a lock on this session's controls. Copying drops the lock
   * and the sharer's metadata so the result is an ordinary local project, and
   * clears the share payload from the URL so a reload does not re-lock it.
   */
  const makeEditableCopy = () => {
    keepViewedCopy(getState().shareMeta?.title || 'Shared visualization');
    history.replaceState(null, '', location.pathname + location.search);
    say('Editable copy created — it is yours now, saved in this browser.');
  };

  // Country selection in Explore is also a temporary camera focus. Keep the
  // previous framing until the selection is dismissed, including switches
  // directly from one country to another.
  const selectionCameras = useRef(null);
  const closeSelection = useCallback(() => {
    const current = getState();
    const cameras = selectionCameras.current;
    selectionCameras.current = null;
    setHover(null);
    clearSelection();
    if (current.destination !== 'explore' || !cameras) return;
    if (cameras.map || current.view === 'map') {
      if (cameras.map) mapApi.current?.setCamera(cameras.map);
      else mapApi.current?.resetView();
    }
    if (cameras.globe || current.view === 'globe') {
      const camera = cameras.globe || { ...globeApi.current?.pointOfView(), altitude: 2.2 };
      globeApi.current?.flyTo(camera, 0);
    }
  }, []);
  const onSelect = useCallback((key) => {
    if (!key) { closeSelection(); return; }
    const current = getState();
    const region = regionsByKey.get(key);
    setHover(null);
    // View and Export share the right edge with the region panel, so choosing a
    // region takes their place rather than stacking on top of them.
    setPanel((open) => (UTILITY_PANELS.includes(open) ? homePanel : open));
    if (current.destination === 'explore' && region) {
      if (!selectionCameras.current) selectionCameras.current = {
        map: mapApi.current?.getCamera(), globe: globeApi.current?.pointOfView()
      };
      set({ selection: key, playing: false, focus: focusFor(region, current.detail), rotationsPerMinute: 0 });
    } else set({ selection: key, playing: false });
  }, [regionsByKey, closeSelection, homePanel]);
  useEffect(() => { selectionCameras.current = null; }, [s.destination]);
  const onHover = useCallback((h) => setHover(h), []);
  // A name or number on the map stands for its region wherever it lies, so it
  // is read before the ground beneath it.
  const onNamed = useCallback((key) => { namedRef.current = key; setNamed(key); }, []);
  const onPick = useCallback((key) => onSelect(namedRef.current || key), [onSelect]);

  // Stable props keep the memoized views out of every hover-driven re-render;
  // with the province dataset that is the difference between a repaint of
  // 4,599 paths per mouse move and none at all.
  const waterIn = useMemo(() => (historical && atlas?.waters ? (year) => ({ lakes: atlas.waters.lakesIn(lakes, year), rivers: atlas.waters.riversIn(rivers, year) }) : null), [historical, atlas, lakes, rivers]);
  const water = useMemo(() => (waterIn ? waterIn(s.atlasYear) : { lakes, rivers }), [waterIn, s.atlasYear, lakes, rivers]);
  const viewProps = useMemo(
    () => ({ regions, frame: atlasFrame, land, landRegions, rivers: water.rivers, lakes: water.lakes, waterIn, onSelect: onPick, onHover, colorForRegion: focusColor, focusKey, focusBox }),
    [regions, atlasFrame, land, landRegions, water.rivers, water.lakes, waterIn, onPick, onHover, focusColor, focusKey, focusBox]
  );

  // Both views stay mounted. In History the hidden one keeps the year it last
  // showed, so playback draws each year once and not twice.
  const mapProps = useRef(viewProps), globeProps = useRef(viewProps);
  if (!historical || s.view === 'map') mapProps.current = viewProps;
  if (!historical || s.view === 'globe') globeProps.current = viewProps;

  // A search hit names a polity and a year; the camera follows once that year is drawn.
  const pendingFit = useRef(null);
  const onAtlasPick = (key, year) => {
    pendingFit.current = key;
    setPanel((open) => (UTILITY_PANELS.includes(open) ? homePanel : open));
    set({ atlasYear: year, selection: key, playing: false });
  };
  useEffect(() => {
    const region = pendingFit.current && atlasFrame?.byKey.get(atlasFrame.moved.get(pendingFit.current) || pendingFit.current);
    if (!region) return undefined;
    const timer = setTimeout(() => {
      pendingFit.current = null;
      (s.view === 'globe' ? globeApi.current : mapApi.current)?.fitFeature?.(region.feature);
    }, 60);
    return () => clearTimeout(timer);
  }, [atlasFrame, s.view, s.selection]);

  const onSearchPick = (r) => {
    onSelect(r.key);
    if (getState().destination !== 'explore' && getState().view === 'globe') {
      const [lng, lat] = regionCentroid(r);
      window.dispatchEvent(new CustomEvent('terra-fly', { detail: { lat, lng } }));
    }
  };

  // --- area of focus ---------------------------------------------------------
  // Both views expose the same `fitFeature`, so framing the focus is one call
  // against whichever one is showing rather than two code paths.
  const activeApi = () => (s.view === 'globe' ? globeApi.current : mapApi.current);

  const fitFocus = useCallback((target, animate = true) => {
    const api = s.view === 'globe' ? globeApi.current : mapApi.current;
    if (!target) return false;
    // A region frames its geometry; a drawn area frames itself.
    return !!api?.fitFeature?.(target.kind === 'box' ? target : target.feature, { animate });
  }, [s.view]);

  const applyFocus = (region) => {
    if (!region) return;
    setFocus(region, focusDetail);
    // A globe that keeps spinning drags the area straight back out of frame —
    // and OrbitControls' auto-rotation overrides the flight while it runs — so
    // focusing stops it. The checkbox reflects the change; clearing the focus
    // does not switch it back on behind the user's back.
    if (getState().rotationsPerMinute > 0) set({ rotationsPerMinute: 0 });
    say(`Focused on ${region.name}. The rest of the map is dimmed behind it.`);
  };

  const dropFocus = () => {
    if (getState().destination === 'explore' && selectionCameras.current) { closeSelection(); return; }
    if (!getState().focus) return;
    clearFocus();
    setDrawing(false);
    say('Focus cleared.');
  };

  /** Drawn in whichever view is showing; the resulting box applies to both. */
  const startDrawing = () => {
    say(`Drag a rectangle on the ${getState().view === 'globe' ? 'globe' : 'map'} to set the area.`);
    setDrawing(true);
  };

  // Switching views puts the tool down rather than leaving it armed somewhere
  // it was not picked up.
  useEffect(() => () => setDrawing(false), [s.view]);

  const finishDrawing = useCallback((box) => {
    setDrawing(false);
    if (!box) return;
    const focus = focusForBox(box);
    if (!focus) { say('That area was too small to use.'); return; }
    // It replaces a selected region's focus, and with it the camera to go back to.
    selectionCameras.current = null;
    set({ focus, ...(getState().destination === 'explore' ? { selection: null } : {}) });
    if (getState().rotationsPerMinute > 0) set({ rotationsPerMinute: 0 });
    say(`Focused on the drawn area — ${focus.name}.`);
  }, [say]);

  /**
   * Frame the focused area when it is set, when a project or link restores one,
   * and when the view switches — the other view has never been pointed at it.
   * The token stops a re-render from re-flying a view that is already there.
   */
  const fitToken = useRef('');
  // Each view of an exported map opens where it was left. The globe loads
  // lazily, so its API can arrive some time after it is first shown.
  const savedViews = useRef({ ...exportedMap?.views });
  useEffect(() => {
    if (opening || !regions.length || !savedViews.current[s.view]) return undefined;
    let timer = 0;
    const restore = () => {
      const api = s.view === 'globe' ? globeApi.current : mapApi.current;
      if (!api) { timer = setTimeout(restore, 50); return; }
      api.setView(savedViews.current[s.view]);
      delete savedViews.current[s.view];
    };
    restore();
    return () => clearTimeout(timer);
  }, [opening, regions, s.view]);
  useEffect(() => {
    const target = focusBox || focused;
    if (!target) { fitToken.current = ''; return; }
    const token = `${focusBox ? `box:${focusBox.west},${focusBox.south},${focusBox.east},${focusBox.north}` : focused.key}|${s.view}`;
    if (fitToken.current === token) return;
    fitToken.current = token;
    if (framedViews.current.delete(s.view)) return;
    // A beat of slack: a view that has just been switched to, or has just
    // received a new dataset, has not measured itself yet. Scheduled on both a
    // frame and a timer because a share link opened in a background tab gets no
    // frames at all, and would otherwise never be framed on its own focus.
    let done = false;
    const run = () => { if (done) return; done = true; fitFocus(target); };
    const frame = requestAnimationFrame(run);
    const timer = setTimeout(run, 60);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [focused, focusBox, s.view, fitFocus]);

  // --- share links -----------------------------------------------------------------
  const copyShareLink = async () => {
    let url;
    setSharing(true);
    try {
      if (!(await refreshFeatureFlags()).export_to_url) { say('Share links are disabled.'); return; }
      url = await createShareLink(getState(), {
        viewOnly: shareOptions.viewOnly,
        meta: shareOptions.viewOnly ? getState().shareMeta : null,
        interactiveTimeline: shareOptions.interactiveTimeline !== false
      });
      if (await copyText(url)) {
        say(`${shareOptions.viewOnly ? 'View-only link' : 'Share link'} copied.`);
        setShareCopied(true);
        setTimeout(() => setShareCopied(false), 1500);
      } else setPendingShare(url);
    } catch (e) {
      // Saving can outlast the moment in which a browser allows copying.
      if (url) setPendingShare(url);
      else say(`Share failed: ${e.message}.`);
    } finally { setSharing(false); }
  };

  const saveHTML = async () => {
    setSavingHTML(true);
    try {
      const state = getState();
      const views = { map: mapApi.current?.getView() || undefined, globe: globeApi.current?.getView() };
      const html = await buildHTMLExport(state, {
        shell: await loadViewerShell(),
        // The figures on screen may be newer than the ones the app shipped with.
        load: (name) => (name === 'world-bank-wdi' ? loadWorldBank() : loadData(name)),
        views, flags: featureFlags
      });
      const blob = new Blob([html], { type: 'text/html' });
      deliver.current(exportFilename(exportTitle(state)), blob);
      say(`Interactive map saved (${(blob.size / 1e6).toFixed(1)} MB).`);
    } catch (e) {
      say(`Could not save the interactive map — ${e.message}.`);
    } finally { setSavingHTML(false); }
  };

  function applyPayload(p) {
    p = sanitizePayload(p);
    fellBack.current = p.view !== 'map' && !getState().webglOk;
    const detail = normalizeDataset(p.detail);
    const timeline = normalizeTimeline(p.timeline);
    const themePreference = ['system', 'light', 'dark'].includes(p.themePreference)
      ? p.themePreference
      : ['light', 'dark'].includes(p.theme) ? p.theme : 'system';
    (p.viewOnly ? viewDocument : loadDocument)(
      {
        destination: destinationFor(p), workspaceScenes: p.workspaceScenes || {}, atlas: p.atlas || null,
        data: p.data || {}, points: p.points || [], derived: p.derived || [], timeline, sources: p.sources,
        choropleth: { ...getState().choropleth, ...(p.choropleth || {}) }
      },
      {
        projection: PROJECTIONS[p.projection] ? p.projection : 'naturalEarth',
        themePreference,
        theme: themePreference === 'system'
          ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
          : themePreference,
        ...(p.atlasYear !== undefined ? { atlasYear: clampAtlasYear(p.atlasYear) } : {}),
        ...(p.atlasView ? { atlasView: normalizeAtlasView(p.atlasView) } : {}),
        layers: { rivers: true, lakes: true, graticule: false, ...p.layers },
        mapColors: { water: null, land: null, border: null, ...(p.mapColors || {}) },
        detail,
        view: p.view === 'map' || !getState().webglOk ? 'map' : 'globe',
        rotationsPerMinute: normalizeRotation(p),
        viewOnly: !!p.viewOnly,
        shareMeta: p.meta && typeof p.meta === 'object' ? p.meta : null,
        // Older payloads carry no focus and decode to none, which is what they
        // have always shown.
        focus: normalizeFocus(p.focus),
        onboarded: true,
        selection: null,
        // The sharer's year, clamped to the timeline that actually arrived.
        // Absent on older links, where it is 0 — their historical behaviour.
        frameIndex: clampIndex(timeline, Number(p.frameIndex) || 0),
        // Playback is never inherited: a link that started animating by itself
        // would ignore the recipient's reduced-motion preference.
        playing: false,
        // A view-only link may hand over the year without the controls. It is
        // a presentation choice, like view-only itself, so it is view state and
        // is never persisted into the recipient's own project.
        staticTimeline: !!p.staticTimeline && !!p.viewOnly
      }
    );
    // A shared visualization built on a timeline is a timeline, so open the
    // dock with it rather than leaving the recipient to find it — unless the
    // sharer chose to hand over the year without the controls.
    setPanel(p.viewOnly ? null : DESTINATION_PANELS[destinationFor(p)]);
  }

  // --- import / export ----------------------------------------------------------------
  const missedNote = (missed) =>
    missed.length ? `, ${missed.length} not found (${missed.slice(0, 3).join(', ')}…)` : '';

  /**
   * `mode` decides what a second CSV means, because both readings are right in
   * different moments and guessing produced the worst of both: re-importing a
   * corrected file whose header cell happened to be blank left the original
   * behind under its old name, and the switcher then offered two measures for
   * one dataset.
   *
   * So the buttons say which they are. "Replace" drops the series on screen
   * first; "Add" keeps everything. A file whose name matches an existing series
   * overwrites that one either way, since they are the same measure.
   */
  const importTimelineCSV = (text, mode = 'add', source = { kind: 'paste', name: '' }, importRegions = landRegions) => {
    const { label, years, values, matched, missed } = csvToTimeline(text, importRegions);
    if (!matched) throw new Error('No region in the first column matched a code or name.');
    const current = getState().timeline;
    const base = mode === 'replace' && current.series?.[current.label] && current.label !== label
      ? { ...current, series: Object.fromEntries(Object.entries(current.series).filter(([k]) => k !== current.label)) }
      : current;
    commit({
      timeline: putSeries(base, label, years, values),
      // Point the colouring at the imported series so a fresh import is visible
      // immediately, exactly as a plain CSV import would be.
      choropleth: {
        ...getState().choropleth, field: label, kind: 'numeric', min: null, max: null,
        ...(getState().choropleth.field === label ? {} : { scale: suggestScale(Object.values(values).flatMap((byYear) => Object.values(byYear))) })
      }
    });
    set({
      playing: false,
      frameIndex: 0,
      sources: { ...getState().sources, series: { ...getState().sources.series, [label]: { ...source, matching: { matched, missed, years: years.length } } } }
    });
    setPanel('data');
    say(`Timeline imported: ${matched} regions across ${years.length} years (${years[0]}–${years[years.length - 1]})${missedNote(missed)}.`);
  };

  const onImportFile = async (file, mode = 'auto', confirmed = false) => {
    try {
      if (getState().destination !== 'create') { switchDestination('create'); setPanel('data'); }
      const importRegions = getState().detail === s.detail && landRegions.length ? landRegions : await loadRegions(getState().detail);
      // Read once into a local, and never keep the File itself: holding the
      // handle keeps the whole picked file alive, and the <input> is reset
      // below so the browser can release it as soon as this returns.
      const text = await file.text();
      const source = { kind: 'file', name: file.name };
      const isJSON = !file.name.toLowerCase().endsWith('.csv') && text.trimStart().startsWith('{');
      if (isJSON) { loadJSONString(text, source); return; }
      if (!confirmed) {
        const rows = parseCSV(text);
        if (rows.length < 2) throw new Error('CSV needs a header row plus at least one data row.');
        setCSVPreview({ rows, name: file.name, mode, regions: importRegions });
        return;
      }
      if (mode === 'timeline' || mode === 'timeline-replace' || (mode === 'auto' && isTimelineCSV(text))) {
        importTimelineCSV(text, mode === 'timeline-replace' ? 'replace' : 'add', source, importRegions);
        return;
      }
      const { patch, points, matched, missed } = csvToData(text, importRegions);
      if (points) {
        if (!matched) throw new Error('No valid latitude/longitude rows.');
        commit({ points: [...getState().points, ...points.map((point, index) => ({ ...point, id: `point-${getState().points.length + index}` }))] });
        say(`${matched} points imported${missedNote(missed)}.`); return;
      }
      if (!matched) throw new Error('No region matched a code or name.');
      const { data, newFields } = mergeDataPatch(getState().data, patch);
      commit({ data, sources: { ...getState().sources, data: { ...source, matching: { matched, missed } } }, choropleth: defaultChoropleth(data, getState().choropleth) });
      say(`${Object.keys(patch).length} regions updated, ${newFields} new fields${missedNote(missed)}.`);
    } catch (e) { say(`Import failed: ${e.message}`); }
  };

  /**
   * Unload one of the rows the data panel lists.
   *
   * Everything goes through the state the importers write to, so removing a row
   * removes the data itself — the map recolours, the legend drops, and the
   * switcher stops offering it — rather than hiding a label over data that is
   * still there.
   */
  const deleteLoaded = (id) => {
    const st = getState();
    if (id === 'derived') { commit({ derived: [] }); say('Calculated data removed.'); return; }
    if (id === 'points') { commit({ points: [] }); say('Point data removed.'); return; }
    if (id === 'data') {
      commit({ data: {} });
      set({ sources: { ...st.sources, data: null } });
      say('Region data removed.');
      return;
    }
    const name = id.startsWith('series:') ? id.slice(7) : null;
    if (!name || !st.timeline.series?.[name]) return;
    const series = { ...st.timeline.series };
    delete series[name];
    const next = Object.keys(series)[0];
    const sources = { ...st.sources, series: { ...st.sources.series } };
    delete sources.series[name];
    commit({
      timeline: next
        ? { ...st.timeline, series, label: next, years: series[next].years, values: series[next].values }
        : { ...st.timeline, series, years: [], values: {} }
    });
    set({ sources, frameIndex: 0, playing: false });
    say(`Removed ${name}.`);
  };

  /**
   * Returns true when the text actually loaded, so the panel knows whether to
   * put its editor away or leave the text there to be corrected.
   */
  const loadJSONString = (text, source = { kind: 'paste', name: '' }) => {
    if (!text.trimStart().startsWith('{') && text.includes(',') && text.includes('\n')) {
      onImportFile({ name: 'pasted.csv', text: async () => text }, 'auto'); setJsonDraft(''); return true;
    }
    let j;
    try { j = JSON.parse(text); } catch (e) { setJsonError(`That is not valid JSON — ${e.message}`); return false; }
    try {
      if (j.v || j.data || j.timeline || j.choropleth) applyPayload({ v: 1, ...j });
      else commit({ data: sanitizePayload({ data: j }).data });
      set({ sources: { ...getState().sources, data: source } });
      setJsonError('');
      setJsonDraft('');
      say('JSON imported.');
      return true;
    } catch (e) { setJsonError(`That JSON could not be loaded — ${e.message}`); return false; }
  };

  const exportJSON = () => {
    const st = getState();
    const doc = {
      v: 1, data: st.data, points: st.points, derived: st.derived, timeline: st.timeline, projection: st.projection,
      choropleth: st.choropleth, theme: st.theme, themePreference: st.themePreference,
      layers: st.layers, mapColors: st.mapColors,
      detail: st.detail, view: st.view, rotationsPerMinute: st.rotationsPerMinute,
      focus: st.focus, meta: st.shareMeta, sources: st.sources, destination: st.destination, atlasYear: st.atlasYear, atlasView: st.atlasView, atlas: st.atlas, workspaceScenes: st.workspaceScenes, frameIndex: st.frameIndex
    };
    download('terra-historica.json', JSON.stringify(doc, null, 2), 'application/json');
  };

  const exportCSV = () => {
    if (atlasFrame) {
      download(`terra-historica-${atlasFrame.year}.csv`, atlasCSV(atlasFrame), 'text/csv');
      return;
    }
    const st = getState(); download('terra-historica.csv', hasTimeline(st.timeline) ? observationCSV(st) : dataToCSV(st.data, regions), 'text/csv');
  };

  // Templates list every code the importer accepts for a dataset, so a user can
  // fill one in without guessing at spellings. The dataset is fetched on demand
  // and cached by geo.js, so asking for subnational codes while viewing
  // countries does not disturb the current view.
  const downloadExample = async (detail, shape) => {
    setExampleBusy(true);
    try {
      const rows = detail === s.detail && landRegions.length ? landRegions : await loadRegions(detail);
      const scope = detail === 'provinces' ? 'subnational' : 'national';
      if (shape === 'timeline') {
        const thisYear = new Date().getFullYear();
        const years = Array.from({ length: 11 }, (_, i) => String(thisYear - 10 + i));
        download(`example-${scope}-by-year.csv`, timelineTemplateCSV(rows, detail, years), 'text/csv');
      } else {
        download(`example-${scope}-codes.csv`, codesTemplateCSV(rows, detail), 'text/csv');
      }
      say(`Example CSV downloaded — ${rows.length} ${scope} codes.`);
    } catch (e) {
      say(`Could not build the example CSV: ${e.message}`);
    } finally { setExampleBusy(false); }
  };

  // --- image export -------------------------------------------------------------------
  // Both views hand back a plain canvas; everything drawn on top of it lives in
  // exporter.js so a PNG and one frame of a GIF are composed by the same code.
  const captureView = (pixelRatio) => activeApi().captureCanvas(pixelRatio);

  /**
   * Where this frame's numbers go, laid out against the live view.
   *
   * Not read back off the on-screen overlay: a frame of an animation is a year
   * the view is not showing — the 2D fast path deliberately never advances it —
   * so the overlay's numbers belonged to whatever year the user had scrubbed
   * to, and stayed there for the whole GIF while the colours moved underneath.
   * Text is measured against a canvas in the same face the export draws in,
   * since there is no DOM node to measure for a year that is not on screen.
   */
  const labelMeasure = useRef(null);
  const labelsForFrame = (index) => {
    const st = getState();
    if (historical ? !st.atlasView.labels : !st.timeline.showValues) return [];
    const api = activeApi();
    if (!api?.project) return [];
    if (!labelMeasure.current) {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = labelFont();
      labelMeasure.current = ctx;
    }
    const ctx = labelMeasure.current;
    const rows = historical ? nameLabels(atlas.frame(index, mergesTerritories(st.atlasView))) : frameLabels(timelineFrame(st.data, st.timeline, index, st.derived), st.choropleth, regions, {
      compact: st.timeline.compactValues !== false,
      pointFor: (region) => labelPoint(region.feature)
    });
    const { width, height } = api.size();
    return placeLabels(rows, {
      project: (lng, lat) => api.project(lng, lat),
      width,
      height,
      // The same padding `ValueLabels` adds around a measured DOM box.
      measure: (label) => ({ w: ctx.measureText(label.text).width + 6, h: 17 })
    });
  };

  // `year` is an atlas frame; without one the year on screen is used.
  const composeCurrentFrame = async ({ year = atlasFrame, pixelRatio = 1, maxWidth, frameIndex, renderer, model: given, highlight = true, labels, legend = exportOptions.legend, caption = exportOptions.caption } = {}) => {
    const st = getState();
    const model = given || colorModelRef.current;
    // The replay renderer is handed the wrapped colour function, not the raw
    // model, so an exported frame dims exactly what the screen dims — unless
    // the export was asked to leave the highlight out, in which case it gets
    // the plain model and every region keeps its own colour.
    const source = renderer
      ? renderer.draw(highlight
        ? dimOutsideFocus(model.color, focusRef.current, getMapPalette(st.theme, st.mapColors))
        : model.color, year)
      : await captureView(pixelRatio);
    const credits = historical ? ATLAS_SOURCES : sourceCredits(st.sources, yearAt(st.timeline, frameIndex ?? st.frameIndex));
    const composed = composeFrame({
      source,
      background: getMapPalette(st.theme, st.mapColors).spaceBg,
      chrome: readChrome(),
      legend: legend ? model.legend : null,
      meta: !contribute && exportOptions.includeMeta ? st.shareMeta : null,
      credits,
      creditReserve: credits,
      caption: caption && year ? formatAtlasYear(year.year) : caption && !historical && hasTimeline(st.timeline)
        ? yearAt(st.timeline, frameIndex ?? st.frameIndex)
        : null,
      logo: await loadImage(st.theme === 'dark' ? logoMarkDark : logoMarkLight),
      labels: labels || labelPlacement.current,
      viewWidth: activeApi()?.size().width,
      maxWidth: comparing && maxWidth ? Math.floor(maxWidth / 2) : maxWidth
    });
    if (!comparing || !comparisonApi.current) return composed;
    const second = composeFrame({
      source: await comparisonApi.current.captureCanvas(pixelRatio),
      background: getMapPalette(st.theme, st.mapColors).spaceBg, chrome: readChrome(),
      legend: exportOptions.legend ? comparisonModelRef.current.legend : null,
      credits: sourceCredits(st.sources, yearAt(st.timeline, frameIndex ?? st.frameIndex)),
      caption: exportOptions.caption ? yearAt(st.timeline, frameIndex ?? st.frameIndex) : null,
      logo: await loadImage(st.theme === 'dark' ? logoMarkDark : logoMarkLight),
      labels: comparisonLabels.current, viewWidth: comparisonApi.current.size().width,
      maxWidth: maxWidth ? Math.floor(maxWidth / 2) : undefined
    });
    const joined = document.createElement('canvas');
    joined.width = composed.width + second.width; joined.height = Math.max(composed.height, second.height);
    const context = joined.getContext('2d'); context.fillStyle = getMapPalette(st.theme, st.mapColors).spaceBg;
    context.fillRect(0, 0, joined.width, joined.height); context.drawImage(composed, 0, 0); context.drawImage(second, composed.width, 0);
    return joined;
  };

  /** The map as it stands, for a border report, and where on the Earth each point of it is. */
  const captureBorder = async () => {
    if (!atlasFrame || !activeApi()) throw new Error('The map is still loading. Try again in a moment.');
    set({ playing: false, rotationsPerMinute: 0 });
    await settle();
    const { width } = activeApi().size(), wanted = 2000 / (width * (window.devicePixelRatio || 1));
    const locate = activeApi().unprojector();
    const canvas = await composeCurrentFrame({ pixelRatio: Math.max(1, Math.min(4, wanted)), maxWidth: 2200, legend: false, caption: true });
    return {
      canvas, viewWidth: width, locate, year: atlasFrame.year,
      polity: selected && { id: selected.key, name: selected.name }, borders: selected && [selected.atlas.from, selected.atlas.to]
    };
  };

  // Let React commit the new frame and both renderers repaint before reading
  // the canvas back; one frame is not always enough for the WebGL layer.
  const settle = () => new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(finish, 0)));
    // A hidden or backgrounded tab may not paint for seconds at a time. Without
    // a ceiling the export loop parks inside this promise, which also means it
    // never reaches its own cancellation check — pressing Cancel did nothing.
    setTimeout(finish, 250);
  });

  // What an animation runs through: the data's years, or a stretch of history.
  const animation = useMemo(() => {
    if (!historical) return s.timeline;
    const from = exportOptions.from ?? Math.max(0, Math.min(ATLAS_END - 100, s.atlasYear - 50)), to = exportOptions.to ?? from + 100;
    return { years: atlasYears(from, to, exportOptions.step || 1).map(String), secondsPerFrame: s.atlasView.speed, from, to };
  }, [historical, s.timeline, s.atlasYear, s.atlasView.speed, exportOptions.from, exportOptions.to, exportOptions.step]);

  // Where a finished file goes: a download, unless the export service asked for it.
  const deliver = useRef(downloadBlob);

  // One export at a time: two concurrent runs would both drive frameIndex and
  // interleave their frames into each other's encoders.
  const exportRun = useRef(null);

  const cancelExport = () => {
    if (exportRun.current) exportRun.current.cancelled = true;
  };

  const exportPixelMap = async (options) => {
    if (exportRun.current || s.view !== 'map') return;
    const run = { cancelled: false };
    exportRun.current = run;
    setExportingPixels(true);
    setExporting('Rendering pixel map…');
    try {
      // Keep the projection and geography associated with this export.
      const api = mapApi.current;
      const [riverData, lakeData] = await Promise.all([
        options.rivers ? loadRaw('rivers') : null,
        options.lakes ? loadRaw('lakes') : null
      ]);
      if (run.cancelled) return;
      const scene = api.pixelMapScene(options, {
        rivers: historical ? atlas.waters.riversIn(riverData, s.atlasYear) : riverData,
        lakes: historical ? atlas.waters.lakesIn(lakeData, s.atlasYear) : lakeData
      });
      const blob = await exportPixelPNG(scene, options, { cancelled: () => run.cancelled,
        onProgress: ({done,total}) => setExporting(`Rendering pixel map… ${Math.round(done/total*100)}%`) });
      if (run.cancelled) return;
      deliver.current(`terra-historica-pixel-${options.output}.png`, blob);
      say(`Pixel map exported at ${scene.size.w}×${scene.size.h}.`);
    } catch (error) { say(`Pixel export failed: ${error.message}`); }
    finally { exportRun.current = null; setExporting(''); setExportingPixels(false); }
  };

  const exportImage = async () => {
    if (exportRun.current) return;
    const spec = EXPORT_FORMATS.find((f) => f.id === exportOptions.format) || EXPORT_FORMATS[0];
    const stamp = historical ? String(s.atlasYear) : hasTimeline(s.timeline) ? yearAt(s.timeline, s.frameIndex) : new Date().toISOString().slice(0, 10);
    const run = { cancelled: false };
    exportRun.current = run;
    // The globe and the SVG rasterizer both capture whatever is on screen, so
    // the only way to leave the highlight out of those is to take it off the
    // screen for the duration and put it back afterwards.
    const suppressed = exportOptions.highlight === false ? getState().focus : null;
    if (suppressed) set({ focus: null });
    try {
      if (['gif', 'webm'].includes(exportOptions.format)) {
        const video = exportOptions.format === 'webm' && webmSupported();
        if (exportOptions.format === 'webm' && !video) say('WebM is unavailable in this browser — exporting GIF instead.');
        const animationFormat = video ? 'WebM' : 'GIF';
        const timeline = animation;
        if (!hasTimeline(timeline)) throw new Error('Import a timeline CSV first.');
        const restore = historical ? { atlasYear: getState().atlasYear } : { frameIndex: getState().frameIndex };
        const wasPlaying = getState().playing;
        set({ playing: false });
        const seconds = exportOptions.gifSeconds ?? timeline.secondsPerFrame;
        const highlight = exportOptions.highlight !== false;
        // Degrees of longitude the globe turns between frames. The 2D map has no
        // camera to turn, and the replay renderer draws from cached geometry, so
        // spin only applies to a globe export — and asking for it means giving
        // up the fast path, because each frame is now a different view.
        const spin = s.view === 'globe' ? Number(exportOptions.gifSpin) || 0 : 0;
        const writer = (video ? createWebMWriter : createGIFWriter)({ delayMs: Math.round(seconds * 1000) });
        // The 2D map can replay a timeline from cached geometry instead of
        // re-rasterizing the whole SVG once per year; see MapView.frameRenderer.
        const fast = s.view === 'map' && !comparing
          ? mapApi.current.frameRenderer?.({ maxWidth: GIF_MAX_WIDTH, focus: highlight })
          : null;
        const startView = spin ? globeApi.current?.pointOfView?.() : null;
        const started = performance.now();
        const exportFields = analyzeFields(getState().data);
        try {
          for (let i = 0; i < timeline.years.length; i++) {
            if (run.cancelled) break;
            setExportProgress({ done: i, total: timeline.years.length, year: timeline.years[i] });
            setExporting(`Rendering ${timeline.years[i]}…`);
            const year = historical ? atlas.frame(Number(timeline.years[i]), mergeOwned) : undefined;
            const at = year ? year.year : i;
            if (fast) {
              // The on-screen map is deliberately not advanced here. Nothing in
              // this path reads it — the frame is rendered from cached geometry
              // and a directly computed colour model — and re-rendering the live
              // view once per year was, after the capture itself, the largest
              // remaining cost. Progress is reported instead.
              //
              // Yield as a microtask most frames and give the event loop a real
              // turn only every few, so progress still paints and Cancel still
              // responds. A setTimeout per frame is clamped to a second or more
              // in a backgrounded tab, which made a fast export look slow purely
              // because the user had switched away from it.
              if (i % 5 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
              else await Promise.resolve();
              await writer.add(await composeCurrentFrame({
                maxWidth: GIF_MAX_WIDTH, frameIndex: i, renderer: fast, highlight, year, labels: labelsForFrame(at),
                model: year ? buildAtlasColorModel(year, getState().atlasView, s.theme, pal) : modelForFrame(i, exportFields)
              }));
            } else {
              set(year ? { atlasYear: at } : { frameIndex: i });
              if (spin && startView) {
                // Turned instantly, not tweened: the frame is captured straight
                // after, and a tween would still be part-way there.
                globeApi.current.flyTo({ ...startView, lng: startView.lng + spin * i }, 0);
              }
              await settle();
              // Laid out after the camera has moved, so a spinning export puts
              // each number where its region actually is in that frame.
              await writer.add(await composeCurrentFrame({
                maxWidth: GIF_MAX_WIDTH, frameIndex: i, highlight, year, labels: labelsForFrame(at),
                ...(year ? { model: buildAtlasColorModel(year, getState().atlasView, s.theme, pal) } : {})
              }));
            }
          }
          if (run.cancelled) { say('Export cancelled.'); return; }
          setExporting(`Encoding ${animationFormat}…`);
          setExportProgress({ done: timeline.years.length, total: timeline.years.length });
          const blob = await writer.finish();
          const seconds = (performance.now() - started) / 1000;
          deliver.current(`terra-historica-${stamp}.${video ? 'webm' : 'gif'}`, blob);
          say(`${animationFormat} exported — ${writer.frames} frames, ${(blob.size / 1048576).toFixed(1)} MB, ${seconds.toFixed(1)}s.`);
        } finally {
          writer.dispose?.();
          fast?.dispose();
          if (startView) globeApi.current?.flyTo?.(startView, 0);
          set({ ...restore, playing: wasPlaying });
        }
        return;
      }
      setExporting('Rendering…');
      await settle();
      const canvas = await composeCurrentFrame({ pixelRatio: exportOptions.scale, highlight: exportOptions.highlight !== false });
      if (run.cancelled) { say('Export cancelled.'); return; }
      deliver.current(`terra-historica-${s.view}-${stamp}.${spec.extension}`, await (await fetch(canvasToDataURL(canvas, spec.id))).blob());
      say(`${spec.label} exported at ${canvas.width}×${canvas.height}.`);
    } catch (e) {
      say(`Export failed: ${e.message}`);
    } finally {
      if (suppressed) set({ focus: suppressed });
      exportRun.current = null;
      setExporting('');
      setExportProgress(null);
    }
  };

  // Files for AI assistants are made here too, by a browser on the server, so they
  // are the files a person would have exported.
  useExportService({
    problem: linkError || loadError || atlasError,
    message: toast,
    ready: () => linked.current && !loading && regions.length > 0 && (!historical || !!atlasFrame) && (!s.layers.lakes || !!lakes) && (!s.layers.rivers || !!rivers)
      && !!(s.view === 'globe' ? globeApi.current : mapApi.current) && (!comparing || !!comparisonApi.current),
    fellBack: () => fellBack.current,
    historical, animation, settle, deliver, setOptions: setExportOptions,
    run: (format, pixel) => (format === 'html' ? saveHTML() : format === 'pixel' ? exportPixelMap(pixel) : exportImage()),
    view: s.view, setView: (view) => set({ view })
  });

  const navItems = [
    { id: 'history', label: 'History', icon: '◷', hint: 'See the world’s borders in any year', disabled: s.viewOnly && !historical },
    { id: 'explore', label: 'Explore', icon: '◎', hint: 'Discover countries, facts and historical data', disabled: s.viewOnly && s.destination !== 'explore' },
    { id: 'create', label: 'Create', icon: '＋', hint: 'Import, style and share your data', disabled: s.viewOnly }
  ];
  if (featureFlags.contribute && !exportedMap && !s.viewOnly) navItems.push({ id: 'contribute', label: 'Contribute', icon: '✎', hint: 'Report a border that is wrong' });
  const pickDestination = next => (next === 'contribute' ? navigate('/contribute') : pickPanel(DESTINATION_PANELS[next]));
  const panelTitles = {
    history: ['History', 'The world’s borders, year by year'],
    explore: ['Explore the world'],
    view: ['View settings'],
    data: ['Create a map'],
    style: ['Style & calculate'],
    export: ['Export this scene'],
    contribute: ['Report a border', 'Help make the atlas more exact']
  };
  const showTimeline = !historical && featureFlags.timeline && (panel === 'timeline' || (hasTimeline(s.timeline) && !s.staticTimeline));
  const utilityOpen = UTILITY_PANELS.includes(panel);
  const createPanel = ['data', 'style'].includes(panel);

  return (
    <div className={`app ${s.viewOnly ? 'view-only' : ''}`}>
      <header className="topbar" data-panel-nav>
        <span className="brand-block">
          <ResponsiveBrand />
        </span>

        {contribute ? <span className="contribute-tag">Contribute</span>
          : !exportedMap && <WorkNav items={navItems} active={s.destination} onPick={pickDestination} className="work-nav-top" />}

        <div className="topbar-tail">
          {!s.viewOnly && !contribute && <HistoryButtons />}
          <button className="btn" onClick={() => pickPanel(panel === 'view' ? homePanel : 'view')} aria-expanded={panel === 'view'}>View</button>
          {/* Beside an AI assistant's chat, downloads are blocked, so the way on is the map's own page. */}
          {contribute ? <button className="btn" onClick={() => navigate(contribute === 'owner' ? '/admin' : '/app')}>{contribute === 'owner' ? 'Back to admin' : 'Exit'}</button> : exportedMap?.host ? <button className="btn primary" onClick={() => exportedMap.host.open()}>Open in Terra Historica ↗</button>
            : <button className="btn primary" onClick={() => pickPanel(panel === 'export' ? null : 'export')} aria-expanded={panel === 'export'}>Export ↗</button>}
          {!contribute && <HelpLink className="help-link help-link-top" />}
          <ThemeSwitch />
        </div>
      </header>

      {s.viewOnly && (
        <div className="view-only-bar" role="status">
          <span className="cu-label">View only</span>
          <span className="dim small">
            {s.shareMeta?.title ? <strong>{s.shareMeta.title}</strong> : 'Shared visualization'}
            {s.shareMeta?.author ? ` · ${s.shareMeta.author}` : ''}
            {s.shareMeta?.date ? ` · ${s.shareMeta.date}` : ''}
          </span>
          {s.shareMeta?.description && <span className="dim small">{s.shareMeta.description}</span>}
          {s.shareMeta?.source && <span className="dim small">Source: {s.shareMeta.source}</span>}
          {!exportedMap && <button className="btn primary" onClick={makeEditableCopy}>Make an editable copy</button>}
        </div>
      )}

      <div className="stage-toolbar" data-panel-keep>
        <div className="scene-heading"><strong>{historical ? `The world in ${formatAtlasYear(s.atlasYear)}` : s.choropleth.field || (s.destination === 'explore' ? 'Present-day Earth' : 'Your map')}</strong>
          <span className="dim small">{historical ? atlasFrame?.era || 'Loading the atlas…' : s.destination === 'explore' && s.atlas ? `World Bank WDI · retrieved ${Object.values(s.sources.series).find(source => source?.kind === 'world-bank')?.retrievedAt?.slice(0, 10) || '—'}` : s.destination === 'explore' ? 'Country guides and World Bank maps' : 'Your data'}</span></div>
        {!s.viewOnly && !contribute && <ProjectsMenu />}
        {historical ? <AtlasSearch atlas={atlas} year={s.atlasYear} onPick={onAtlasPick} /> : <SearchBox regions={regions} onPick={onSearchPick} />}
        <div className="btn-group" aria-label="Map view">
          <button className={`btn ${s.view === 'map' ? 'active' : ''}`} aria-pressed={s.view === 'map'} onClick={() => set({ view: 'map' })}>2D map</button>
          <button className={`btn ${s.view === 'globe' ? 'active' : ''}`} aria-pressed={s.view === 'globe'} disabled={!s.webglOk} onClick={() => set({ view: 'globe' })}>3D globe</button>
        </div>
        {!panel && <button className="btn task-toggle" onClick={() => pickPanel(homePanel || DESTINATION_PANELS[s.destination])} aria-expanded={false}>{contribute ? 'Open form' : 'Open panel'}</button>}
      </div>

      <main className={`stage ${comparing ? 'map-comparison' : ''}`} hidden={panel === 'admin'}
        onDragEnter={(event) => { if (s.viewOnly || contribute || !event.dataTransfer.types.includes('Files')) return; event.preventDefault(); dragDepth.current++; setDraggingFile(true); }}
        onDragOver={(event) => { if (!s.viewOnly && !contribute && event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }}
        onDragLeave={() => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDraggingFile(false); }}
        onDrop={(event) => {
          event.preventDefault(); dragDepth.current = 0; setDraggingFile(false);
          if (s.viewOnly || contribute) return;
          const file = [...event.dataTransfer.files].find((entry) => /\.(csv|json)$/i.test(entry.name));
          if (file) onImportFile(file, 'auto'); else say('Could not import: drop a CSV or JSON file.');
        }}>
        {draggingFile && <div className="drop-target">Drop a CSV or JSON file to import</div>}
        {s.webglOk && globeMounted && (
          <div aria-hidden={s.view !== 'globe'} className={`view-layer ${s.view === 'globe' ? 'shown' : 'hidden'}`}>
            <Suspense fallback={<div role="status">Loading globe…</div>}>
              <GlobeView {...globeProps.current} apiRef={globeApi} drawing={drawing && s.view === 'globe'} onDrawn={finishDrawing} />
            </Suspense>
            <ValueLabels apiRef={globeApi} labels={valueLabels} active={s.view === 'globe'} placementRef={labelPlacement} onHover={onNamed} className={historical ? 'atlas-names' : ''} />
          </div>
        )}
        <div aria-hidden={s.view !== 'map'} className={`view-layer ${s.view === 'map' ? 'shown' : 'hidden'} ${comparing ? 'comparison-a' : ''}`}>
          <MapView {...mapProps.current} active={s.view === 'map'} apiRef={mapApi} drawing={drawing && s.view === 'map'} onDrawn={finishDrawing} />
          <ValueLabels apiRef={mapApi} labels={valueLabels} active={s.view === 'map'} placementRef={labelPlacement} onHover={onNamed} className={historical ? 'atlas-names' : ''} />
          {s.view === 'map' && (
            <div className="zoom-controls">
              <button className="btn" onClick={() => mapApi.current.zoomBy(1.5)} title="Zoom in" aria-label="Zoom in">＋</button>
              <button className="btn" onClick={() => mapApi.current.zoomBy(1 / 1.5)} title="Zoom out" aria-label="Zoom out">−</button>
              <button className="btn" onClick={() => mapApi.current.resetView()} title="Reset view" aria-label="Reset view">⟲</button>
            </div>
          )}
        </div>

        {comparing && <div className="view-layer shown comparison-b">
          <MapView {...viewProps} colorForRegion={dimOutsideFocus(comparisonModel.color, isFocused, pal)} apiRef={comparisonApi} />
          <ValueLabels apiRef={comparisonApi} labels={comparisonValueLabels} active placementRef={comparisonLabels} onHover={onNamed} />
          <div className="comparison-caption">B · {comparisonField}</div>
          {comparisonModel.active && <Legend legend={comparisonModel.legend} />}
        </div>}
        {comparing && <div className="comparison-caption comparison-caption-a">A · {s.timeline.label}</div>}

        {(loadError || atlasError) && <div className="load-error" role="status">{loadError || atlasError}<button onClick={() => setLoadAttempt(value => value + 1)}>Retry map data</button><button onClick={() => { setLoadError(''); setAtlasError(''); }}>Dismiss</button></div>}
        {(loading || (historical && !atlasFrame && !atlasError)) && <div className="loading" role="status">{historical ? 'Loading the historical atlas…' : 'Loading map data…'}</div>}

        {/* The top of the stage is the one edge nothing else claims: the legend
            owns the bottom-right, the zoom stack the bottom-left, and the
            timeline dock the full width beneath them. */}
        <div className="stage-chips">
          {mapFocus && <FocusBar
            focus={s.focus}
            region={focused}
            regions={regions}
            detail={focusDetail}
            onFocus={applyFocus}
            onClear={dropFocus}
            onDraw={startDrawing}
            drawing={drawing}
            onRefit={() => fitFocus(focusBox || focused)}
            onShowDetail={() => setDetail(s.focus.detail)}
          />}
          {!historical && <FieldSwitch fields={panelFields} />}
        </div>

        {!s.onboarded && !s.viewOnly && s.destination === 'create' && (
          <Onboarding
            onDismiss={() => set({ onboarded: true })}
            onExplore={() => { set({ onboarded: true }); showPanel('explore'); }}
            onImport={() => { set({ onboarded: true }); showPanel('data'); }}
            onExample={() => { set({ onboarded: true }); applyExample(); }}
          />
        )}

        {panel && panel !== 'timeline' && panel !== 'admin' && (
          <WorkPanel
            key={panel}
            className={utilityOpen ? 'utility-sheet' : 'destination-panel'}
            title={panelTitles[panel][0]}
            subtitle={panelTitles[panel][1]}
            onClose={() => { setJsonDraft(''); showPanel(pendingPanel === undefined ? (utilityOpen ? homePanel : null) : pendingPanel); setPendingPanel(undefined); }}
            discardRequested={pendingPanel !== undefined}
            onKeepEditing={() => setPendingPanel(undefined)}
            hasDraft={panel === 'data' && !!jsonDraft.trim()}
          >
            {createPanel && <nav className="create-steps" aria-label="Create steps">{[['data', '1 · Data'], ['style', '2 · Style']].map(([id, label]) => <button className={`btn ${panel === id ? 'active' : ''}`} key={id} onClick={() => pickPanel(id)} aria-current={panel === id ? 'step' : undefined}>{label}</button>)}</nav>}
            {panel === 'history' && <AtlasPanel frame={atlasFrame} locked={s.staticTimeline} />}
            {panel === 'contribute' && <ContributePanel subject={selected} year={s.atlasYear} capture={captureBorder} owner={contribute === 'owner'} />}
            {panel === 'explore' && <CountryExplorer readOnly={s.viewOnly} onNotice={say} />}
            {panel === 'view' && <ExplorePanel
              projections={PROJECTIONS}
              hasFocus={!!contribute || !!s.focus}
              onDraw={startDrawing}
              drawing={drawing}
            >
              <AppearancePanel />
            </ExplorePanel>}
            {panel === 'data' && <DataPanel
              draft={jsonDraft}
              setDraft={(text) => { setJsonDraft(text); if (jsonError) setJsonError(''); }}
              jsonError={jsonError}
              onLoadJSON={loadJSONString}
              onDeleteLoaded={deleteLoaded}
              onPickFile={() => pickFile('auto')}
              onExample={downloadExample}
              exampleBusy={exampleBusy}
            />}
            {panel === 'style' && <>
              <ChoroplethPanel fields={panelFields} />
              {/* With a timeline on screen its dock carries these two switches. */}
              {!showTimeline && <div className="panel-section">
                <h3>Numbers</h3>
                <NumbersPanel hasField={!!colorModel.active} />
              </div>}
            </>}
            {panel === 'export' && <SharePanel
              credits={historical ? ATLAS_SOURCES : sourceCredits(s.sources, yearAt(s.timeline, s.frameIndex))}
              urlExportEnabled={featureFlags.export_to_url && !isStandalone}
              onSaveHTML={exportedMap ? undefined : saveHTML}
              savingHTML={savingHTML}
              onCopyLink={copyShareLink}
              sharing={sharing}
              copied={shareCopied}
              onExport={exportImage}
              onCancelExport={cancelExport}
              onExportJSON={exportJSON}
              onExportCSV={exportCSV}
              exporting={exporting}
              progress={exportProgress}
              options={exportOptions}
              setOptions={setExportOptions}
              timeline={animation}
              historical={historical}
              view={s.view}
              readOnly={s.viewOnly}
              shareOptions={shareOptions}
              setShareOptions={setShareOptions}
              meta={s.shareMeta}
              setMeta={(meta) => set({ shareMeta: meta })}
              hasFocus={!!s.focus}
              pixelExport={exportingPixels}
            >
              {s.view === 'map' && <PixelMapPanel busy={!!exporting} progress={exportingPixels ? exporting : ''}
                onExport={exportPixelMap} onCancelExport={cancelExport} />}
            </SharePanel>}
            {!contribute && <HelpLink className="help-link help-link-panel">Help and guide</HelpLink>}
          </WorkPanel>
        )}

        {utilityOpen || contribute ? null : historical ? s.selection && atlasFrame && <AtlasInspector key={s.selection} atlas={atlas} entityId={s.selection} frame={atlasFrame}
          onSelect={key => set({ selection: key })} onClose={() => set({ selection: null })} isFocus={focusKey === s.selection} onFocus={() => applyFocus(selected)} /> : selected && s.destination === 'explore' ? <ExplorerCountryDetail region={selected} onClose={closeSelection} onFocus={() => applyFocus(selected)} isFocus={focusKey === selected.key} /> : selected && <RegionPanel
          region={selected}
          onClose={() => set({ selection: null })}
          readOnly={s.viewOnly}
          isFocus={focusKey === selected.key}
          onFocus={() => applyFocus(selected)}
        />}
        {showTimeline && <div className="timeline-dock"><TimelinePanel
          onPickCSV={() => pickFile('timeline-replace')}
          onAddCSV={() => pickFile('timeline')}
          onDownloadTemplate={() => downloadExample(s.detail, 'timeline')}
          onClose={hasTimeline(s.timeline) ? undefined : () => setPanel(null)}
          readOnly={s.viewOnly}
          curated={s.destination === 'explore'}
        /></div>}
        {atlasFrame && <div className="timeline-dock">{s.staticTimeline ? <AtlasCredit /> : <AtlasTimeline years={atlas.meta.years} />}</div>}
        {colorModel.active && (atlasFrame ? <AtlasLegend legend={colorModel.legend} inspecting={!!s.selection} /> : <Legend legend={colorModel.legend} />)}
      </main>

      {panel === 'admin' && !s.viewOnly && <Suspense fallback={<div role="status">Loading Admin…</div>}><AdminPortal /></Suspense>}
      {!exportedMap && !contribute && <WorkNav items={navItems} active={s.destination} onPick={pickDestination} className="work-nav-bottom" />}

      <div className="sr-only" role="status" aria-live="polite">{typeof hover === 'string' ? regionsByKey.get(hover)?.name : ''}</div>
      <Tooltip hover={named || hover} regionsByKey={regionsByKey} data={tooltipData} year={atlasFrame?.year} />
      <Toast msg={toast} />
      {s.saveError && <div className="save-warning" role="alert">
        <p>Too large to save in this browser — export a JSON project to keep it</p>
        <button className="btn" onClick={exportJSON}>Export JSON project</button>
        <button className="btn" onClick={() => set({ saveError: false })}>Dismiss</button>
      </div>}
      {linkError && <WorkPanel title="This map could not be opened" onClose={() => setLinkError('')} className="share-warning">
        <p role="alert">Could not open that link: {linkError}.</p>
        <button className="btn" onClick={() => setLinkError('')}>Close</button>
      </WorkPanel>}
      {incomingShare && <WorkPanel title="Open shared visualization?" onClose={() => setIncomingShare(null)} className="share-warning">
        <p>Your current project will be saved before the shared visualization opens as a new project.</p>
        <button className="btn" onClick={() => {
          if (!createProject(incomingShare.meta?.title || 'Shared visualization')) { say('Could not save your current project. Export it before opening the link.'); return; }
          applyPayload(incomingShare); setIncomingShare(null);
        }}>Save current and open link</button>
        <button className="btn" onClick={() => setIncomingShare(null)}>Keep current project</button>
      </WorkPanel>}
      {csvPreview && <CSVPreview rows={csvPreview.rows} regions={csvPreview.regions || landRegions} onClose={() => setCSVPreview(null)} onConfirm={(text) => {
        const { name, mode } = csvPreview;
        setCSVPreview(null);
        onImportFile({ name, text: async () => text }, mode, true);
      }} />}
      {featureFlags.export_to_url && pendingShare && <WorkPanel title="Your share link is ready" onClose={() => setPendingShare(null)} className="share-warning">
        <CopyableBlock kind="code" text={pendingShare} />
        <label className="control-label">Share link<input readOnly value={pendingShare} onFocus={event => event.target.select()} /></label>
        <button className="btn primary" onClick={async () => {
          if (await copyText(pendingShare)) { setPendingShare(null); say('Share link copied.'); }
          else say('Could not copy automatically. Select the link and copy it.');
        }}>Copy link</button>
      </WorkPanel>}

      <input ref={importRef} type="file" accept=".json,.csv" hidden
        onChange={(e) => { if (e.target.files[0]) onImportFile(e.target.files[0], importMode.current); e.target.value = ''; }} />
    </div>
  );
}
