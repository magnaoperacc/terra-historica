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
      const placed = placeLabels(labels, {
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
    };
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
      if (placementRef) placementRef.current = [];
    };
  }, [apiRef, labels, active, placementRef]);

  if (!active || !labels.length) return null;
  return (
    // The numbers are their own hit targets. Without that they were holes in
    // the map: a label sits at its region's visual centre, which for a coastal
    // or crescent-shaped country can fall over a neighbour or open water, so
    // pointing at a country's own number showed somebody else's data or none.
    // Each one reports the region it belongs to, whatever it happens to cover.
    <div className={`value-labels ${className}`} ref={ref}>
      {labels.map((l) => (
        <span
          key={l.key}
          style={{ visibility: 'hidden' }}
          onMouseEnter={() => onHover?.(l.key)}
          onMouseLeave={() => onHover?.(null)}
        >{l.text}</span>
      ))}
    </div>
  );
}
