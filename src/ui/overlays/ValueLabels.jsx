import { useEffect, useRef } from 'react';








import { placeLabels } from '../../labels.js';


// --- value labels over the map ------------------------------------------------

/**
 * The current frame's numbers, drawn over whichever view is showing. Both views
 * expose the same `project` / `onViewChange` pair, so one overlay follows a 3D
 * camera and a 2D pan/zoom alike. Positions are written straight to the DOM
 * rather than through state: a globe drag fires on every frame, and 250 React
 * re-renders per drag is not a thing worth doing.
 */
export function ValueLabels({ apiRef, labels, active, placementRef, onHover, className = '' }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!active || !labels.length) return;
    const host = ref.current;
    if (!host) return;
    const nodes = [...host.children];
    const layer = host.parentElement;
    let placed = [], over = null, pointer = null;

    // Measured once: the text never changes for a given frame, and reading
    // offsetWidth inside the per-frame loop would force a layout per label.
    const boxes = nodes.map((node) => ({ w: node.offsetWidth + 6, h: node.offsetHeight + 2 }));

    const place = () => {
      // Read through the ref every time rather than capturing the API object.
      // Both views rebuild it whenever the viewport or the projection changes,
      // and a captured one goes on projecting through the projection that was
      // fitted to the *previous* size — which put every number a long way from
      // its country after any resize, and kept it there.
      const api = apiRef.current;
      if (!api) return;
      const { width, height } = api.size();
      // The same de-cluttering pass the exporter runs, so a frame drawn from
      // cached geometry cannot disagree with the screen about which numbers
      // survive; see `src/labels.js`.
      placed = placeLabels(labels, {
        project: (lng, lat) => api.project(lng, lat),
        width,
        height,
        measure: (_label, i) => boxes[i]
      });
      const shown = new Map(placed.map((p) => [p.index, p]));
      nodes.forEach((node, i) => {
        const at = shown.get(i);
        if (at) node.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
        node.style.visibility = at ? 'visible' : 'hidden';
      });
      // A still export draws exactly what survived here, so the image and the
      // screen can never disagree about which numbers are shown.
      if (placementRef) placementRef.current = placed;
      name();
    };

    // The labels take no pointer events, because one that did was a hole in the
    // map: the wheel, a drag and a pinch all died on it. Where the pointer is
    // gets compared with where they were placed instead.
    const name = () => {
      const hit = pointer && placed.find(({ index, x, y }) => Math.abs(pointer.x - x) <= boxes[index].w / 2 && Math.abs(pointer.y - y) <= boxes[index].h / 2);
      const key = hit ? hit.key : null;
      if (key !== over) { over = key; onHover?.(key); }
    };
    const point = (event) => {
      const rect = host.getBoundingClientRect();
      pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      if (event.type === 'pointerdown' || !event.buttons) name();
    };
    const leave = () => { pointer = null; name(); };
    layer.addEventListener('pointermove', point, true);
    layer.addEventListener('pointerdown', point, true);
    layer.addEventListener('pointerleave', leave);
    // Placed synchronously, from inside the view-change callback.
    //
    // Deferring to `requestAnimationFrame` looked like the careful thing to do,
    // and it was wrong: d3-zoom writes the map's `<g>` transform during the
    // pointer event, so that transform paints at the end of the current frame
    // while an rAF callback does not run until the start of the next one. The
    // numbers therefore trailed the geography by exactly one frame and visibly
    // slid off their countries for as long as the drag lasted, snapping back on
    // release. The globe had the same lag against its own camera.
    //
    // The work is a projection and a grid lookup per label against a capped 400
    // of them, which is well inside a frame's budget; see `LABEL_LIMIT`.
    let off = null, waiting = 0;
    // The globe loads on demand, so its API can arrive after its first labels.
    const attach = () => {
      if (!apiRef.current?.onViewChange) { waiting = setTimeout(attach, 100); return; }
      off = apiRef.current.onViewChange(place);
      place();
    };
    attach();
    return () => {
      clearTimeout(waiting);
      off?.();
      layer.removeEventListener('pointermove', point, true);
      layer.removeEventListener('pointerdown', point, true);
      layer.removeEventListener('pointerleave', leave);
      leave();
      if (placementRef) placementRef.current = [];
    };
  }, [apiRef, labels, active, placementRef, onHover]);

  if (!active || !labels.length) return null;
  return (
    // Pointing at a label reads the region it belongs to, whatever it happens to
    // cover: it sits at the region's visual centre, which for a coastal or
    // crescent-shaped country can fall over a neighbour or open water.
    <div className={`value-labels ${className}`} ref={ref}>
      {labels.map((l) => (
        <span key={l.key} style={{ visibility: 'hidden' }}>{l.text}</span>
      ))}
    </div>
  );
}
