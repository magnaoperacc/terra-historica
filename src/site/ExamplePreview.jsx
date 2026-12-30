import { Suspense, lazy, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import MapView from '../MapView.jsx';
import { loadLand } from '../geo.js';
import { loadAtlasPreview } from '../atlas/frames.js';
import { buildAtlasColorModel } from '../atlas/colors.js';
import { formatAtlasYear } from '../atlas/model.js';
import { getMapPalette } from '../palette.js';
import { useStore } from '../store.js';
import { Tooltip } from '../ui.jsx';
import { detectWebGL } from '../webgl.js';
import { DEMO_STEP, DEMO_VIEW, demoReducer, demoStart } from './demo.js';

// A globe that cannot be downloaded is treated like one that cannot be drawn.
const GlobeView = lazy(() => import('../GlobeView.jsx').catch(() => ({ default: GlobeMissing })));
function GlobeMissing({ standalone: { onFail } }) {
  useEffect(() => { onFail(); }, [onFail]);
  return null;
}

const NONE = [], NO_DATA = {}, NO_KEYS = new Map(), noColor = () => null;
// Europe, Africa and western Asia, where most of the century's borders moved.
// Further off on a tall, narrow stage, so the whole globe fits its width.
const opening = (el) => ({ lat: 24, lng: 38, altitude: el.clientWidth < el.clientHeight ? 3 : 1.75 });
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The landing page's demo: a century of borders, played once. It reuses the
 * workspace's own globe, map, frames and colours, because a separate mock would
 * drift from the product it is advertising, but it never writes to the store,
 * so nothing done here can alter the visitor's saved workspace.
 */
export default function ExamplePreview() {
  const [atlas, setAtlas] = useState(null);
  const [land, setLand] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [hover, setHover] = useState(null);
  const [picked, setPicked] = useState(null);      // a territory tapped on a touch screen
  const [pointing, setPointing] = useState(false); // really pointing, not just scrolled under the cursor
  const [visible, setVisible] = useState(false);
  const [webgl, setWebgl] = useState(detectWebGL);
  const [view, setView] = useState(webgl ? 'globe' : 'map');
  const [globeReady, setGlobeReady] = useState(false);
  const [{ index, playing }, dispatch] = useReducer(demoReducer, null, () => demoStart(reducedMotion()));
  const { theme, mapColors } = useStore((s) => s);
  const host = useRef(null), globeApi = useRef(null), mapApi = useRef(null), touch = useRef(false);

  useEffect(() => {
    let dead = false;
    setFailed(false);
    Promise.all([loadAtlasPreview(), loadLand()]).then(
      ([nextAtlas, nextLand]) => { if (!dead) { setAtlas(nextAtlas); setLand(nextLand); } },
      () => { if (!dead) setFailed(true); }
    );
    return () => { dead = true; };
  }, [attempt]);

  const years = useMemo(() => (atlas ? Object.keys(atlas.meta.years).map(Number) : NONE), [atlas]);
  const last = years.length - 1, year = years[index];
  const frame = useMemo(() => atlas?.frame(year), [atlas, year]);
  const regions = frame?.regions || NONE;
  const landRegions = useMemo(() => (land ? [{ key: 'land', name: '', feature: { type: 'Feature', properties: {}, geometry: land } }] : NONE), [land]);
  const colorModel = useMemo(
    () => (frame ? buildAtlasColorModel(frame, DEMO_VIEW, theme, getMapPalette(theme, mapColors)) : null),
    [frame, theme, mapColors]
  );

  // Half in view and in a tab that is showing: otherwise the years would go by
  // with nobody watching.
  useEffect(() => {
    let inView = false;
    const sync = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => { inView = entry.intersectionRatio >= 0.5; sync(); }, { threshold: 0.5 });
    observer.observe(host.current);
    document.addEventListener('visibilitychange', sync);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', sync); };
  }, []);

  const ready = !!frame && (view === 'map' || globeReady);
  const held = pointing && !!hover;
  const running = playing && visible && ready && !held;
  useEffect(() => {
    if (!running) return undefined;
    const timer = setTimeout(() => dispatch({ type: 'tick', last }), DEMO_STEP);
    return () => clearTimeout(timer);
  }, [running, index, last]);

  // Pointing at a territory holds the year; dragging the globe under it does not.
  const onPointerMove = (event) => {
    if (event.pointerType !== 'touch' && (event.movementX || event.movementY)) setPointing(!event.buttons);
  };
  const onSelect = useCallback((key) => {
    setPicked(touch.current ? key : null);
    if (key) dispatch({ type: 'stop' });
  }, []);
  const act = (action) => { setHover(null); setPicked(null); setPointing(false); dispatch(action); };
  const show = (next) => { setHover(null); setPicked(null); setPointing(false); setView(next); };

  const onReady = useCallback(() => setGlobeReady(true), []);
  const onFail = useCallback(() => { setWebgl(false); setView('map'); }, []);
  const standalone = useMemo(
    () => ({ active: view === 'globe' && visible, playing, at: opening, onReady, onFail }),
    [view, visible, playing, onReady, onFail]
  );

  const shared = { regions, frame, land, rivers: null, lakes: null, onSelect, onHover: setHover, colorForRegion: colorModel?.color || noColor };
  const playLabel = playing ? 'Pause' : index === last ? 'Replay' : 'Play';

  return (
    <div className="example-live" ref={host}>
      <div
        className="example-view"
        onPointerDownCapture={(event) => { touch.current = event.pointerType === 'touch'; }}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setPointing(false)}
        onKeyDown={() => setPointing(true)}
        onBlur={() => { setPointing(false); setHover(null); }}
      >
        {webgl && frame && (
          <div className="example-layer" hidden={view !== 'globe'}>
            <Suspense fallback={null}>
              <GlobeView {...shared} landRegions={landRegions} apiRef={globeApi} standalone={standalone} />
            </Suspense>
          </div>
        )}
        {view === 'map' && <div className="example-layer"><MapView {...shared} atlasView={DEMO_VIEW} apiRef={mapApi} /></div>}
      </div>
      {ready && <>
        <p className="example-year">{formatAtlasYear(year)}</p>
        {webgl && (
          <div className="btn-group example-switch" role="group" aria-label="Map view">
            <button type="button" className={`btn ${view === 'globe' ? 'active' : ''}`} aria-pressed={view === 'globe'} onClick={() => show('globe')}>3D globe</button>
            <button type="button" className={`btn ${view === 'map' ? 'active' : ''}`} aria-pressed={view === 'map'} onClick={() => show('map')}>2D map</button>
          </div>
        )}
        <div className="example-years">
          <button type="button" className="btn primary example-play" onClick={() => act({ type: 'toggle', last })}>{playLabel}</button>
          <div role="group" aria-label="Year">
            {years.map((y, i) => (
              <button key={y} type="button" className={`btn ${i === index ? 'active' : ''}`} aria-pressed={i === index} onClick={() => act({ type: 'pick', index: i })}>{formatAtlasYear(y)}</button>
            ))}
          </div>
        </div>
      </>}
      {!ready && (
        <div className="example-loading">
          {failed ? (
            <div role="alert">
              <p>The demo could not be loaded.</p>
              <button className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
            </div>
          ) : (
            <div role="status">
              <span className="example-spinner" aria-hidden="true" />
              <p>Loading the demo…</p>
            </div>
          )}
        </div>
      )}
      <Tooltip hover={(playing && !held ? null : hover) || picked} regionsByKey={frame?.byKey || NO_KEYS} data={NO_DATA} year={year} showForm={false} />
    </div>
  );
}
