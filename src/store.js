import { normalizeDerived } from './timeline.js';
import { normalizePoints } from './points.js';
import { activeProjectId, newProjectId, readProject, readProjects, removeProject, selectProject, writeProject } from './projects.js';
import { useSyncExternalStore } from 'react';
import { DEFAULT_MAP_COLORS } from './palette.js';
import { focusFor, normalizeFocus, isBoxFocus } from './focus.js';
import { DESTINATIONS, destinationFor, hasUserContent, sceneSlice, withKnownDetail } from './workspace.js';
import { normalizeDataset } from './datasets.js';
import { DEFAULT_ATLAS_VIEW, DEFAULT_ATLAS_YEAR, clampAtlasYear, normalizeAtlasView } from './atlas/model.js';

// ---------------------------------------------------------------------------
// Tiny external store with undo/redo and local persistence. Only clean,
// app-owned state is stored; renderer-mutated GeoJSON never enters this store.
// ---------------------------------------------------------------------------

const HISTORY_LIMIT = 100;

function systemTheme() {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const defaults = {
  destination: 'history',
  workspaceScenes: {},
  atlas: null,
  // document (undoable)
  points: [],
  derived: [],
  data: {},            // { [regionKey]: { color, fields: [{k,v}] } }
  // Timeline: one wide CSV of region × year. `values[key][year]` holds the raw
  // cell text; the active year is turned into an ordinary data field and run
  // through the very same choropleth pipeline as hand-entered data.
  // `series` holds every timeline that has been imported, keyed by its name;
  // `label`/`years`/`values` are whichever one is currently displayed. Keeping
  // the active series duplicated at the top level is deliberate: every reader —
  // timeline.js, the exporters, older share links — sees exactly the shape it
  // always saw, and only the switcher knows there is more than one.
  timeline: {
    label: 'Value', years: [], values: {}, series: {},
    secondsPerFrame: 1, lockScale: true, showValues: false, compactValues: true
  },
  choropleth: {
    field: '', kind: null, ramp: 'blues', scale: 'linear',
    min: null, max: null, midpoint: null, reverse: false, categoryColors: {},
    prefixes: {},      // per-field unit shown in front of displayed numbers ($, €, …)
    customColors: { low: '#eef3fb', mid: '', high: '#12508f' }
  },
  // view (not undoable)
  atlasYear: DEFAULT_ATLAS_YEAR, // the year History shows
  atlasView: DEFAULT_ATLAS_VIEW, // and how it colors it
  theme: systemTheme(), // resolved theme used by SVG and WebGL
  themePreference: 'system', // 'system' | 'light' | 'dark'
  view: 'globe',       // 'globe' | 'map'
  projection: 'naturalEarth',
  detail: 'countries', // registered political dataset ID
  layers: { rivers: false, lakes: true, graticule: false },
  mapColors: DEFAULT_MAP_COLORS,
  // Rotations per minute, 0 for a still globe. This is exactly the unit
  // OrbitControls' `autoRotateSpeed` is in — 2.0 is one orbit every 30 seconds
  // — so it reaches three.js without conversion.
  rotationsPerMinute: 0,
  selection: null,     // regionKey
  // Area of focus: { key, detail, name }, or null. Unlike `selection` this is
  // part of the saved document — it travels with projects, share links, and
  // exports — because it says what the map is *about*, not what is under the
  // pointer right now.
  focus: null,
  playing: false,
  frameIndex: 0,
  webglOk: true,
  saveError: false,
  // View-only is a presentation mode, not a security boundary: the data still
  // travels inside the link. It is view state, never persisted, so a visitor
  // who makes an editable copy is not stuck in it on their next visit.
  viewOnly: false,
  // A view-only link may carry its timeline without the controls; like
  // `viewOnly`, this is presentation state and never persisted.
  staticTimeline: false,
  // Where the loaded data came from, for the list in the data panel. Labels
  // only — the rows themselves are derived from the data that actually exists,
  // so a share link with no provenance still lists what it carries.
  sources: { data: null, series: {} },
  shareMeta: null,     // { title, description, source, date, author }
  onboarded: false     // dismissed the first-visit choice
};

// The three named speeds this app used before the control became a number.
// Kept only so saved projects and older share links migrate to the rate they
// were actually turning at.
const LEGACY_RPM = { slow: 0.25, normal: 0.6, fast: 1.6 };

/** Rotations per minute, from either the new field or the old boolean pair. */
export function normalizeRotation(saved) {
  if (!saved || typeof saved !== 'object') return 0;
  const direct = Number(saved.rotationsPerMinute);
  if (Number.isFinite(direct)) return Math.max(0, Math.min(60, direct));
  // A stored project predating the numeric control: off means off, and on means
  // whichever of the three speeds it was set to.
  if (!saved.autoRotate) return 0;
  return LEGACY_RPM[saved.rotateSpeed] ?? LEGACY_RPM.normal;
}

/** The rate the control offers when a still globe is switched on. */
export const DEFAULT_RPM = LEGACY_RPM.normal;

/** Accept only a well-formed timeline; anything else falls back to an empty one. */
export function normalizeTimeline(t) {
  const base = defaults.timeline;
  if (!t || typeof t !== 'object') return base;
  const years = Array.isArray(t.years) ? t.years.map(String) : [];
  const values = t.values && typeof t.values === 'object' ? t.values : {};
  const seconds = Number(t.secondsPerFrame);
  const label = typeof t.label === 'string' && t.label.trim() ? t.label : base.label;
  // A project saved before multiple series existed has only the active one;
  // adopt it as the first entry so the switcher has something to show.
  const series = {};
  const source = t.series && typeof t.series === 'object' ? t.series : {};
  for (const [name, entry] of Object.entries(source)) {
    if (!name || !entry || typeof entry !== 'object') continue;
    const entryYears = Array.isArray(entry.years) ? entry.years.map(String) : [];
    if (!entryYears.length) continue;
    series[name] = { years: entryYears, values: entry.values && typeof entry.values === 'object' ? entry.values : {} };
  }
  if (years.length && !series[label]) series[label] = { years, values };
  // Written without the duplicate (see `persist`), so rehydrate the active
  // series from the set it was stored in.
  const active = series[label];
  const activeYears = years.length ? years : (active?.years || []);
  const activeValues = years.length ? values : (active?.values || {});
  return {
    label,
    years: activeYears,
    values: activeYears.length ? activeValues : {},
    series,
    secondsPerFrame: Number.isFinite(seconds) && seconds > 0 ? Math.min(60, seconds) : base.secondsPerFrame,
    lockScale: t.lockScale !== false,
    showValues: t.showValues === true,
    compactValues: t.compactValues !== false
  };
}

/** Swap which imported series is on screen, leaving the rest in place. */
export function activateSeries(timeline, label) {
  const entry = timeline.series?.[label];
  if (!entry) return timeline;
  return { ...timeline, label, years: entry.years, values: entry.values };
}

/** Add or replace one named series and make it the active one. */
export function putSeries(timeline, label, years, values) {
  const series = { ...(timeline.series || {}), [label]: { years, values } };
  return { ...timeline, label, years, values, series };
}

let projectId = activeProjectId() || newProjectId();
let projectName = readProjects().find((project) => project.id === projectId)?.name || 'Untitled project';

function restore() {
  try {
    let saved = readProject(projectId);
    if (!saved || typeof saved !== 'object') return defaults;
    saved = withKnownDetail(saved);
    const themePreference = ['light', 'dark'].includes(saved.themePreference) ? saved.themePreference : 'system';
    return {
      ...defaults,
      ...saved,
      destination: destinationFor(saved),
      workspaceScenes: saved.workspaceScenes && typeof saved.workspaceScenes === 'object' ? saved.workspaceScenes : {},
      data: saved.data && typeof saved.data === 'object' ? saved.data : {},
      points: normalizePoints(saved.points),
      derived: normalizeDerived(saved.derived),
      timeline: normalizeTimeline(saved.timeline),
      choropleth: {
        ...defaults.choropleth,
        ...(saved.choropleth || {}),
        prefixes: saved.choropleth?.prefixes && typeof saved.choropleth.prefixes === 'object'
          ? saved.choropleth.prefixes
          : {},
        customColors: { ...defaults.choropleth.customColors, ...(saved.choropleth?.customColors || {}) }
      },
      layers: { ...defaults.layers, ...(saved.layers || {}) },
      mapColors: { ...defaults.mapColors, ...(saved.mapColors || {}) },
      focus: normalizeFocus(saved.focus),
      atlasYear: clampAtlasYear(saved.atlasYear),
      atlasView: normalizeAtlasView(saved.atlasView),
      sources: {
        data: saved.sources?.data || null,
        series: saved.sources?.series && typeof saved.sources.series === 'object' ? saved.sources.series : {}
      },
      themePreference,
      theme: themePreference === 'system' ? systemTheme() : themePreference,
      selection: null,
      playing: false,
      frameIndex: Math.max(0, Math.min(normalizeTimeline(saved.timeline).years.length - 1, Number(saved.frameIndex) || 0)),
      webglOk: true,
      viewOnly: false,
      staticTimeline: false,
      shareMeta: saved.shareMeta && typeof saved.shareMeta === 'object' ? saved.shareMeta : null,
      rotationsPerMinute: normalizeRotation(saved),
      onboarded: saved.onboarded === true
    };
  } catch { return defaults; }
}

let state = restore();
let past = [];
let future = [];
let sceneHistory = {};
const listeners = new Set();

function persist() {
  // Someone else's map on screen is not this visitor's project (see viewDocument).
  if (state.viewOnly) return true;
  try {
    const { webglOk, selection, playing, viewOnly, staticTimeline, saveError, ...clean } = state;
    // The active series is deliberately duplicated in memory — at the top level
    // and inside `series` — so every reader sees the shape it always saw. In
    // storage that duplicate is pure waste against an uncompressed quota: a
    // fifty-year timeline was writing its values twice, 400 KB where 200 KB
    // would do. `normalizeTimeline` puts it back on the way in.
    const timeline = clean.timeline;
    if (timeline?.series?.[timeline.label]) {
      const { years, values, ...rest } = timeline;
      clean.timeline = rest;
    }
    writeProject(projectId, projectName, clean);
    if (state.saveError) {
      state = { ...state, saveError: false };
      listeners.forEach((listener) => listener());
    }
    return true;
  } catch (error) {
    // Storage may be disabled or full; quota failures need a visible escape.
    if (error?.name === 'QuotaExceededError' && !state.saveError) {
      state = { ...state, saveError: true };
      listeners.forEach((listener) => listener());
    }
    return false;
  }
}

let persistTimer = null;
function flushPersist() {
  if (persistTimer === null) return;
  clearTimeout(persistTimer);
  persistTimer = null;
  persist();
}

function emit(patch) {
  // Playback changes the year several times a second; it is saved when it stops.
  const passing = ['frameIndex', 'selection', 'saveError', ...(state.playing ? ['atlasYear', 'playing'] : state.destination === 'history' ? [] : ['playing'])];
  if (!patch || Object.keys(patch).some((key) => !passing.includes(key))) {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(flushPersist, 400);
  }
  listeners.forEach((l) => l());
}

if (typeof document !== 'undefined') document.addEventListener('visibilitychange', flushPersist);
if (typeof window !== 'undefined') window.addEventListener('pagehide', flushPersist);

export function getState() { return state; }

export function subscribe(l) { listeners.add(l); return () => listeners.delete(l); }

function docSlice(s) {
  return { data: s.data, timeline: s.timeline, choropleth: s.choropleth, sources: s.sources, focus: s.focus, points: s.points, derived: s.derived, atlas: s.atlas, shareMeta: s.shareMeta };
}

function snapshotLike(s, snapshot) {
  return Object.fromEntries(Object.keys(snapshot).map((key) => [key, s[key]]));
}

/** Update view-level state (no history entry). */
export function set(patch) {
  state = { ...state, ...patch };
  emit(patch);
}

/** Swap destination context without replacing a project or spending an undo step. */
export function switchDestination(destination) {
  if (!DESTINATIONS.includes(destination) || state.viewOnly || destination === state.destination) return;
  const previous = state.destination;
  const scenes = { ...state.workspaceScenes, [previous]: sceneSlice(state) };
  const scene = { ...sceneSlice(structuredClone(defaults)), ...(scenes[destination] || {}) };
  scene.detail = normalizeDataset(scene.detail);
  scene.timeline = normalizeTimeline(scene.timeline);
  scene.points = normalizePoints(scene.points);
  scene.derived = normalizeDerived(scene.derived);
  scene.choropleth = { ...defaults.choropleth, ...scene.choropleth };
  scene.sources = { data: null, series: {}, ...scene.sources };
  if (!scene.data || typeof scene.data !== 'object') scene.data = {};
  scene.frameIndex = Math.max(0, Math.min(scene.timeline.years.length - 1, Number(scene.frameIndex) || 0));
  delete scenes[destination];
  sceneHistory[previous] = { past, future };
  ({ past, future } = sceneHistory[destination] || { past: [], future: [] });
  const compatible = state.detail === scene.detail && ![previous, destination].includes('history');
  state = { ...state, ...scene, destination, workspaceScenes: scenes, playing: false,
    ...(compatible ? { selection: state.selection, focus: state.focus } : {}) };
  emit();
}

/** Update document state, pushing an undo step. */
export function commit(patch) {
  past.push(docSlice(state));
  if (past.length > HISTORY_LIMIT) past.shift();
  future = [];
  state = { ...state, ...patch };
  emit();
}

// World Bank values are keyed by country, and the detail level is not part of
// the history, so stepping back to an indicator brings its geography with it.
const onOwnGeography = (next) => (next.atlas && next.detail !== 'countries'
  ? { ...next, detail: 'countries', selection: null } : next);

// A view-only visitor has no undo buttons, and the shortcut would step back past
// the shared map itself, leaving an empty one behind the view-only bar.
export function undo() {
  if (state.viewOnly || !past.length) return;
  const snapshot = past.pop();
  future.push(snapshotLike(state, snapshot));
  state = onOwnGeography({ ...state, ...snapshot });
  emit();
}

export function redo() {
  if (state.viewOnly || !future.length) return;
  const snapshot = future.pop();
  past.push(snapshotLike(state, snapshot));
  state = onOwnGeography({ ...state, ...snapshot });
  emit();
}

export function canUndo() { return past.length > 0; }
export function canRedo() { return future.length > 0; }

/** Replace the whole document (share-link load, JSON import). */
export function loadDocument(doc, viewPatch = {}, { snapshotView = true } = {}) {
  const snapshot = docSlice(state);
  for (const key of ['destination', 'workspaceScenes']) if (Object.hasOwn(doc, key)) snapshot[key] = state[key];
  if (snapshotView) {
    for (const key of ['view', 'detail', 'projection', 'layers', 'mapColors']) {
      if (Object.hasOwn(viewPatch, key)) snapshot[key] = state[key];
    }
  }
  past.push(snapshot);
  if (past.length > HISTORY_LIMIT) past.shift();
  future = [];
  state = { ...state, ...doc, ...viewPatch };
  emit();
}

/**
 * Show a view-only map. Nothing on screen is saved until it is copied, so the
 * visitor's own project stays as it was in storage, and the next link opens
 * without asking what to do with this one.
 */
export function viewDocument(doc, viewPatch) {
  flushPersist();
  loadDocument(doc, { ...viewPatch, viewOnly: true });
}

/** Put the visitor's own project back in place of a view-only map. */
export function leaveView() {
  if (!state.viewOnly) return;
  const { webglOk } = state;
  state = { ...restore(), webglOk };
  if (!webglOk) state.view = 'map';
  past = []; future = []; sceneHistory = {};
  listeners.forEach((listener) => listener());
}

/** Make the view-only map on screen a project, without replacing one that has work in it. */
export function keepViewedCopy(name) {
  let own = null;
  try { own = readProject(projectId); } catch { /* An unreadable project is kept, not reused. */ own = { data: { unreadable: {} } }; }
  if (own && [own, ...Object.values(own.workspaceScenes || {})].some(hasUserContent)) projectId = newProjectId();
  state = { ...state, viewOnly: false, staticTimeline: false, shareMeta: null, onboarded: true };
  past = []; future = []; sceneHistory = {};
  return saveProject(name);
}

// Clear only the active project's user data; geography and releases stay installed.
export function clearCurrentData() {
  commit({ data: {}, points: [], derived: [], sources: { data: null, series: {} },
    timeline: structuredClone(defaults.timeline), choropleth: structuredClone(defaults.choropleth) });
  set({ playing: false, frameIndex: 0 });
}

// --- region data helpers ---------------------------------------------------

export function setRegionColor(key, color) {
  const cur = state.data[key] || { fields: [] };
  const data = { ...state.data, [key]: { ...cur, color } };
  if (!color && !(cur.fields || []).length) delete data[key];
  commit({ data });
}

export function clearRegionColor(key) {
  const cur = state.data[key];
  if (!cur?.color) return;
  const data = { ...state.data, [key]: { ...cur } };
  delete data[key].color;
  if (!(data[key].fields || []).length) delete data[key];
  commit({ data });
}

export function setRegionFields(key, fields) {
  const cur = state.data[key] || {};
  const data = { ...state.data, [key]: { ...cur, fields } };
  if (!fields.length && !cur.color) delete data[key];
  commit({ data });
}

// --- detail level ----------------------------------------------------------

/**
 * Switch between countries and subdivisions. In Explore a region focus is only
 * the trace of a selection, so it leaves with it; Create keeps a focus that was
 * set on purpose. An indicator has no subdivision values to show.
 */
export function setDetail(detail) {
  const exploring = state.destination === 'explore';
  if (exploring && state.atlas && detail !== 'countries') return;
  const { focus } = state;
  const stale = exploring && focus && !isBoxFocus(focus) && focus.detail !== detail;
  set({ detail, selection: null, ...(stale ? { focus: null } : {}) });
}

// --- area of focus ---------------------------------------------------------
// Set through `set`, not `commit`: like the view, the projection and the detail
// level, the focus is a framing decision rather than a data edit, and it should
// not spend an undo step or land between two edits in the history.

export function setFocus(region, detail) {
  set({ focus: focusFor(region, detail) });
}

/**
 * Close the selected region. In Explore the region's focus was only the trace of
 * selecting it and leaves too; a drawn area was asked for in its own right, and
 * stays until it is cleared.
 */
export function clearSelection() {
  const { destination, focus } = state;
  set({ selection: null, ...(destination === 'explore' && !isBoxFocus(focus) ? { focus: null } : {}) });
}

export function clearFocus() {
  if (!state.focus) return;
  set({ focus: null });
}

export function resetRegion(key) {
  if (!state.data[key]) return;
  const data = { ...state.data };
  delete data[key];
  commit({ data });
}

// --- React hook ------------------------------------------------------------

export function useStore(selector = (s) => s) {
  const snapshot = () => selector(state);
  // The same snapshot serves string rendering, which is how the tests render panels.
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

// --- named local projects ---------------------------------------------------
export function getProjects() { return readProjects(); }
export function getProjectId() { return projectId; }
export function saveProject(name = projectName) {
  projectName = name.trim() || 'Untitled project';
  clearTimeout(persistTimer); persistTimer = null;
  const saved = persist();
  state = { ...state };
  listeners.forEach((listener) => listener());
  return saved;
}
export function createProject(name = 'Untitled project', duplicate = false) {
  if (!saveProject()) return false;
  projectId = newProjectId(); projectName = name.trim() || 'Untitled project';
  if (!duplicate) state = { ...defaults, destination: 'create', theme: state.theme, themePreference: state.themePreference, onboarded: true, webglOk: state.webglOk, view: state.webglOk ? 'globe' : 'map' };
  else state = { ...state, viewOnly: false, staticTimeline: false };
  past = []; future = []; sceneHistory = {};
  return saveProject();
}
export function openProject(id) {
  if (id === projectId) return true;
  if (!saveProject()) return false;
  const record = readProjects().find((row) => row.id === id);
  if (!record || !readProject(id)) return false;
  selectProject(id); projectId = id; projectName = record.name;
  const webglOk = state.webglOk;
  state = { ...restore(), webglOk };
  if (!webglOk) state.view = 'map';
  past = []; future = []; sceneHistory = {};
  listeners.forEach((listener) => listener());
  return true;
}
export function deleteProject(id) {
  const webglOk = state.webglOk;
  removeProject(id);
  if (id === projectId) {
    const next = readProjects()[0];
    if (next) { selectProject(next.id); projectId = next.id; projectName = next.name; state = restore(); }
    else { projectId = newProjectId(); projectName = 'Untitled project'; state = { ...defaults, onboarded: true }; saveProject(); }
    state = { ...state, webglOk, view: webglOk ? state.view : 'map' };
    past = []; future = []; sceneHistory = {};
  }
  state = { ...state }; listeners.forEach((listener) => listener());
}

