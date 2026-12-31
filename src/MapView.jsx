import { preparePixelScene } from './pixelMap.js';
import { PROJECTIONS, exportProjection, geographicBorders, outlineGeometry } from './mapProjections.js';
export { PROJECTIONS } from './mapProjections.js';
import { useRegionKeyboard } from './useRegionKeyboard.js';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { geoPath, geoGraticule10 } from 'd3-geo';
import { select } from 'd3-selection';
import { zoom, zoomIdentity } from 'd3-zoom';
import { interpolateZoom } from 'd3-interpolate';
import { getMapPalette } from './palette.js';
import { atlasOutline } from './atlas/coast.js';
import { useStore } from './store.js';
import { onWheelZoom } from './wheelZoom.js';
import { boxBounds, boxOutline, dimBorderColor, fitTransform, focusBounds, projectedBounds, screenBox, shouldAnimate } from './focus.js';

const SPHERE = { type: 'Sphere' };

// The province dataset is 4,599 regions. Rendering each one as a filled path is
// unavoidable — they need individual fills — but everything else is kept off
// that list: pointer events are delegated to the parent group, borders are one
// merged path, and the fills only re-render when a color actually changes.
const RegionFills = memo(function RegionFills({ regionPaths, colorForRegion }) {
  return (
    <g className="region-fills">
      {regionPaths.map(({ r, d }) => (
        <path key={r.key} data-region-key={r.key} aria-label={r.name} d={d} fill={colorForRegion(r.key)} />
      ))}
    </g>
  );
});

// `stroke-width` is inherited, so 1,355 lakes take one attribute write when the
// zoom changes rather than 1,355 of them.
const LakeFills = memo(function LakeFills({ lakePaths, water }) {
  return (
    <g className="lake-fills" data-hairline="0.5" strokeWidth="0.5">
      {lakePaths.map(({ d }, i) => <path key={`lk${i}`} data-lake-index={i} d={d} fill={water} stroke={water} />)}
    </g>
  );
});

const RiverLines = memo(function RiverLines({ d, water }) {
  if (!d) return null;
  return <path d={d} fill="none" stroke={water} data-hairline="0.8" strokeWidth="0.8" pointerEvents="none" />;
});

