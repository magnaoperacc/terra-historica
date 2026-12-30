import { SearchSelect } from '../common/SearchSelect.jsx';
import { useEffect, useMemo, useRef } from 'react';

import { formatFull, formatNumber } from '../../choropleth.js';

import { exportedMap } from '../../exportedMap.js';
import { useStore, set, commit, getState, activateSeries } from '../../store.js';
import { clampIndex, coverageAt, hasTimeline, timelineExtent, yearAt } from '../../timeline.js';




import { useDismiss } from '../dismiss.js';
import { DISMISS_LEVEL } from '../dismiss.js';


// --- timeline -------------------------------------------------------------------

export function TimelinePanel({ onPickCSV, onAddCSV, onDownloadTemplate, onClose, readOnly = false, curated = false }) {
  const { timeline, playing, frameIndex } = useStore((s) => s);
  const loaded = hasTimeline(timeline);
  const index = clampIndex(timeline, frameIndex);
  const extent = useMemo(() => timelineExtent(timeline), [timeline]);
  const seconds = timeline.secondsPerFrame;

  /**
   * Playback and presentation settings, which a view-only visitor is allowed to
   * change: how fast the years advance and whether the numbers are drawn are
   * questions about watching the animation, not about the data.
   *
   * They go through `set` rather than `commit` in that mode, because a visitor
   * has no undo buttons and should not be filling a history they cannot see.
   */
  const updateTimeline = (patch) => {
    const timeline = { ...getState().timeline, ...patch };
    if (readOnly) set({ timeline });
    else commit({ timeline });
  };

  // Switching between imported measures lives here rather than over the map:
  // it changes which years are playing, so it belongs beside the controls that
  // play them.
  const seriesNames = Object.keys(timeline.series || {});
  const chooseSeries = (name) => {
    const st = getState();
    if (name === st.timeline.label) return;
    commit({
      timeline: activateSeries(st.timeline, name),
      choropleth: { ...st.choropleth, field: name, kind: 'numeric', min: null, max: null, midpoint: null }
    });
    // A different measure covers different years; start it from the beginning
    // rather than on a year it may not have at all.
    set({ frameIndex: 0, playing: false });
  };

  // One interval per (playing, seconds) pair; the tick reads the live index so
  // scrubbing mid-playback picks up from wherever the user dropped the handle.
  useEffect(() => {
    if (!playing) return undefined;
    if (!hasTimeline(timeline)) { set({ playing: false }); return undefined; }
    const ms = Math.max(100, seconds * 1000);
    let id = 0;

    const tick = () => {
      const s = getState();
      const count = timeline.years.length;
      if (!count) { set({ playing: false }); return; }
      set({ frameIndex: (clampIndex(timeline, s.frameIndex) + 1) % count });
    };

    // Stopped while the tab is hidden. A timer keeps firing in a background
    // tab, and each tick here re-merges the year into as many as 4,596 regions,
    // rebuilds the colour model and repaints the globe's vertex buffer — all of
    // it invisible, and all of it still competing for the machine. Switching
    // away from a playing timeline was the most reliable way to make the tab
    // unresponsive on return.
    const sync = () => {
      clearInterval(id);
      id = document.hidden ? 0 : setInterval(tick, ms);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [playing, seconds, timeline]);

  // The dock is full-width and its height changes with wrapping, so it measures
  // itself and the stage lifts the legend clear of it.
  const dock = useRef(null);
  // Lowest rank in the Escape stack: the dock is the one panel meant to stay
  // open while the map is used, so anything else answers Escape first.
  useDismiss(dock, onClose, { enabled: !!onClose, level: DISMISS_LEVEL.dock });
  useEffect(() => {
    const el = dock.current;
    if (!el) return;
    const stage = el.closest('.stage');
    // Border box, not content box: the dock's own padding and border are part
    // of what the legend has to clear.
    const ro = new ResizeObserver(([entry]) => {
      const h = entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
      stage?.style.setProperty('--timeline-height', `${h}px`);
    });
    ro.observe(el);
    return () => { ro.disconnect(); stage?.style.removeProperty('--timeline-height'); };
  }, []);

  return (
    <div className="timeline" ref={dock}>
      <div className="timeline-controls">
        <button className="btn" onClick={() => set({ playing: !playing })} disabled={!loaded}
          title={playing ? 'Pause' : 'Play'} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '⏸' : '▶'}
        </button>
        <div className="frame-year" aria-live="polite">{loaded ? yearAt(timeline, index) : '—'}</div>
        <input
          type="range" className="scrubber"
          min={0} max={Math.max(0, timeline.years.length - 1)} step={1}
          value={index} disabled={!loaded}
          aria-label="Year"
          onChange={(e) => set({ playing: false, frameIndex: +e.target.value })}
        />
        <label className="control-label inline seconds-per-frame">
          <input type="number" min={0.1} max={60} step={0.1} value={seconds}
            onChange={(e) => {
              const n = Number(e.target.value);
              updateTimeline({ secondsPerFrame: Number.isFinite(n) && n > 0 ? Math.min(60, n) : 1 });
            }} />
          <span className="dim">sec / frame</span>
        </label>
        {!curated && !readOnly && (
          <button className={`btn ${loaded ? '' : 'primary'}`} onClick={onPickCSV}
            title={loaded ? 'Import a CSV that replaces the series on screen' : 'Import a CSV of region codes by year'}>
            {loaded ? 'Replace series' : 'Import timeline CSV'}
          </button>
        )}
        {!curated && loaded && !readOnly && onAddCSV && (
          <button className="btn" onClick={onAddCSV} title="Import another measure and keep this one">
            Add series
          </button>
        )}
        {!curated && loaded && !readOnly && (
          <button className="btn subtle" onClick={() => {
            const st = getState();
            const series = { ...(st.timeline.series || {}) };
            delete series[st.timeline.label];
            const next = Object.keys(series)[0];
            set({ playing: false, frameIndex: 0 });
            // Dropping one of several series falls back to another rather than
            // leaving the switcher pointing at nothing.
            updateTimeline(next
              ? { series, label: next, years: series[next].years, values: series[next].values }
              : { series, years: [], values: {} });
          }}>Clear</button>
        )}
        {onClose && <button className="icon-btn" onClick={onClose} title="Close timeline" aria-label="Close timeline">✕</button>}
      </div>
      <div className="timeline-meta">
        {loaded ? <>
          {/* A choice, or nothing at all. This was a text box that renamed the
              series, which offered an edit where a reader expected a switch and
              stood there saying "Series: Value" when there was only one thing it
              could possibly mean. With one dataset loaded the legend already
              names it; with several, the only useful question is which. A
              view-only visitor keeps the sharer's measure, because its color
              scale would not survive the switch. An exported map carries
              every series to be explored, so it offers them. */}
          {!curated && (!readOnly || exportedMap) && seriesNames.length > 1 && (
            <SearchSelect label="Series" className="inline series-pick" title="Switch which imported series is playing"
              value={timeline.label} onChange={chooseSeries} options={seriesNames.map((name) => ({ value: name, label: name }))} />
          )}
          <span className="dim">{timeline.years[0]}–{timeline.years[timeline.years.length - 1]} · {timeline.years.length} years</span>
          <span className="dim">{coverageAt(timeline, index)} regions this year</span>
          {extent && (
            <span className="dim" title={`${formatFull(extent.min)} to ${formatFull(extent.max)}`}>
              range {formatNumber(extent.min)} – {formatNumber(extent.max)}
            </span>
          )}
          <label className="check" title="Draw each region's value for the current year on the map">
            <input type="checkbox" checked={!!timeline.showValues}
              onChange={(e) => updateTimeline({ showValues: e.target.checked })} />
            Show numbers
          </label>
          <label className="check" title="18.3T instead of 18,295,019,000,000">
            <input type="checkbox" checked={timeline.compactValues !== false} disabled={!timeline.showValues}
              onChange={(e) => updateTimeline({ compactValues: e.target.checked })} />
            Shorten them
          </label>
          {/* Shown to a visitor but not theirs to change: unlocking re-fits the
              ramp to each year on its own, which changes how the sharer's data reads
              rather than how it is watched. */}
          <label className="check" title={readOnly
            ? 'The person who shared this chose how the color scale is fitted'
            : 'Fit the color ramp to every year at once so frames stay comparable'}>
            <input type="checkbox" checked={timeline.lockScale !== false} disabled={readOnly}
              onChange={(e) => updateTimeline({ lockScale: e.target.checked })} />
            Lock color scale
          </label>
        </> : <span className="dim">
          {readOnly
            ? 'This shared visualization has no timeline.'
            : <>Import a CSV with region codes down the first column and years across the top row.
              {onDownloadTemplate && <> <button className="link-btn" onClick={onDownloadTemplate}>Download a template</button></>}</>}
        </span>}
      </div>
    </div>
  );
}
