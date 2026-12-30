import { CountryIndicators } from '../panels/CountryExplorer.jsx';
import { useEffect, useRef } from 'react';

import { formatCell, prefixFor, withPrefix } from '../../choropleth.js';

import { AtlasTooltip } from '../atlas/AtlasPanels.jsx';
import { useStore } from '../../store.js';
import { hasTimeline, yearAt } from '../../timeline.js';

import { regionCodes, subdivisionLabel } from '../../geo.js';




// --- tooltip -------------------------------------------------------------------

// Two numbers, written by one passive listener and read when a tooltip opens,
// so the first frame is already in the right place without React seeing any of
// it. Assigning to this is the entire per-mousemove cost of the app.
export const pointer = { x: 0, y: 0 };
if (typeof window !== 'undefined') {
  const trackPointer = (e) => { pointer.x = e.clientX; pointer.y = e.clientY; };
  window.addEventListener('pointermove', trackPointer, { passive: true });
  window.addEventListener('pointerdown', trackPointer, { passive: true });
}

export function Tooltip({ hover, regionsByKey, data: dataProp, year: atlasYear, showForm }) {
  const box = useRef(null);
  // Followed by writing to the node, and only while something is hovered.
  //
  // This used to hold the pointer in React state and listen for the whole life
  // of the app, so every mouse move anywhere on the page — over the map, the
  // panels, the landing chrome — re-rendered this component, overwhelmingly to
  // render null. On a long session that is millions of renders for nothing.
  useEffect(() => {
    if (!hover) return undefined;
    const place = (x, y) => {
      const node = box.current;
      if (node) node.style.transform = `translate(${Math.max(8, Math.min(x + 14, window.innerWidth - node.offsetWidth - 8))}px, ${Math.max(8, Math.min(y + 14, window.innerHeight - node.offsetHeight - 8))}px)`;
    };
    place(pointer.x, pointer.y);
    const move = (e) => place(e.clientX, e.clientY);
    window.addEventListener('mousemove', move, { passive: true });
    const resize = new ResizeObserver(() => place(pointer.x, pointer.y));
    if (box.current) resize.observe(box.current);
    return () => { window.removeEventListener('mousemove', move); resize.disconnect(); };
  }, [hover]);
  // Subscribing to the timeline here is what makes an open tooltip follow the
  // year: the frame changes, this re-renders, and the headline value moves with
  // it rather than showing whatever year was current when the pointer arrived.
  const { data: stored, timeline, frameIndex, choropleth, destination, atlas } = useStore((s) => s);
  const data = dataProp || stored;
  if (!hover) return null;

  if (hover.lake) {
    const lake = hover.lake;
    return (
      <div className="tooltip" ref={box}>
        <strong>{lake.name || 'Lake'}</strong>
        <div className="dim small">Lake{lake.rank ? ` · mapped size rank #${lake.rank}` : ''}</div>
        {lake.area_sqkm && <div className="tt-field"><span className="dim">Approx. area</span> {formatCell(lake.area_sqkm)} km²</div>}
        {lake.about && <div className="dim small">{lake.about}</div>}
        {lake.admin && <div className="tt-field"><span className="dim">Location</span> {lake.admin}</div>}
      </div>
    );
  }

  const r = regionsByKey.get(hover);
  if (!r) return null;
  if (r.atlas) return <div className="tooltip" ref={box}><AtlasTooltip region={r} year={atlasYear} showForm={showForm} /></div>;
  if (destination === 'explore' && !atlas) return <div className="tooltip country-tooltip" ref={box}>
    <strong>{r.name}</strong>
    {subdivisionLabel(r) ? <div className="dim small">{subdivisionLabel(r)}</div> : <CountryIndicators regionKey={r.key} compact />}
  </div>;
  const entry = data[r.key] || {};
  const timed = hasTimeline(timeline);
  const series = timeline.label || 'Value';
  const compact = timeline.compactValues !== false;
  const year = timed ? yearAt(timeline, frameIndex) : null;
  const byYear = timed ? (timeline.values || {})[r.key] : null;
  const active = byYear?.[year];

  // "Latest available" only earns its line when it is a different observation
  // from the one already being shown.
  let latest = null;
  if (timed && byYear) {
    for (let i = timeline.years.length - 1; i >= 0; i--) {
      const candidate = timeline.years[i];
      if (byYear[candidate] != null && byYear[candidate] !== '') { latest = candidate; break; }
    }
  }
  const showLatest = latest && latest !== year;

  // The timeline's own value is the headline, so it must not be repeated in the
  // secondary list below it.
  const others = (entry.fields || []).filter((f) => !(timed && f.k === series));

  return (
    <div className="tooltip" ref={box}>
      <strong>{r.name}</strong>
      <div className="dim small">{regionCodes(r).join(' · ')}</div>
      {timed && <>
        <div className="tt-year">{year}</div>
        {active != null && active !== '' ? (
          <div className="tt-primary">
            <span className="dim">{series}</span>
            <strong>{withPrefix(formatCell(active, compact), prefixFor(choropleth, series))}</strong>
          </div>
        ) : (
          <div className="tt-primary empty">No data for {year}</div>
        )}
      </>}

      {others.map((f, i) => (
        <div className="tt-field" key={i}>
          <span className="dim">{f.k}</span> {withPrefix(formatCell(f.v), prefixFor(choropleth, f.k))}
        </div>
      ))}

      {showLatest && (
        <div className="tt-latest">
          <span className="dim">Latest available</span> {latest} · {withPrefix(formatCell(byYear[latest], compact), prefixFor(choropleth, series))}
        </div>
      )}
    </div>
  );
}
