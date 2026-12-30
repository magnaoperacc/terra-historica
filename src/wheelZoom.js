// ---------------------------------------------------------------------------
// One zoom gesture for both views: a mouse wheel, two fingers sliding on a
// trackpad, and a trackpad pinch.
//
// Chrome, Edge and Firefox report a pinch as a wheel event with ctrlKey set.
// Safari on a Mac sends gesture events of its own and no wheel, so without the
// second half of this a pinch there enlarged the page and not the map.
// ---------------------------------------------------------------------------

/** How much one wheel event enlarges the map. A pinch sends far smaller steps. */
export function wheelFactor({ deltaY, deltaMode, ctrlKey }) {
  const doublings = -deltaY * (deltaMode === 1 ? 0.05 : deltaMode ? 1 : 0.002) * (ctrlKey ? 10 : 1);
  return 2 ** Math.max(-1, Math.min(1, doublings)); // a mouse wheel with Ctrl held is no pinch
}

/** Call `zoom(factor, clientX, clientY)` for each step. Returns the way to stop. */
export function onWheelZoom(element, zoom) {
  let scale = 1;
  const wheel = (event) => {
    // Always, even at the closest zoom: otherwise the page zooms or scrolls.
    event.preventDefault();
    event.stopPropagation();
    if (event.deltaY) zoom(wheelFactor(event), event.clientX, event.clientY);
  };
  const gesture = (event) => {
    event.preventDefault();
    if (event.type === 'gesturechange' && event.scale > 0) zoom(event.scale / scale, event.clientX, event.clientY);
    scale = event.type === 'gesturechange' ? event.scale : 1;
  };
  const listeners = [['wheel', wheel]];
  // An iPhone or iPad sends these too, next to the touches the views already follow.
  if (!navigator.maxTouchPoints) for (const type of ['gesturestart', 'gesturechange', 'gestureend']) listeners.push([type, gesture]);
  const options = { passive: false, capture: true };
  for (const [type, fn] of listeners) element.addEventListener(type, fn, options);
  return () => { for (const [type, fn] of listeners) element.removeEventListener(type, fn, options); };
}