function MapView({ regions, frame = null, land = null, rivers, lakes, waterIn = null, onSelect, onHover, colorForRegion, focusKey, focusBox, drawing, onDrawn, apiRef, active = true, atlasView: fixedView = null }) {
  const onRegionKey = useRegionKeyboard(regions, onHover, onSelect);
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const panRef = useRef(null);   // outer group: translation only, composited
  const gRef = useRef(null);     // inner group: scale only
  const zoomRef = useRef(null);
  const transformRef = useRef(zoomIdentity);
  const watchersRef = useRef(new Set());
  const [size, setSize] = useState({ w: 800, h: 500 });

  const { theme, mapColors, layers, selection, projection, points, atlasView: savedView } = useStore((s) => s);
  const atlasView = fixedView || savedView; // the landing page's map is not the visitor's own
  // Memoized: this object feeds the API effect's dependency list, and a fresh
  // one every render made that effect — and the frame renderer it rebuilds —
  // run on every render.
  const pal = useMemo(() => getMapPalette(theme, mapColors), [theme, mapColors]);
  // Borders elsewhere recede with the fills they divide; the focused region's
  // own boundary is redrawn on top of them at full strength.
  const borderColor = dimBorderColor(pal, !!focusKey || !!focusBox);

  useEffect(() => {
    const el = wrapRef.current;
    // See GlobeView: ResizeObserver runs with the rendering steps, so a tab that
    // is not painting — or a phone mid-rotation — can miss the change entirely.
    // The window events fire regardless, and re-measuring is idempotent.
    const measure = () => {
      if (el.clientWidth && el.clientHeight) {
        setSize((current) => (current.w === el.clientWidth && current.h === el.clientHeight
          ? current
          : { w: el.clientWidth, h: el.clientHeight }));
      }
      watchersRef.current.forEach((fn) => fn());
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const remeasure = () => { measure(); requestAnimationFrame(measure); setTimeout(measure, 250); };
    window.addEventListener('resize', remeasure);
    window.addEventListener('orientationchange', remeasure);
    document.addEventListener('visibilitychange', remeasure);
    setSize({ w: el.clientWidth || 800, h: el.clientHeight || 500 });
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', remeasure);
      window.removeEventListener('orientationchange', remeasure);
      document.removeEventListener('visibilitychange', remeasure);
    };
  }, []);

  const proj = useMemo(() => {
    const p = PROJECTIONS[projection].make();
    p.fitExtent([[10, 10], [size.w - 10, size.h - 10]], SPHERE);
    return p;
  }, [projection, size.w, size.h]);

  const path = useMemo(() => geoPath(proj), [proj]);

  // Consecutive atlas years share most outlines, so each is projected once per
  // projection and found again by its feature.
  const projected = useMemo(() => new WeakMap(), [path]); // eslint-disable-line react-hooks/exhaustive-deps
  const pathsFor = useCallback((list) => list.map((r) => {
    if (!projected.has(r.feature)) projected.set(r.feature, { d: path(r.feature) || '', border: path(r.atlas.border) || '' });
    return { r, ...projected.get(r.feature) };
  }), [path, projected]);
  const regionPaths = useMemo(
    () => frame ? pathsFor(regions).map(({ r, d }) => ({ r, d, outline: d })) : regions.map((r) => {
      const d = path(r.feature) || '';
      // Stroked separately only where 180° cuts the region; see outlineGeometry.
      const outline = outlineGeometry(r.feature.geometry);
      return { r, d, outline: outline === r.feature.geometry ? d : path(outline) || '' };
    }),
    [regions, path, frame, pathsFor]
  );
  // One merged outline for every region, drawn last so borders sit above the
  // fills, the lakes, and the rivers. It is the fills' own path data reused
  // verbatim (less the cut at 180°, which is not a border), so the outline
  // cannot drift off the land the way it did in the 3D view when the two lived
  // at different altitudes.
  const bordersPath = useMemo(() => (frame ? pathsFor(regions).map(({ border }) => border) : regionPaths.map(({ outline }) => outline)).join(''),
    [regionPaths, frame, regions, pathsFor]);
  // Historical territories reach a little past the shore. The sea is painted
  // back over them, which gives every year the same coastline.
  const landPath = useMemo(() => (frame && land ? path(land) || '' : ''), [!frame, land, path]); // eslint-disable-line react-hooks/exhaustive-deps
  const hatchPath = useMemo(() => (frame && atlasView.colonies && ['form', 'area', 'empire'].includes(atlasView.lens)
    ? regionPaths.filter(({ r }) => r.atlas.colony).map(({ d }) => d).join('') : ''), [frame, atlasView.colonies, atlasView.lens, regionPaths]);
  const changedPaths = useMemo(() => (frame && atlasView.shifts
    ? pathsFor(regions.filter((r) => frame.changed.has(r.key))) : []), [frame, atlasView.shifts, regions, pathsFor]);
  const outlineOf = useCallback((key) => {
    const hit = key && regionPaths.find(({ r }) => r.key === key);
    return hit ? (frame ? path(atlasOutline(hit.r, land)) : hit.outline) || '' : '';
  }, [regionPaths, frame, path, land]);
  const selectionPath = useMemo(() => outlineOf(selection), [outlineOf, selection]);
  const focusPath = useMemo(() => outlineOf(focusKey), [outlineOf, focusKey]);
  // A drawn area is ordinary GeoJSON by the time it reaches the renderer, so it
  // takes the same outline treatment the region focus does.
  const focusBoxPath = useMemo(
    () => (focusBox ? path(boxOutline(focusBox)) || '' : ''),
    [path, focusBox]
  );
  const focusOutline = focusPath || focusBoxPath;
  const spherePath = useMemo(() => path(SPHERE) || '', [path]);
  const graticulePath = useMemo(
    () => (layers.graticule ? path(geoGraticule10()) || '' : ''),
    [path, layers.graticule]
  );
  // Kept like the outlines above: from year to year nearly every lake stays.
  const waterPaths = useCallback((collection) => collection.features.map((f) => {
    if (!projected.has(f)) projected.set(f, { feature: f, d: path(f) || '', shore: f.shore ? path(f.shore) || '' : '' });
    return projected.get(f);
  }).filter((x) => x.d), [path, projected]);
  const riversPath = useMemo(() => (layers.rivers && rivers ? waterPaths(rivers).map(({ d }) => d).join('') : ''), [waterPaths, layers.rivers, rivers]);
  const lakePaths = useMemo(() => (layers.lakes && lakes ? waterPaths(lakes) : []), [waterPaths, layers.lakes, lakes]);
  const shoresPath = useMemo(() => lakePaths.map(({ shore }) => shore).join(''), [lakePaths]);

  // --- drawing an area ---------------------------------------------------------
  // A rubber-band rectangle in screen space, converted to lng/lat on release
  // through the projection's own inverse (see `screenBox`), so the result is a real geographic
  // box rather than a screen artefact: it stays put when the projection or the
  // zoom changes, and it means the same thing to the globe.
  const [drag, setDrag] = useState(null);
  const drewRef = useRef(false);   // the press now ending was a drawing, not a click

  const toProjected = useCallback((clientX, clientY) => {
    const rect = svgRef.current.getBoundingClientRect();
    return transformRef.current.invert([clientX - rect.left, clientY - rect.top]);
  }, []);

  useEffect(() => {
    if (!drawing) { setDrag(null); return undefined; }
    const el = svgRef.current;
    const rect = () => el.getBoundingClientRect();
    let start = null;

    const down = (e) => {
      if (e.button !== 0) return;
      const box = rect();
      start = { x: e.clientX - box.left, y: e.clientY - box.top, clientX: e.clientX, clientY: e.clientY };
      setDrag({ x0: start.x, y0: start.y, x1: start.x, y1: start.y });
      el.setPointerCapture?.(e.pointerId);
      e.preventDefault();
      e.stopPropagation();
    };
    const move = (e) => {
      if (!start) return;
      const box = rect();
      setDrag({ x0: start.x, y0: start.y, x1: e.clientX - box.left, y1: e.clientY - box.top });
      e.preventDefault();
    };
    const up = (e) => {
      if (!start) return;
      const from = toProjected(start.clientX, start.clientY);
      const to = toProjected(e.clientX, e.clientY);
      const moved = Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY);
      start = null;
      drewRef.current = true;
      setDrag(null);
      // A click rather than a drag, or a rectangle that missed the globe: leave
      // the existing focus alone rather than inventing an area.
      onDrawn?.(moved < 6 ? null : screenBox(proj, from, to));
    };

    // The browser took the gesture over, so there is no end point to use.
    const cancel = () => { start = null; setDrag(null); };

    // Capture phase, so the rectangle wins over d3-zoom's own pan for as long
    // as drawing is armed; zoom is re-enabled the moment it is disarmed.
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('pointermove', move, true);
    el.addEventListener('pointerup', up, true);
    el.addEventListener('pointercancel', cancel, true);
    select(el).on('.zoom', null);
    return () => {
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('pointermove', move, true);
      el.removeEventListener('pointerup', up, true);
      el.removeEventListener('pointercancel', cancel, true);
      if (zoomRef.current) select(el).call(zoomRef.current).on('dblclick.zoom', null);
    };
  }, [drawing, onDrawn, proj, toProjected]);

  // --- delegated pointer handling ---------------------------------------------
  // One listener for the whole map instead of two per region, so hovering never
  // touches the 4,599 filled paths.
  const resolve = useCallback((target) => {
    const lakeIndex = target?.getAttribute?.('data-lake-index');
    if (lakeIndex != null) return { lake: lakePaths[+lakeIndex]?.feature?.properties || {} };
    const key = target?.getAttribute?.('data-region-key');
    return key || null;
  }, [lakePaths]);

  const handleMove = useCallback((e) => onHover(resolve(e.target)), [onHover, resolve]);
  const handleClick = useCallback((e) => {
    // Letting go of a drawn rectangle also fires a click, by which time drawing
    // is already over. Taken for a click on empty map, it cleared the new focus.
    if (drawing || drewRef.current || e.defaultPrevented) return;
    const key = e.target?.getAttribute?.('data-region-key');
    onSelect(key || null);
  }, [onSelect, drawing]);

  useEffect(() => {
    const outside = (event) => { if (!wrapRef.current?.contains(event.target)) onHover(null); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [onHover]);

  // --- zoom / pan --------------------------------------------------------------

  /**
   * Keep every hairline one pixel wide, by rewriting its width for the current
   * scale instead of asking the renderer to do it.
   *
   * This used to be `vector-effect: non-scaling-stroke`, which is the obvious
   * spelling and the reason panning the subdivision view crawled: the browser
   * re-derives stroke geometry for the whole subtree whenever the group's
   * transform changes, and the merged border path alone carries about 750,000
   * vertices. Dividing the width by the scale gives the same picture, and —
   * because a pan does not change the scale — costs nothing at all while
   * dragging. Widths are written as attributes rather than through a
   * stylesheet so they survive `rasterizeSVG` serializing the live SVG for a
   * PNG export, where no stylesheet comes along.
   */
  const applyStrokeScale = useCallback((k) => {
    const root = gRef.current;
    if (!root) return;
    for (const el of root.querySelectorAll('[data-hairline]')) {
      el.setAttribute('stroke-width', String(+el.dataset.hairline / k));
    }
  }, []);

  /**
   * The zoom transform, split across two elements.
   *
   * `translate(x, y) scale(k)` on one group means a pan rewrites the same
   * attribute a zoom does, and the browser re-rasterizes every path underneath
   * it — a quarter of a million vertices at country detail, three quarters of a
   * million at subdivision detail — for what is geometrically a slide. Zoomed
   * in, where the paths are largest, that is the difference between a smooth
   * drag and a stuttering one.
   *
   * So the scale stays an SVG attribute on the inner group, which only changes
   * when the user actually zooms, and the translation becomes a CSS transform
   * on an outer group that is `will-change: transform`. A pan then moves an
   * already-rasterized layer instead of rebuilding it.
   *
   * Both are inline on the elements, so `rasterizeSVG` still serializes an
   * accurate picture for PNG export.
   */
  const applyPan = useCallback((t) => {
    if (panRef.current) panRef.current.style.transform = `translate(${t.x}px, ${t.y}px)`;
    if (gRef.current) gRef.current.setAttribute('transform', `scale(${t.k})`);
  }, []);

  useEffect(() => {
    const svg = select(svgRef.current);
    let lastScale = transformRef.current.k;
    const z = zoom()
      .scaleExtent([0.8, 160])
      .filter((event) => event.type !== 'wheel' && !event.ctrlKey && !event.button) // onWheelZoom has the wheel
      .on('zoom', (e) => {
        if (e.sourceEvent) { cancelAnimationFrame(flightRef.current); flightTargetRef.current = null; }
        transformRef.current = e.transform;
        if (panRef.current) panRef.current.style.transform = `translate(${e.transform.x}px, ${e.transform.y}px)`;
        if (e.transform.k !== lastScale) {
          lastScale = e.transform.k;
          gRef.current?.setAttribute('transform', `scale(${e.transform.k})`);
          applyStrokeScale(e.transform.k);
        }
        watchersRef.current.forEach((fn) => fn());
      });
    svg.call(z).on('dblclick.zoom', null);
    zoomRef.current = z;
    applyPan(transformRef.current);
    const offWheel = onWheelZoom(wrapRef.current, (factor, clientX, clientY) => {
      cancelAnimationFrame(flightRef.current);
      flightTargetRef.current = null;
      const rect = svgRef.current.getBoundingClientRect();
      svg.call(z.scaleBy, factor, [clientX - rect.left, clientY - rect.top]);
    });
    return () => { offWheel(); svg.on('.zoom', null); };
  }, [applyStrokeScale, applyPan]);

  // Newly rendered geography — a different projection, detail level, or layer —
  // arrives at its declared width and has to be brought to the current scale.
  useEffect(() => {
    applyStrokeScale(transformRef.current.k);
  }, [applyStrokeScale, regionPaths, spherePath, graticulePath, riversPath, lakePaths, shoresPath, focusOutline, selectionPath, landPath, changedPaths]);


  // --- flying between framings -----------------------------------------------
  // A running flight outlives any number of re-renders — the API object below is
  // rebuilt on most of them — so the animation lives here, keyed off refs, and
  // is only cancelled when it is superseded or the view goes away. Tying it to
  // the API effect's cleanup instead would abort every flight the moment
  // anything else in the store changed, leaving the map stopped part-way.
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const flightRef = useRef(0);
  const flightTargetRef = useRef(null);

  // Opening or closing a panel resizes the stage, which refits the projection
  // but leaves the pan in the old size's pixels. Carry the centre across, so
  // the map stays on whatever it was showing (or was flying to). A refit only
  // scales and shifts the projected plane, so the point converts directly.
  const fittedRef = useRef(null);
  useLayoutEffect(() => {
    const previous = fittedRef.current;
    const [tx, ty] = proj.translate();
    const next = { projection, w: size.w, h: size.h, scale: proj.scale(), tx, ty };
    fittedRef.current = next;
    if (!previous || previous.projection !== projection || !zoomRef.current) return;
    const t = flightTargetRef.current || transformRef.current;
    if (t.k === 1 && t.x === 0 && t.y === 0) return; // the whole map, already centred by the fit
    cancelAnimationFrame(flightRef.current);
    flightTargetRef.current = null;
    const ratio = next.scale / previous.scale;
    const x = tx + ((previous.w / 2 - t.x) / t.k - previous.tx) * ratio;
    const y = ty + ((previous.h / 2 - t.y) / t.k - previous.ty) * ratio;
    select(svgRef.current).call(zoomRef.current.transform,
      zoomIdentity.translate(size.w / 2 - x * t.k, size.h / 2 - y * t.k).scale(t.k));
  }, [proj, projection, size.w, size.h]);

  useEffect(() => {
    // A backgrounded tab paints no frames, so a flight in progress when the
    // user switches away would still be half-finished when they come back.
    // Land it now instead: the destination is the part that matters.
    const land = () => {
      if (!document.hidden || !flightTargetRef.current) return;
      cancelAnimationFrame(flightRef.current);
      select(svgRef.current).call(zoomRef.current.transform, flightTargetRef.current);
      flightTargetRef.current = null;
    };
    document.addEventListener('visibilitychange', land);
    return () => {
      document.removeEventListener('visibilitychange', land);
      cancelAnimationFrame(flightRef.current);
    };
  }, []);

  // A d3-zoom transform expressed as interpolateZoom's [cx, cy, width] view of
  // the unzoomed projection, so a flight follows the constant-perceived-velocity
  // path rather than a linear scale ramp.
  const asView = useCallback((t) => {
    const { w, h } = sizeRef.current;
    return [(w / 2 - t.x) / t.k, (h / 2 - t.y) / t.k, h / t.k];
  }, []);
  const asTransform = useCallback(([x, y, width]) => {
    const { w, h } = sizeRef.current;
    const k = h / width;
    return zoomIdentity.translate(w / 2 - x * k, h / 2 - y * k).scale(k);
  }, []);

  const applyTransform = useCallback((target, animate) => {
    const svg = select(svgRef.current);
    cancelAnimationFrame(flightRef.current);
    if (!animate || !shouldAnimate()) {
      flightTargetRef.current = null;
      svg.call(zoomRef.current.transform, target);
      return;
    }
    flightTargetRef.current = target;
    const flight = interpolateZoom(asView(transformRef.current), asView(target));
    const duration = Math.min(1200, Math.max(220, flight.duration));
    const started = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - started) / duration);
      svg.call(zoomRef.current.transform, t < 1 ? asTransform(flight(t)) : target);
      if (t < 1) flightRef.current = requestAnimationFrame(step);
      else flightTargetRef.current = null;
    };
    flightRef.current = requestAnimationFrame(step);
  }, [asView, asTransform]);

  useEffect(() => {
    if (!apiRef) return;
    const projectionCache = new Map();
    apiRef.current = {
      getCamera() {
        const { w, h } = sizeRef.current, t = transformRef.current;
        return { k: t.k, x: t.x / w, y: t.y / h };
      },
      /**
       * Where the map is pointed, in the projection's own units rather than
       * pixels, so it can be restored in a window of any size. Null for the
       * whole-world view, which every window should fit for itself.
       */
      getView() {
        const { w, h } = sizeRef.current, t = flightTargetRef.current || transformRef.current;
        if (t.k === 1 && t.x === 0 && t.y === 0) return null;
        const [tx, ty] = proj.translate(), scale = proj.scale();
        return { k: t.k, x: ((w / 2 - t.x) / t.k - tx) / scale, y: ((h / 2 - t.y) / t.k - ty) / scale };
      },
      setView(view) {
        if (!view || ![view.k, view.x, view.y].every(Number.isFinite)) return;
        const { w, h } = sizeRef.current, [tx, ty] = proj.translate(), scale = proj.scale();
        applyTransform(zoomIdentity
          .translate(w / 2 - (view.x * scale + tx) * view.k, h / 2 - (view.y * scale + ty) * view.k).scale(view.k), false);
      },
      setCamera(camera) {
        if (!camera || ![camera.k, camera.x, camera.y].every(Number.isFinite)) return;
        cancelAnimationFrame(flightRef.current);
        flightTargetRef.current = null;
        const { w, h } = sizeRef.current;
        const t = transformRef.current;
        if (Math.abs(t.k - camera.k) < 1e-8 && Math.abs(t.x - camera.x * w) < 1e-5 && Math.abs(t.y - camera.y * h) < 1e-5) return;
        select(svgRef.current).call(zoomRef.current.transform, zoomIdentity.translate(camera.x * w, camera.y * h).scale(camera.k));
      },
      pixelMapScene(options, hydro) {
        const output = exportProjection(projection, options.km2PerPixel, options.centralMeridian);
        const exportPath = geoPath(output.projection);
        const landPaths = frame && land ? [exportPath(land) || ''] : regions.map(r => exportPath(r.feature) || '');
        const borders = frame ? regions.map(r => exportPath(r.atlas.border) || '').join('') : exportPath(geographicBorders(regions.map(r => r.feature)));
        return preparePixelScene({
          size: { w: output.width, h: output.height }, transform: { k: 1, x: 0, y: 0 },
          spherePath: exportPath(SPHERE), landPaths, bordersPath: borders,
          riversPath: hydro.rivers ? exportPath(hydro.rivers) : '',
          lakePaths: hydro.lakes ? hydro.lakes.features.map(f => exportPath(f)) : []
        });
      },
      /** A function from a point of the view, as it is now, to `[lng, lat]`. It keeps its answer when the view moves. */
      unprojector() {
        const t = transformRef.current;
        return (x, y) => proj.invert?.(t.invert([x, y])) || null;
      },
      zoomBy(f) {
        if (!(f > 0) || !Number.isFinite(f)) return;
        const t = flightTargetRef.current || transformRef.current;
        const k = Math.max(0.8, Math.min(160, t.k * f));
        const ratio = k / t.k, { w, h } = sizeRef.current;
        applyTransform(zoomIdentity.translate(w / 2 - (w / 2 - t.x) * ratio, h / 2 - (h / 2 - t.y) * ratio).scale(k), true);
      },
      resetView() {
        applyTransform(zoomIdentity, false);
      },

      /**
       * Frame one feature. Half of the shared focus contract — `GlobeView`
       * implements the same call by flying the camera — so App never has to
       * know which view is showing.
       */
      fitFeature(feature, { animate = true } = {}) {
        if (!feature || !zoomRef.current) return false;
        if (feature.kind === 'box') {
          const fitted = fitTransform(projectedBounds(boxBounds(feature), proj), size.w, size.h);
          if (!fitted) return false;
          applyTransform(zoomIdentity.translate(fitted.x, fitted.y).scale(fitted.k), animate);
          return true;
        }
        // Not `path.bounds(feature)`: that box is the whole feature including
        // every distant island and overseas department, which for France is most
        // of the Atlantic. `focusBounds` picks the part worth framing, and its
        // perimeter is projected point by point so the fit stays honest under
        // projections that curve meridians. Falling back to the feature's own
        // bounds is still better than not moving at all.
        const frame = projectedBounds(focusBounds(feature), proj);
        const fit = fitTransform(frame || path.bounds(feature), size.w, size.h);
        if (!fit) return false;
        applyTransform(zoomIdentity.translate(fit.x, fit.y).scale(fit.k), animate);
        return true;
      },
      captureCanvas(pixelRatio = 1) {
        return rasterizeSVG(svgRef.current, size, pal, pixelRatio * (window.devicePixelRatio || 1));
      },

      /**
       * A replay renderer for timeline exports.
       *
       * `captureCanvas` serializes the whole SVG, hands it to the browser as a
       * blob URL, and waits for an Image decode. That is fine once; doing it
       * per frame means re-parsing hundreds of thousands of path vertices for
       * every year of the animation, and it dominated GIF export time.
       *
       * Here the geography is rasterized once into two cached layers — water
       * below, lakes/rivers/graticule/borders above — and the region outlines
       * are compiled once into Path2D objects. A frame is then only: blit the
       * base, fill N cached paths with this year's colours, blit the overlay.
       * Region paths never change during a timeline.
       */
      frameRenderer({ maxWidth, focus = true } = {}) {
        const scale = Math.max(0.5, Math.min(2, maxWidth ? maxWidth / size.w : 2));
        const width = Math.round(size.w * scale);
        const height = Math.round(size.h * scale);
        const t = transformRef.current;
        const surface = () => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          return canvas;
        };
        // The live <g> carries the pan/zoom transform; the canvas has to apply
        // the same one, and non-scaling strokes divide back out of it.
        const place = (ctx) => {
          ctx.setTransform(scale, 0, 0, scale, 0, 0);
          ctx.translate(t.x, t.y);
          ctx.scale(t.k, t.k);
        };
        const hairline = (px) => px / t.k;

        const base = surface();
        const baseCtx = base.getContext('2d');
        place(baseCtx);
        baseCtx.fillStyle = pal.water;
        baseCtx.fill(new Path2D(spherePath));
        if (landPath) { baseCtx.fillStyle = pal.land; baseCtx.fill(new Path2D(landPath)); }

        // The sea, lakes and rivers go over the year's territories. Few years
        // change them, so the last layer drawn is usually the one wanted.
        const wet = surface();
        const wetCtx = wet.getContext('2d');
        let drawn = null;
        const drawWater = (inYear) => {
          if (drawn && drawn.lakes === inYear.lakes && drawn.rivers === inYear.rivers) return;
          drawn = inYear;
          wetCtx.setTransform(1, 0, 0, 1, 0, 0);
          wetCtx.clearRect(0, 0, width, height);
          place(wetCtx);
          if (landPath) {
            wetCtx.fillStyle = pal.water;
            wetCtx.fill(new Path2D(spherePath + landPath), 'evenodd');
            wetCtx.strokeStyle = borderColor;
            wetCtx.lineWidth = hairline(0.5);
            wetCtx.stroke(new Path2D(landPath));
          }
          if (layers.lakes && inYear.lakes) {
            wetCtx.fillStyle = pal.water;
            wetCtx.lineWidth = hairline(0.5);
            const list = waterPaths(inYear.lakes);
            wetCtx.strokeStyle = pal.water;
            for (const lake of list) {
              const outline = new Path2D(lake.d);
              wetCtx.fill(outline);
              wetCtx.stroke(outline);
            }
            wetCtx.strokeStyle = borderColor;
            wetCtx.stroke(new Path2D(list.map(({ shore }) => shore).join('')));
          }
          if (layers.rivers && inYear.rivers) {
            wetCtx.strokeStyle = pal.water;
            wetCtx.lineWidth = hairline(0.8);
            wetCtx.stroke(new Path2D(waterPaths(inYear.rivers).map(({ d }) => d).join('')));
          }
        };

        const over = surface();
        const overCtx = over.getContext('2d');
        place(overCtx);
        if (graticulePath) {
          overCtx.strokeStyle = pal.graticule;
          overCtx.lineWidth = hairline(0.7);
          overCtx.stroke(new Path2D(graticulePath));
        }
        overCtx.strokeStyle = pal.border;
        overCtx.lineWidth = hairline(1.5);
        overCtx.stroke(new Path2D(spherePath));
        overCtx.strokeStyle = borderColor;
        overCtx.lineWidth = hairline(0.7);
        // Historical borders change with the frame, so `draw` strokes them.
        if (!frame) overCtx.stroke(new Path2D(bordersPath));
        // Same two passes as the live overlay: a casing wide enough to separate
        // the boundary from whatever is under it, then the accent on top.
        // Baked into the cached overlay, so an export that asked for no
        // highlight has to be told before the layer is built, not after.
        const highlight = (target, focused, selected) => {
          if (focus && focused) {
            const outline = new Path2D(focused);
            target.lineJoin = 'round';
            target.strokeStyle = pal.focusHalo;
            target.lineWidth = hairline(5);
            target.stroke(outline);
            target.strokeStyle = pal.focusStroke;
            target.lineWidth = hairline(2.25);
            target.stroke(outline);
          }
          if (selected) {
            target.strokeStyle = pal.selectedStroke;
            target.lineWidth = hairline(2);
            target.stroke(new Path2D(selected));
          }
        };
        // A state's outline changes from year to year, so `draw` adds it.
        if (frame) highlight(overCtx, focusBoxPath, '');
        else highlight(overCtx, focusOutline, selectionPath);
        const outlineIn = (year, key) => {
          const region = key && year.regions.find((r) => r.key === key);
          return region ? path(atlasOutline(region, land)) || '' : '';
        };

        const compiled = regionPaths.map(({ r, d }) => ({ key: r.key, path: new Path2D(d) }));
        const canvas = surface();
        const ctx = canvas.getContext('2d');

        return {
          width,
          height,
          /** `year` is an atlas frame when borders are what is being replayed. */
          draw(colorForKey, year = frame) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, width, height);
            ctx.drawImage(base, 0, 0);
            place(ctx);
            const shapes = year ? pathsFor(year.regions) : null;
            if (shapes) for (const { r, d } of shapes) {
              ctx.fillStyle = colorForKey(r.key);
              ctx.fill(new Path2D(d));
            }
            else for (const region of compiled) {
              ctx.fillStyle = colorForKey(region.key);
              ctx.fill(region.path);
            }
            drawWater(waterIn && year ? waterIn(year.year) : { lakes, rivers });
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.drawImage(wet, 0, 0);
            ctx.drawImage(over, 0, 0);
            place(ctx);
            if (shapes) {
              ctx.strokeStyle = borderColor;
              ctx.lineWidth = hairline(0.7);
              ctx.stroke(new Path2D(shapes.map(({ border }) => border).join('')));
              highlight(ctx, outlineIn(year, focusKey), outlineIn(year, selection));
            }
            for (const point of points) {
              const p = proj([point.lng, point.lat]);
              if (!p?.every(Number.isFinite)) continue;
              ctx.beginPath(); ctx.arc(p[0], p[1], point.size, 0, Math.PI * 2);
              ctx.fillStyle = point.color; ctx.fill();
            }
            return canvas;
          },
          dispose() {
            base.width = base.height = 0;
            over.width = over.height = 0;
            wet.width = wet.height = 0;
          }
        };
      },
      /**
       * Screen position of a coordinate under the live pan/zoom transform.
       *
       * The projection step is memoized because it does not depend on the
       * transform: panning and zooming move points that `proj` already placed.
       * Labels are re-placed synchronously on every pointer event now (see
       * `ValueLabels`), and at the 400-label cap that is 400 projection
       * evaluations per event — this turns all but the first into two
       * multiply-adds. The cache lives on this API object, which is rebuilt
       * whenever `proj` or the viewport changes, so it cannot go stale.
       */
      project(lng, lat) {
        const key = `${lng},${lat}`;
        let point = projectionCache.get(key);
        if (point === undefined) {
          point = proj([lng, lat]);
          if (!point || !Number.isFinite(point[0])) point = null;
          projectionCache.set(key, point);
        }
        if (!point) return null;
        const t = transformRef.current;
        return [t.applyX(point[0]), t.applyY(point[1])];
      },
      size() {
        return { width: size.w, height: size.h };
      },
      onViewChange(callback) {
        watchersRef.current.add(callback);
        return () => watchersRef.current.delete(callback);
      }
    };
  }, [apiRef, size, pal, proj, projection, regions, path, borderColor, focusOutline, selectionPath, spherePath, bordersPath, graticulePath, layers.rivers, rivers, lakes, waterPaths, waterIn, regionPaths, layers.lakes, points, applyTransform, frame, land, landPath, pathsFor, focusBoxPath, focusKey, selection]);

  /**
   * Anything drawn over the map in HTML is positioned through the projection,
   * so it has to be told when the projection itself changes. Without this the
   * value labels stayed exactly where the previous projection had put them: the
   * map moved out from under the numbers and they only caught up on the next
   * pan.
   *
   * Declared after the effect above on purpose. Watchers project through
   * `apiRef.current`, React runs effects in declaration order, and notifying
   * first would re-place every label through the projection that is on its way
   * out — which looks exactly like the bug it is meant to fix.
   */
  useEffect(() => {
    watchersRef.current.forEach((fn) => fn());
  }, [proj, size.w, size.h]);

  return (
    <div className={`view-canvas map-wrap ${drawing ? 'drawing' : ''}`} ref={wrapRef} tabIndex={active ? 0 : -1} role="application" aria-label="Map. Use left and right arrows or a letter to browse regions, Enter to select." onKeyDown={onRegionKey} onPointerDownCapture={() => { drewRef.current = false; }} onClick={handleClick} style={{ background: pal.spaceBg }}>
      <svg
        ref={svgRef}
        width={size.w}
        height={size.h}
        style={{ display: 'block', cursor: drawing ? 'crosshair' : 'grab' }}
        onPointerLeave={(e) => { if (e.pointerType !== 'touch') onHover(null); }}
      >
        <g ref={panRef} className="pan-layer">
        <g ref={gRef} onPointerMove={handleMove} onPointerDown={handleMove}>
          <path d={spherePath} fill={pal.water} stroke="none" />
          {landPath && <path d={landPath} fill={pal.land} stroke="none" />}
          <RegionFills regionPaths={active ? regionPaths : []} colorForRegion={colorForRegion} />
          {landPath && active && <>
            {hatchPath && <>
              <defs><pattern id="colony-hatch" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 6L6 0" stroke={pal.hatch} strokeWidth="0.8" /></pattern></defs>
              <path d={hatchPath} fill="url(#colony-hatch)" pointerEvents="none" />
            </>}
            {changedPaths.length > 0 && <>
              <path d={changedPaths.map(({ d }) => d).join('')} fill={pal.hover} fillOpacity="0.3" pointerEvents="none" />
              <path d={changedPaths.map(({ border }) => border).join('')} fill="none" stroke={pal.hover} data-hairline="2" strokeWidth="2" pointerEvents="none" />
            </>}
            <path d={spherePath + landPath} fillRule="evenodd" fill={pal.water} />
            <path d={landPath} fill="none" stroke={borderColor} data-hairline="0.5" strokeWidth="0.5" pointerEvents="none" />
          </>}
          {layers.lakes && <LakeFills lakePaths={active ? lakePaths : []} water={pal.water} />}
          {active && shoresPath && <path d={shoresPath} fill="none" stroke={borderColor} data-hairline="0.5" strokeWidth="0.5" pointerEvents="none" />}
          <RiverLines d={riversPath} water={pal.water} />
          {graticulePath && (
            <path d={graticulePath} fill="none" stroke={pal.graticule} data-hairline="0.7" strokeWidth="0.7"
              pointerEvents="none" />
          )}
          {active && <g className="point-layer">{points.map((point) => {
            const p = proj([point.lng, point.lat]);
            return p?.every(Number.isFinite) ? <circle key={point.id} cx={p[0]} cy={p[1]} r={point.size} fill={point.color}><title>{point.name}</title></circle> : null;
          })}</g>}
          {/* borders overlay — always the topmost geography */}
          <g className="borders-overlay" pointerEvents="none">
            <path d={spherePath} fill="none" stroke={pal.border} data-hairline="1.5" strokeWidth="1.5" />
            <path d={bordersPath} fill="none" stroke={borderColor} data-hairline="0.7" strokeWidth="0.7" />
            {focusOutline && (
              <>
                <path d={focusOutline} fill="none" stroke={pal.focusHalo} data-hairline="5" strokeWidth="5"
                  strokeLinejoin="round" />
                <path d={focusOutline} fill="none" stroke={pal.focusStroke} data-hairline="2.25" strokeWidth="2.25"
                  strokeLinejoin="round" />
              </>
            )}
            {selectionPath && (
              <path d={selectionPath} fill="none" stroke={pal.selectedStroke} data-hairline="2" strokeWidth="2" />
            )}
          </g>
        </g>
        </g>
        {drag && (
          <rect
            className="draw-rect"
            x={Math.min(drag.x0, drag.x1)}
            y={Math.min(drag.y0, drag.y1)}
            width={Math.abs(drag.x1 - drag.x0)}
            height={Math.abs(drag.y1 - drag.y0)}
            fill={pal.focusStroke}
            fillOpacity="0.12"
            stroke={pal.focusStroke}
            strokeWidth="1.5"
            strokeDasharray="5 4"
            pointerEvents="none"
          />
        )}
      </svg>
    </div>
  );
}

export default memo(MapView);

// Serialize the live SVG (colors are literal attributes, so it round-trips) and
// rasterize onto a canvas the exporter can compose on top of.
function rasterizeSVG(svgEl, size, pal, scale = 2) {
  return new Promise((resolve, reject) => {
    const clone = svgEl.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', pal.spaceBg);
    clone.insertBefore(bg, clone.firstChild);
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = size.w * scale;
      canvas.height = size.h * scale;
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, size.w, size.h);
      URL.revokeObjectURL(url);
      resolve(canvas);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('SVG rasterization failed')); };
    img.src = url;
  });
}
