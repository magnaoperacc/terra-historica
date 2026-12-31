import { useRegionKeyboard } from './useRegionKeyboard.js';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Globe from 'globe.gl';
import {
  BufferAttribute, Color, Group, LessEqualDepth, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshPhongMaterial,
  Raycaster, Sphere, Vector2, Vector3
} from 'three';
import { getMapPalette } from './palette.js';
import { getState, useStore, set } from './store.js';
import { DEFAULT_ATLAS_VIEW } from './atlas/model.js';
import { ALT, DETAIL, RENDER_ORDER, buildLines, buildPoints, buildSurface, graticuleGeometries, paintRange, showFeatures } from './globeLayers.js';
import { buildRegionIndex } from './pick.js';
import { outlineGeometry } from './mapProjections.js';
import { atlasOutline } from './atlas/coast.js';
import { MARKS_LAND, createFills, frameBorders } from './atlas/globe.js';
import { onWheelZoom } from './wheelZoom.js';
import { boxBounds, boxOutline, dimBorderColor, focusCamera, globeBox, shouldAnimate } from './focus.js';

// Layers are ordered by ALT, one 10 m rung apart, which is small enough that a
// border stays on its coast and large enough that no layer's *geometric* sag
// lets the one beneath show through.
//
// The depth buffer cannot see that ladder. globe.gl runs a 0.05 near plane
// against a 125,000 far plane, so at the default view one 24-bit depth quantum
// spans about 3.7 km of world space — 368 rungs — and even zoomed hard in it is
// still ~120 m. Every surface layer therefore lands on an identical quantized
// depth, and the default LESS test rejects whichever one is drawn second. Which
// fragments happen to straddle a quantum boundary changes as the camera moves,
// which is precisely why lakes used to flicker, tear, and show land through
// while the globe was rotating or being dragged.
//
// So ordering above the land is decided by renderOrder alone: everything on top
// of the land compares LEQUAL (equal quantized depth passes) and writes no
// depth. It is still a real depth test, so the far hemisphere — thousands of
// quanta further away — stays hidden.
const OVERLAY_DEPTH = { depthTest: true, depthWrite: false, depthFunc: LessEqualDepth };

function lineObject(geometry, color, renderOrder) {
  const object = new LineSegments(geometry, new LineBasicMaterial({ color: new Color(color), ...OVERLAY_DEPTH }));
  object.renderOrder = renderOrder;
  object.raycast = () => {}; // picking is analytic; keep this out of any raycaster
  return object;
}

function surfaceObject(geometry, material, renderOrder) {
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = renderOrder;
  mesh.raycast = () => {};
  return mesh;
}

function disposeObject(object) {
  if (!object) return;
  object.parent?.remove(object);
  object.geometry?.dispose();
  object.material?.dispose();
}

const MIN_ALTITUDE = 0.00404, MAX_ALTITUDE = 20;

function lazy(build) {
  let fn = null;
  return (...args) => (fn ||= build())(...args);
}

// What a globe outside the workspace shows in place of the visitor's own setup.
const STANDALONE = {
  layers: { rivers: false, lakes: false, graticule: false },
  points: [], selection: null, rotationsPerMinute: 0, atlasView: DEFAULT_ATLAS_VIEW
};

/**
 * `standalone` puts the globe on a page that is not the workspace: it neither
 * reads the visitor's saved view nor writes to it, and leaves scrolling to the
 * page. It is { active, playing, at, onReady, onFail }, where `at` gives the
 * first camera position for the element it fills. Only `active` and `playing` may change.
 */
function GlobeView({ regions, frame = null, land = null, landRegions = regions, rivers, lakes, onSelect, onHover, colorForRegion, focusKey, focusBox, drawing, onDrawn, apiRef, standalone = null }) {
  const onRegionKey = useRegionKeyboard(regions, onHover, onSelect);
  const elRef = useRef(null);
  const globeRef = useRef(null);
  const groupRef = useRef(null);     // container holding every layer we own
  const objectsRef = useRef({});     // live Object3Ds, keyed by layer
  const rangesRef = useRef(null);    // region index -> vertex range in the land mesh
  const stateRef = useRef({});
  const watchersRef = useRef(new Set()); // notified whenever the camera moves
  const lastSize = useRef({ width: 0, height: 0 });
  const draggingRef = useRef(false);
  const wantRotateRef = useRef(false);
  const locateRef = useRef(null);         // client x, y -> [lng, lat], or null off the globe
  const flightTargetRef = useRef(null);   // camera a focus flight is heading for

  const store = useStore((s) => s);
  const { theme, mapColors } = store;
  const { layers, selection, rotationsPerMinute, points, atlasView } = standalone ? STANDALONE : store;
  const view = standalone ? (standalone.active ? 'globe' : 'map') : store.view;
  const playing = standalone ? standalone.playing : store.playing;
  const standaloneRef = useRef(standalone);
  const pal = getMapPalette(theme, mapColors);
  // Same treatment as the 2D map: borders across the dimmed area recede with it.
  const borderColor = dimBorderColor(pal, !!focusKey || !!focusBox);
  // Geometry effects read the latest colors without rebuilding meshes when
  // only the palette changes; the material effect handles those repaints.
  const colorsRef = useRef(null);
  colorsRef.current = { ...pal, borderColor };

  // Historical territories are laid over present-day land: that mesh stays the
  // same in every year, and only the territories and their borders change.
  const surfaceRegions = frame ? landRegions : regions;
  const fillsRef = useRef(null);
  // Built on the first look, because playback replaces it several times a second.
  const lookupRegion = useMemo(() => lazy(() => buildRegionIndex(regions)), [regions]);
  const lookupLand = useMemo(() => (frame ? lazy(() => buildRegionIndex(landRegions)) : null), [!frame, landRegions]); // eslint-disable-line react-hooks/exhaustive-deps
  const lookupLake = useMemo(
    () => (lakes ? lazy(() => buildRegionIndex(lakes.features.map((feature) => ({ feature })))) : null),
    [lakes]
  );
  stateRef.current = { regions, lakes, lookupRegion, lookupLand, lookupLake, showLakes: layers.lakes, onSelect, onHover };

  // globe.gl attaches its ThreeGlobe object to the scene through a deferred
  // Kapsule update, so it can still be missing when the first dataset resolves.
  // Everything we own therefore lives in one container that is (re)parented to
  // the ThreeGlobe as soon as it appears — one move fixes every layer at once.
  const attachGroup = useCallback(() => {
    const group = groupRef.current;
    const scene = globeRef.current.scene();
    const target = scene.children.find((c) => typeof c.getGlobeRadius === 'function') || scene;
    if (group.parent !== target) target.add(group);
    return group;
  }, []);

  /** Swap one named layer, disposing whatever occupied it before. */
  const setLayer = useCallback((name, object) => {
    disposeObject(objectsRef.current[name]);
    objectsRef.current[name] = object || null;
    if (object) attachGroup().add(object);
  }, [attachGroup]);

  // --- create globe once -----------------------------------------------------
  useEffect(() => {
    const el = elRef.current;
    let globe;
    try {
      globe = Globe({ rendererConfig: { preserveDrawingBuffer: true, antialias: true, stencil: true } })(el);
    } catch (e) {
      console.error('WebGL init failed', e);
      if (standaloneRef.current) { standaloneRef.current.onFail(); return; }
      set({ webglOk: false, view: 'map' });
      return;
    }
    globeRef.current = globe;
    groupRef.current = new Group();
    globe.showAtmosphere(true).atmosphereAltitude(0.18);
    // Regions live in one merged mesh, so globe.gl's per-object hover
    // raycasting has nothing useful to find and only costs frame time.
    globe.enablePointerInteraction(false);
    globe.controls().minDistance = globe.getGlobeRadius() * 1.00404;

    // Size is driven from three sources, not one. ResizeObserver callbacks are
    // delivered as part of the rendering steps, so a tab that is not painting —
    // backgrounded, hidden, or mid-orientation-change on a phone — can go a long
    // time without one, and the canvas keeps the size it had before the device
    // was turned. resize/orientationchange still fire in those cases, and
    // visibilitychange catches whatever happened while the tab was away.
    const measure = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (!width || !height) return;
      if (width === lastSize.current.width && height === lastSize.current.height) return;
      lastSize.current = { width, height };
      globe.width(width).height(height);
      watchersRef.current.forEach((fn) => fn());
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // An orientation change reports the new viewport a beat before layout
    // settles, so measure again on the next frame as well as immediately.
    const remeasure = () => { measure(); requestAnimationFrame(measure); setTimeout(measure, 250); };
    window.addEventListener('resize', remeasure);
    window.addEventListener('orientationchange', remeasure);
    document.addEventListener('visibilitychange', remeasure);
    globe.width(el.clientWidth).height(el.clientHeight);
    // Keep a precise ordinary frustum; adapt its near plane during close inspection.
    globe.camera().near = 1;
    globe.camera().far = 10000;
    globe.camera().updateProjectionMatrix();
    // History opens on the old world, where most of its early borders are.
    globe.pointOfView(getState().destination === 'history' ? { lat: 30, lng: 45, altitude: 2.2 } : { lat: 25, lng: -20, altitude: 2.2 }, 0);

    if (standaloneRef.current) {
      globe.pointOfView(standaloneRef.current.at(el), 0);
      // The wheel and a vertical swipe belong to the page around the globe.
      globe.controls().enableZoom = false;
      globe.controls().enablePan = false;
      globe.renderer().domElement.style.touchAction = 'pan-y';
      standaloneRef.current.onReady();
    }

    // --- analytic picking ----------------------------------------------------
    // Intersect the pointer ray with the land sphere and resolve the resulting
    // lng/lat through the region index — constant cost regardless of detail.
    const raycaster = new Raycaster();
    const pointer = new Vector2();
    const hit = new Vector3();
    const sphere = new Sphere(new Vector3(), globe.getGlobeRadius() * (1 + ALT.land));

    const locate = (clientX, clientY) => {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, globe.camera());
      const group = attachGroup();
      group.getWorldPosition(sphere.center);
      if (!raycaster.ray.intersectSphere(sphere, hit)) return null;
      group.worldToLocal(hit);
      const { lat, lng } = globe.toGeoCoords(hit);
      return [lng, lat];
    };
    locateRef.current = locate;

    const featureAt = (event) => {
      const at = locate(event.clientX, event.clientY);
      if (!at) return null;
      const [lng, lat] = at;
      const S = stateRef.current;
      if (S.showLakes && S.lookupLake) {
        const lakeIndex = S.lookupLake(lng, lat);
        if (lakeIndex >= 0) return { lake: S.lakes.features[lakeIndex].properties || {} };
      }
      if (S.lookupLand && S.lookupLand(lng, lat) < 0) return null;
      const index = S.lookupRegion(lng, lat);
      return index < 0 ? null : S.regions[index];
    };

    let lastHover;
    const onPointerMove = (event) => {
      const found = featureAt(event);
      const value = found ? (found.lake ? found : found.key) : null;
      const token = found ? (found.lake ? `lake:${found.lake.name}` : found.key) : null;
      if (token === lastHover) return;
      lastHover = token;
      el.style.cursor = found && !found.lake ? 'pointer' : 'grab';
      stateRef.current.onHover(value);
    };
    const onPointerLeave = () => { lastHover = null; stateRef.current.onHover(null); };

    // The controls' own wheel step shrinks with the size of each event, so the
    // many small ones a trackpad sends barely moved the globe. This one scales
    // the height above the ground, as the 2D map scales, and keeps the place
    // under the pointer where it is.
    const offWheel = standaloneRef.current ? null : onWheelZoom(el, (factor, clientX, clientY) => {
      const { lat, lng, altitude } = globe.pointOfView();
      const next = Math.max(MIN_ALTITUDE, Math.min(MAX_ALTITUDE, altitude / factor));
      if (next === altitude) return;
      flightTargetRef.current = null;
      const from = locate(clientX, clientY);
      globe.pointOfView({ lat, lng, altitude: next }, 0);
      globe.camera().updateMatrixWorld();
      const to = from && locate(clientX, clientY);
      if (to) globe.pointOfView({ lat: Math.max(-89, Math.min(89, lat + from[1] - to[1])), lng: lng + ((from[0] - to[0] + 540) % 360) - 180, altitude: next }, 0);
    });

    // Separate a click from the end of an orbit drag.
    let pressed = null;
    const onPointerDown = (event) => {
      pressed = { x: event.clientX, y: event.clientY };
      // Auto-rotate fights a drag; pausing here and clearing the pause on
      // release resumes from the new orientation without a jump.
      draggingRef.current = true;
      globe.controls().autoRotate = false;
    };
    const onPointerUp = (event) => {
      draggingRef.current = false;
      globe.controls().autoRotate = wantRotateRef.current;
      if (!pressed) return;
      const moved = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y);
      pressed = null;
      if (moved > 4) return;
      const found = featureAt(event);
      stateRef.current.onSelect(found && !found.lake ? found.key : null);
    };

    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerleave', onPointerLeave);
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    // globe.gl adds its ThreeGlobe object to the scene through a deferred
    // Kapsule update, so keep re-checking until our container can sit inside it.
    const settle = setInterval(() => {
      if (attachGroup().parent !== globe.scene()) clearInterval(settle);
    }, 100);
    setTimeout(() => clearInterval(settle), 15000);

    const fly = (e) => globe.pointOfView({ lat: e.detail.lat, lng: e.detail.lng, altitude: 1.4 }, 1000);
    window.addEventListener('terra-fly', fly);

    const landFlight = () => {
      if (!document.hidden || !flightTargetRef.current) return;
      globe.pointOfView(flightTargetRef.current, 0);
      flightTargetRef.current = null;
    };
    document.addEventListener('visibilitychange', landFlight);

    // Anything drawn over the globe in HTML has to follow the camera.
    const notify = () => {
      const camera = globe.camera();
      const clearance = camera.position.length() - globe.getGlobeRadius() * (1 + ALT.selection);
      const near = Math.max(0.0001, Math.min(1, clearance * 0.2));
      if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
      watchersRef.current.forEach((fn) => fn());
    };
    globe.controls().addEventListener('change', notify);

    if (apiRef) {
      apiRef.current = {
        /**
         * Frame one feature — the globe half of the shared focus contract that
         * `MapView.fitFeature` implements with a zoom transform. `focusCamera`
         * turns the feature's angular size into the altitude globe.gl wants, so
         * both views agree on how much of the frame the area should fill.
         */
        fitFeature(feature, { animate = true } = {}) {
          if (!feature) return false;
          // A drawn area arrives as a lng/lat box; `focusCamera` takes either.
          const { lat, lng, altitude } = focusCamera(feature.kind === 'box' ? boxBounds(feature) : feature);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
          const flying = animate && shouldAnimate();
          // globe.gl tweens the camera from its own render loop, which a
          // backgrounded tab stops; `landFlight` below finishes the move on the
          // way out so the user does not return to a half-completed one.
          flightTargetRef.current = flying ? { lat, lng, altitude } : null;
          globe.pointOfView({ lat, lng, altitude }, flying ? 900 : 0);
          return true;
        },

        /** The camera's current lat/lng/altitude, for an export to restore. */
        zoomBy(factor) {
          if (!(factor > 0) || !Number.isFinite(factor)) return;
          const pov = globe.pointOfView();
          globe.pointOfView({ ...pov, altitude: Math.max(MIN_ALTITUDE, Math.min(MAX_ALTITUDE, pov.altitude / factor)) }, shouldAnimate() ? 240 : 0);
        },
        pointOfView() {
          return globe.pointOfView();
        },

        /** Move the camera directly. `ms` of 0 is an instant cut. */
        flyTo(view, ms = 0) {
          flightTargetRef.current = ms > 0 ? { ...view } : null;
          globe.pointOfView(view, ms);
        },

        // The same pair `MapView` offers, for an exported map to open where it was left.
        getView() {
          // Not `flightTargetRef`: it outlives the flight, and would lose any move made since.
          const { lat, lng, altitude } = globe.pointOfView();
          return { lat, lng, altitude };
        },
        setView(view) {
          if (![view?.lat, view?.lng, view?.altitude].every(Number.isFinite)) return;
          flightTargetRef.current = null;
          globe.pointOfView(view, 0);
        },

        /** Screen position of a coordinate, or null on the far hemisphere. */
        project(lng, lat) {
          const point = globe.getCoords(lat, lng, ALT.land);
          const camera = globe.camera().position;
          // The globe is opaque, so a point is visible only while the camera
          // sits on the same side of its own tangent plane.
          const facing = point.x * (camera.x - point.x)
            + point.y * (camera.y - point.y)
            + point.z * (camera.z - point.z);
          if (facing <= 0) return null;
          const screen = globe.getScreenCoords(lat, lng, ALT.land);
          return screen ? [screen.x, screen.y] : null;
        },

        /** A function from a point of the view, as it is now, to `[lng, lat]`, or null beside the globe. It keeps its answer when the globe turns. */
        unprojector() {
          const camera = globe.camera().clone(), ray = new Raycaster(), at = new Vector3(), width = el.clientWidth, height = el.clientHeight;
          const group = attachGroup();
          group.updateWorldMatrix(true, false);
          const toLocal = group.matrixWorld.clone().invert(), land = new Sphere(new Vector3().setFromMatrixPosition(group.matrixWorld), sphere.radius);
          camera.updateMatrixWorld();
          return (x, y) => {
            ray.setFromCamera(new Vector2(x / width * 2 - 1, 1 - y / height * 2), camera);
            if (!ray.ray.intersectSphere(land, at)) return null;
            const { lat, lng } = globe.toGeoCoords(at.clone().applyMatrix4(toLocal));
            return [lng, lat];
          };
        },

        /** The view's own CSS size, so overlays and exports share a scale. */
        size() {
          return { width: el.clientWidth, height: el.clientHeight };
        },

        onViewChange(callback) {
          watchersRef.current.add(callback);
          return () => watchersRef.current.delete(callback);
        },

        /**
         * A copy of the rendered frame. It has to be a copy: WebGL only
         * guarantees the drawing buffer between a render and the end of that
         * task, and the exporter composes asynchronously. `pixelRatio` renders
         * the scene larger for a print-resolution export rather than upscaling
         * a screen-resolution image.
         */
        captureCanvas(pixelRatio) {
          const renderer = globe.renderer();
          const previous = renderer.getPixelRatio();
          const wanted = pixelRatio ? previous * pixelRatio : previous;
          if (wanted !== previous) renderer.setPixelRatio(wanted);
          renderer.render(globe.scene(), globe.camera());
          const copy = document.createElement('canvas');
          copy.width = renderer.domElement.width;
          copy.height = renderer.domElement.height;
          copy.getContext('2d').drawImage(renderer.domElement, 0, 0);
          if (wanted !== previous) {
            renderer.setPixelRatio(previous);
            renderer.render(globe.scene(), globe.camera());
          }
          return copy;
        }
      };
    }

    return () => {
      clearInterval(settle);
      offWheel?.();
      window.removeEventListener('terra-fly', fly);
      document.removeEventListener('visibilitychange', landFlight);
      globe.controls().removeEventListener('change', notify);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerleave', onPointerLeave);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      ro.disconnect();
      window.removeEventListener('resize', remeasure);
      window.removeEventListener('orientationchange', remeasure);
      document.removeEventListener('visibilitychange', remeasure);
      Object.values(objectsRef.current).forEach(disposeObject);
      objectsRef.current = {};
      groupRef.current?.parent?.remove(groupRef.current);
      groupRef.current = null;
      globe._destructor();
      globeRef.current = null;
    };
  }, [apiRef, attachGroup]);

  useEffect(() => {
    if (!globeRef.current) return;
    disposeObject(objectsRef.current.points);
    const object = points.length ? buildPoints(points, globeRef.current.getGlobeRadius()) : null;
    objectsRef.current.points = object;
    if (object) groupRef.current.add(object);
  }, [points]);

  // --- land surface + borders (rebuilt only when the region set changes) -----
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    fillsRef.current?.dispose();
    fillsRef.current = null;
    if (!surfaceRegions.length) {
      rangesRef.current = null;
      setLayer('land', null);
      return;
    }
    const radius = globe.getGlobeRadius();
    const surface = buildSurface(surfaceRegions.map((r) => r.feature), radius, ALT.land, DETAIL.land);
    rangesRef.current = surface?.ranges || null;
    const material = new MeshBasicMaterial({ vertexColors: true, depthFunc: LessEqualDepth, ...(frame && MARKS_LAND) });
    setLayer('land', surface && surfaceObject(surface.geometry, material, RENDER_ORDER.land));
    if (frame && surface) {
      fillsRef.current = createFills(radius);
      attachGroup().add(fillsRef.current.group);
    }
  }, [surfaceRegions, !frame, setLayer, attachGroup]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => fillsRef.current?.dispose(), []);

  // Declared before the colors, which are written onto these shapes.
  useEffect(() => { if (frame) fillsRef.current?.show(frame.regions); }, [frame, surfaceRegions]);

  // The present-day coast, under historical borders.
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const coast = frame && land ? buildLines([outlineGeometry(land)], globe.getGlobeRadius(), ALT.borders, DETAIL.land.densify) : null;
    setLayer('coast', coast && lineObject(coast, colorsRef.current.borderColor, RENDER_ORDER.coast));
  }, [!frame, land, setLayer]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const borders = frame ? frameBorders(frame, globe.getGlobeRadius()) : buildLines(regions.map((r) => outlineGeometry(r.feature.geometry)), globe.getGlobeRadius(), ALT.borders, DETAIL.land.densify);
    setLayer('borders', borders && lineObject(borders, colorsRef.current.borderColor, RENDER_ORDER.borders));
  }, [regions, frame, setLayer]);

  // --- region colors: rewrite the vertex-color attribute in place ------------
  useEffect(() => {
    const mesh = objectsRef.current.land;
    const ranges = rangesRef.current;
    if (!mesh || !ranges) return;
    if (frame) {
      fillsRef.current?.paint(colorForRegion);
      const bare = colorForRegion('');
      if (mesh.userData.bare === bare) return;
      mesh.userData.bare = bare;
      ranges.forEach((range) => paintRange(mesh.geometry, range, bare));
      mesh.geometry.getAttribute('color').needsUpdate = true;
      return;
    }
    regions.forEach((region, i) => paintRange(mesh.geometry, ranges[i], colorForRegion(region.key)));
    mesh.geometry.getAttribute('color').needsUpdate = true;
  }, [regions, surfaceRegions, frame, colorForRegion]);

  // Territories whose borders moved this year.
  const showChanges = !!frame && atlasView.shifts;
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const moved = showChanges ? frame.regions.filter((r) => frame.changed.has(r.key)) : [];
    const geometry = moved.length ? frameBorders({ regions: moved }, globe.getGlobeRadius()) : null;
    setLayer('changes', geometry && lineObject(geometry, colorsRef.current.hover, RENDER_ORDER.focus));
  }, [frame, showChanges, setLayer]);

  // --- lakes -----------------------------------------------------------------
  // Cut once for every year. A new year only changes which ones are drawn.
  const everyLake = layers.lakes && lakes ? lakes.all || lakes.features : null;
  const lakeSurface = useRef(null);
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const features = (everyLake || []).filter((f) => ['Polygon', 'MultiPolygon'].includes(f.geometry?.type));
    const surface = features.length ? buildSurface(features, globe.getGlobeRadius(), ALT.lake, DETAIL.lake) : null;
    lakeSurface.current = surface && { ...surface, features };
    if (surface) {
      // Lit like the sea, which some of these shapes run into. On a sphere a
      // point's own direction is its normal.
      const normals = surface.geometry.getAttribute('position').array.map((v) => v / (globe.getGlobeRadius() * (1 + ALT.lake)));
      surface.geometry.setAttribute('normal', new BufferAttribute(normals, 3));
    }
    setLayer('lakes', surface && surfaceObject(
      surface.geometry,
      new MeshPhongMaterial({ color: new Color(colorsRef.current.water), ...OVERLAY_DEPTH }),
      RENDER_ORDER.lake
    ));
  }, [everyLake, setLayer]);

  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const surface = lakeSurface.current;
    if (surface && lakes?.all) {
      const shown = new Set(lakes.features);
      showFeatures(surface, (i) => shown.has(surface.features[i]));
    }
    const shores = surface ? lakes.features.map((f) => f.shore).filter(Boolean) : [];
    const lines = shores.length ? buildLines(shores, globe.getGlobeRadius(), ALT.borders) : null;
    setLayer('shores', lines && lineObject(lines, colorsRef.current.borderColor, RENDER_ORDER.borders));
  }, [everyLake, lakes, setLayer]);

  // --- rivers ----------------------------------------------------------------
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const geometry = layers.rivers && rivers
      ? buildLines(rivers.features.map((f) => f.geometry), globe.getGlobeRadius(), ALT.rivers, DETAIL.overlay.densify)
      : null;
    setLayer('rivers', geometry && lineObject(geometry, colorsRef.current.water, RENDER_ORDER.rivers));
  }, [rivers, layers.rivers, setLayer]);

  // --- graticule -------------------------------------------------------------
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const geometry = layers.graticule
      ? buildLines(graticuleGeometries(), globe.getGlobeRadius(), ALT.graticule, DETAIL.overlay.densify)
      : null;
    setLayer('graticule', geometry && lineObject(geometry, colorsRef.current.graticule, RENDER_ORDER.graticule));
  }, [layers.graticule, setLayer]);

  // --- selection outline (one region, so rebuilding it stays cheap) ----------
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const region = selection ? regions.find((r) => r.key === selection) : null;
    const geometry = region
      ? buildLines([frame ? atlasOutline(region, land) : outlineGeometry(region.feature.geometry)], globe.getGlobeRadius(), ALT.selection, DETAIL.land.densify)
      : null;
    setLayer('selection', geometry && lineObject(geometry, colorsRef.current.selectedStroke, RENDER_ORDER.selection));
  }, [regions, frame, land, selection, setLayer]);

  // --- area of focus: one outline, rebuilt only when the focus moves ---------
  // The focused region's *fill* is not touched here. It arrives already correct
  // through `colorForRegion`, which App wraps so every region except this one
  // recedes — the same wrapper the 2D fills and the GIF renderer use.
  //
  // One line and no casing: WebGL draws every LineSegments at one device pixel
  // regardless of `linewidth`, so the two-pass casing the 2D map uses would land
  // on exactly the same pixels. `focusStroke` is chosen to carry the contrast on
  // its own; the dimming around it does the rest of the work.
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const region = focusKey ? regions.find((r) => r.key === focusKey) : null;
    const outline = region
      ? (frame ? atlasOutline(region, land) : outlineGeometry(region.feature.geometry))
      : focusBox ? boxOutline(focusBox) : null;
    const geometry = outline
      ? buildLines([outline], globe.getGlobeRadius(), ALT.focus, DETAIL.land.densify)
      : null;
    setLayer('focus', geometry && lineObject(geometry, colorsRef.current.focusStroke, RENDER_ORDER.focus));
  }, [regions, frame, land, focusKey, focusBox, setLayer]);

  // --- drawing an area -------------------------------------------------------
  // The same rubber band as the 2D map. The area it makes follows meridians and
  // parallels, which on a sphere looks different from the rectangle, so its
  // outline is drawn live as well.
  useEffect(() => {
    const globe = globeRef.current;
    const el = elRef.current;
    if (!drawing || !globe) return undefined;
    let start = null, box = null;
    const band = document.createElement('div');
    band.className = 'draw-band';
    const reset = () => { start = null; box = null; band.remove(); setLayer('draft', null); };

    const down = (e) => {
      e.stopPropagation();
      if (e.button !== 0 || !e.isPrimary) return;
      start = [e.clientX, e.clientY];
      el.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    };
    const move = (e) => {
      e.stopPropagation();
      if (!start || !e.isPrimary) return;
      const rect = el.getBoundingClientRect();
      Object.assign(band.style, {
        left: `${Math.min(start[0], e.clientX) - rect.left}px`, top: `${Math.min(start[1], e.clientY) - rect.top}px`,
        width: `${Math.abs(e.clientX - start[0])}px`, height: `${Math.abs(e.clientY - start[1])}px`,
        borderColor: colorsRef.current.focusStroke
      });
      if (!band.parentNode) el.appendChild(band);
      box = globeBox(locateRef.current, start, [e.clientX, e.clientY]);
      const geometry = box && buildLines([boxOutline(box)], globe.getGlobeRadius(), ALT.focus, DETAIL.land.densify);
      setLayer('draft', geometry && lineObject(geometry, colorsRef.current.focusStroke, RENDER_ORDER.focus));
    };
    const up = (e) => {
      e.stopPropagation();
      if (!start || !e.isPrimary) return;
      const moved = Math.hypot(e.clientX - start[0], e.clientY - start[1]);
      const drawn = moved < 6 ? null : globeBox(locateRef.current, start, [e.clientX, e.clientY]);
      reset();
      onDrawn?.(drawn);
    };
    const cancel = (e) => { e.stopPropagation(); reset(); };

    // Capture phase, so neither the orbit controls nor region picking see it.
    const listeners = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: cancel };
    for (const [type, fn] of Object.entries(listeners)) el.addEventListener(type, fn, true);
    const cursor = el.style.cursor;
    el.style.cursor = 'crosshair';
    return () => {
      for (const [type, fn] of Object.entries(listeners)) el.removeEventListener(type, fn, true);
      el.style.cursor = cursor;
      reset();
    };
  }, [drawing, onDrawn, setLayer]);

  // --- theme: recolor materials in place, no geometry work -------------------
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    globe.backgroundColor(pal.spaceBg).atmosphereColor(pal.atmosphere);
    globe.globeImageUrl(null);
    globe.globeMaterial().color.set(pal.water);
    const o = objectsRef.current;
    o.borders?.material.color.set(borderColor);
    o.coast?.material.color.set(borderColor);
    o.shores?.material.color.set(borderColor);
    o.rivers?.material.color.set(pal.water);
    o.graticule?.material.color.set(pal.graticule);
    o.lakes?.material.color.set(pal.water);
    o.selection?.material.color.set(pal.selectedStroke);
    o.focus?.material.color.set(pal.focusStroke);
  }, [pal.spaceBg, pal.atmosphere, pal.water, borderColor, pal.graticule, pal.selectedStroke, pal.focusStroke]);

  // --- auto-rotate; pause while hidden, while dragging, and on request -------
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const controls = globe.controls();
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      if (view === 'globe' && !document.hidden) globe.resumeAnimation();
      else globe.pauseAnimation();
      // A globe that spins on its own is exactly the kind of motion the
      // reduced-motion preference exists to stop. A hidden tab is the other
      // case: three.js keeps the rotation state advancing whether or not
      // anything is painted, and coming back to a globe that has silently spun
      // for ten minutes is neither useful nor free.
      const wanted = rotationsPerMinute > 0 && view === 'globe' && !motion.matches && !document.hidden && !drawing;
      // OrbitControls' unit is already rotations per minute.
      controls.autoRotateSpeed = rotationsPerMinute;
      // dragRef holds the pointer state; resuming just clears the pause, so the
      // globe picks up from wherever the drag left it with no jump.
      controls.autoRotate = wanted && !draggingRef.current;
      wantRotateRef.current = wanted;
    };
    apply();
    motion.addEventListener('change', apply);
    document.addEventListener('visibilitychange', apply);
    return () => {
      motion.removeEventListener('change', apply);
      document.removeEventListener('visibilitychange', apply);
    };
  }, [rotationsPerMinute, view, drawing]);

  return <div className="view-canvas" ref={elRef} tabIndex={view === 'globe' ? 0 : -1} role="application" aria-label="Globe. Use left and right arrows or a letter to browse regions, Enter to select." onKeyDown={onRegionKey} />;
}

export default memo(GlobeView);
