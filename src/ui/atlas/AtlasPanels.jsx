import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore, set, getState } from '../../store.js';
import { useDismiss, useDialogFocus, DISMISS_LEVEL } from '../dismiss.js';
import { SearchSelect } from '../common/SearchSelect.jsx';
import { ATLAS_END, ATLAS_LENSES, ATLAS_SPEED_MAX_YPS, ATLAS_SPEED_MIN_YPS, ATLAS_SPEED_STEP, ATLAS_START, ERA, FORMS, TERRITORY_MODES, clampAtlasYear, commitAtlasSpeed, commitAtlasYear, entityEra, formatAtlasSpeed, formatAtlasYear, isColonyEra, normalizeAtlasView, territoryMode } from '../../atlas/model.js';
import { ATLAS_CHANGES, ATLAS_LIMITS, ATLAS_SOURCES, CLIOPATRIA, resolveAtlasYear } from '../../atlas/sources.js';
import { searchAtlas, yearFor } from '../../atlas/frames.js';
import './atlas.css';

// The History destination: lenses, year notes, timeline, search and inspector.

const BOOKMARKS = [
  [0, 'Rome and Han'], [117, 'Rome at its height'], [476, 'Fall of Rome'], [750, 'Abbasids'], [800, 'Charlemagne'],
  [1066, 'Normans'], [1279, 'Mongol peak'], [1400, 'Timur and Ming'], [1453, 'Constantinople'], [1492, 'Columbus'],
  [1648, 'Westphalia'], [1783, 'U.S. independence'], [1815, 'Vienna'], [1871, 'Germany'], [1914, 'World War I'],
  [1938, 'Before World War II'], [1945, 'After World War II'], [1960, 'Year of Africa'], [1991, 'After the USSR'], [ATLAS_END, 'Present']
];
const RANGES = [[ATLAS_START, ATLAS_END], [0, 500], [500, 1400], [1400, 1800], [1800, 1914], [1914, ATLAS_END]];

const seek = year => set({ atlasYear: clampAtlasYear(year), playing: false });
const updateView = patch => set({ atlasView: normalizeAtlasView({ ...getState().atlasView, ...patch }) });
const span = (from, to) => (from === to ? formatAtlasYear(from) : `${formatAtlasYear(from)}–${to}`);
const km2 = area => `${area.toLocaleString('en-US')} km²`;

const shortKm2 = area => (area >= 1e6 ? `${(area / 1e6).toFixed(1)}M km²` : area >= 1e3 ? `${Math.round(area / 1e3)}k km²` : `${area} km²`);

/** Type a year. One outside the atlas is explained rather than moved to an edge. */
function YearInput({ year }) {
  const [text, setText] = useState(String(year));
  const [error, setError] = useState('');
  const id = useId();
  useEffect(() => { setText(String(year)); setError(''); }, [year]);
  const apply = () => {
    if (text === String(year)) { setError(''); return; }
    const result = resolveAtlasYear(text);
    if (result.ok) seek(result.year); else setError(result.reason);
  };
  return <div>
    <label className="control-label">Year
      <input type="text" inputMode="numeric" value={text} aria-describedby={id} aria-invalid={!!error}
        onChange={e => setText(e.target.value)} onBlur={apply}
        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); apply(); } }} />
    </label>
    <p id={id} className={error ? 'atlas-notice' : 'dim small'} role={error ? 'alert' : undefined}>
      {error || `Any year from ${formatAtlasYear(ATLAS_START)} to ${ATLAS_END}.`}
    </p>
  </div>;
}

/** How the atlas is colored and labeled. */
export function AtlasControls() {
  const { atlasView: view } = useStore(s => s);
  const lens = ATLAS_LENSES.find(l => l.id === view.lens);
  return <div className="panel-section atlas-controls">
      <SearchSelect label="Color by" value={lens.id} onChange={value => updateView({ lens: value, filter: null })}
        options={ATLAS_LENSES.map(l => ({ value: l.id, label: l.label }))} />
      {['distinct', 'empire_colonies'].includes(lens.id) && <button className="btn" onClick={() => updateView({ seed: view.seed % 9999 + 1 })}>Shuffle colors</button>}
      {lens.id !== 'core_colony' && <SearchSelect label="Owned territories" value={territoryMode(view).id}
        onChange={id => { const { colonies, merge } = TERRITORY_MODES.find(m => m.id === id); updateView({ colonies, merge, filter: null }); }}
        options={TERRITORY_MODES.map(m => ({ value: m.id, label: m.id === 'lighter' && !['distinct', 'empire', 'empire_colonies'].includes(lens.id) ? 'Marked with stripes' : m.label }))} />}
      <label className="check"><input type="checkbox" checked={view.shifts} onChange={e => updateView({ shifts: e.target.checked })} /> Highlight borders that changed this year</label>
      <label className="check"><input type="checkbox" checked={view.labels} onChange={e => updateView({ labels: e.target.checked })} /> Show names</label>
    </div>;
}

export function AtlasPanel({ frame, locked }) {
  const { atlasYear } = useStore(s => s);
  return <>
    {!locked && <div className="panel-section"><YearInput year={atlasYear} /></div>}
    <AtlasControls />
    {frame && <div className="panel-section">
      <h3>{formatAtlasYear(frame.year)} · {frame.era}</h3>
      <p className="small">{frame.coverage.summary}</p>
      {frame.events.length ? <ul className="atlas-events">{frame.events.map(event => <li key={event.tag + event.title}>
        <span className="atlas-tag">{event.tag}</span><strong>{event.title}</strong><span className="dim small">{event.desc}</span>
      </li>)}</ul> : <p className="dim small">No landmark noted for this year.</p>}
    </div>}
    <details className="panel-section atlas-about">
      <summary>Sources, changes and limits</summary>
      {ATLAS_SOURCES.map(s => <p className="small" key={s.id}>{s.attribution}. <a href={s.license_url} target="_blank" rel="noreferrer">{s.license}</a> · <a href={s.source_url} target="_blank" rel="noreferrer">Source</a></p>)}
      <h3>Changes made to the source</h3>
      <ul>{ATLAS_CHANGES.map(text => <li key={text} className="small">{text}</li>)}</ul>
      <h3>Limits</h3>
      <ul>{ATLAS_LIMITS.map(text => <li key={text} className="small">{text}</li>)}</ul>
    </details>
  </>;
}

export function AtlasLegend({ legend, inspecting }) {
  // Folded where it would crowd the map: small screens, and beside the inspector.
  const roomy = !inspecting && !globalThis.matchMedia?.('(max-width: 900px)').matches;
  const [open, setOpen] = useState(roomy);
  useEffect(() => setOpen(roomy), [roomy]);
  const { rows, polities, colonies, filter, title } = legend.atlas;
  return <div className={`legend atlas-legend ${open ? '' : 'collapsed'}`} role="region" aria-label={`${title} legend`}>
    <button type="button" className="atlas-legend-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <strong>{title}</strong><span aria-hidden="true">{open ? '▾' : '▸'}</span>
    </button>
    <div className="dim small">{polities} polities{colonies ? `, ${colonies} of them dependent` : ''}</div>
    {open && <>
      <div className="atlas-legend-rows">{rows.map(r => (r.swatchless
        ? <div key={r.key} className="dim small">{r.label}</div>
        : <button type="button" key={r.key} className={`atlas-legend-row ${filter && filter !== r.key ? 'dimmed' : ''}`} aria-pressed={filter === r.key}
            title={filter === r.key ? 'Show every group' : `Show only: ${r.label}`} onClick={() => updateView({ filter: filter === r.key ? null : r.key })}>
            <i className={r.multiColor ? 'many' : ''} style={r.multiColor ? undefined : { background: r.colonyColor ? `linear-gradient(135deg, ${r.color} 50%, ${r.colonyColor} 50%)` : r.color }} />
            <span>{r.label}</span><span className="dim" title={`${r.count} polities, ${(r.share * 100).toFixed(1)}% of mapped area`}>{r.count}</span>
          </button>))}</div>
      <div className="legend-no-data"><i style={{ background: legend.noData }} /> {legend.noDataLabel}</div>
    </>}
  </div>;
}

/** The change strip: how many outlines moved in each year. */
function ChangeStrip({ years, range, year, theme }) {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!width) return;
    const canvas = ref.current, ratio = window.devicePixelRatio || 1, height = 22;
    canvas.width = width * ratio; canvas.height = height * ratio;
    const ctx = canvas.getContext('2d'), count = range[1] - range[0] + 1;
    const css = getComputedStyle(canvas);
    ctx.scale(ratio, ratio);
    // Many years can share a pixel, so each column shows the busiest of them.
    const bars = new Map();
    for (let i = 0; i < count; i++) {
      const x = Math.floor(i / count * width / 2) * 2;
      bars.set(x, Math.max(bars.get(x) || 0, years[range[0] + i].churn));
    }
    ctx.fillStyle = css.getPropertyValue('--cu-border-strong');
    for (const [x, churn] of bars) if (churn) { const h = Math.max(2, Math.min(1, Math.sqrt(churn / 24)) * height); ctx.fillRect(x, height - h, Math.max(1.5, width / count - 1), h); }
    ctx.fillStyle = css.getPropertyValue('--cu-accent');
    ctx.fillRect(Math.max(0, Math.min(width - 3, (year - range[0] + 0.5) / count * width - 1.5)), 0, 3, height);
  }, [years, range, year, width, theme]);
  const scrub = e => {
    const box = ref.current.getBoundingClientRect();
    seek(range[0] + Math.floor(Math.max(0, Math.min(0.9999, (e.clientX - box.left) / box.width)) * (range[1] - range[0] + 1)));
  };
  return <canvas ref={ref} className="atlas-changes" aria-hidden="true" title="Border changes per year. Drag to move through time."
    onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); scrub(e); }} onPointerMove={e => { if (e.buttons) scrub(e); }} />;
}

/** The border data's license asks for this wherever its map is shown. */
export const AtlasCredit = () => <p className="atlas-credit">Borders adapted from <a href={CLIOPATRIA.source_url} target="_blank" rel="noreferrer">Cliopatria</a>, <a href={CLIOPATRIA.license_url} target="_blank" rel="noreferrer">{CLIOPATRIA.license}</a>. Land: Natural Earth.</p>;

/** Type a year on the dock. Out-of-range numbers clamp; anything else reverts. */
function TimelineYearInput({ year, playing }) {
  const [text, setText] = useState(String(year));
  useEffect(() => { setText(String(year)); }, [year]);
  const apply = () => {
    const next = commitAtlasYear(text, year);
    setText(String(next));
    if (next !== year) seek(next);
  };
  const step = delta => seek(year + delta);
  return <input type="text" inputMode="numeric" className="frame-year atlas-year" value={text}
    aria-label="Year" aria-valuetext={formatAtlasYear(year)} autoComplete="off" spellCheck={false}
    onFocus={() => { if (playing) set({ playing: false }); }}
    onChange={e => setText(e.target.value)} onBlur={apply}
    onKeyDown={e => {
      if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); apply(); e.currentTarget.blur(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); step(-1); }
    }} />;
}

/** Years per second. Stored as seconds per year so old links keep their pace. */
function SpeedInput({ speed }) {
  const [text, setText] = useState(() => formatAtlasSpeed(speed));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(formatAtlasSpeed(speed)); }, [speed]);
  const apply = raw => {
    const next = commitAtlasSpeed(raw, speed);
    setText(formatAtlasSpeed(next));
    if (next !== speed) updateView({ speed: next });
  };
  return <label className="atlas-speed">
    <input type="number" inputMode="decimal" min={ATLAS_SPEED_MIN_YPS} max={ATLAS_SPEED_MAX_YPS} step={ATLAS_SPEED_STEP}
      value={text} aria-label="Playback speed in years per second" autoComplete="off"
      onFocus={() => { focused.current = true; }}
      onChange={e => {
        const raw = e.target.value;
        setText(raw);
        const years = Number(raw);
        // Steppers, arrows and finished in-range numbers take effect during playback.
        if (raw !== '' && !raw.endsWith('.') && Number.isFinite(years) && years >= ATLAS_SPEED_MIN_YPS && years <= ATLAS_SPEED_MAX_YPS) {
          const next = commitAtlasSpeed(raw, speed);
          if (next !== speed) updateView({ speed: next });
        }
      }}
      onBlur={e => { focused.current = false; apply(e.target.value); }}
      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); apply(e.currentTarget.value); } }} />
    <span className="atlas-speed-unit" aria-hidden="true">years/s</span>
  </label>;
}

export function AtlasTimeline({ years }) {
  const { atlasYear: year, playing, atlasView: { speed }, theme } = useStore(s => s);
  const [range, setRange] = useState(RANGES[0]);
  const dock = useRef(null);
  useEffect(() => { if (year < range[0] || year > range[1]) setRange(RANGES[0]); }, [year, range]);

  // The legend and zoom buttons ride above the dock, whatever its height.
  useLayoutEffect(() => {
    const el = dock.current, stage = el.closest('.stage');
    const measure = () => stage.style.setProperty('--timeline-height', `${el.offsetHeight}px`);
    const ro = new ResizeObserver(measure);
    measure();
    ro.observe(el);
    return () => { ro.disconnect(); stage.style.removeProperty('--timeline-height'); };
  }, []);

  useEffect(() => {
    if (!playing) return undefined;
    let timer = 0;
    const tick = () => {
      const now = getState().atlasYear;
      if (now >= range[1]) set({ playing: false }); else set({ atlasYear: now + 1 });
    };
    // A hidden tab holds its place instead of skipping ahead unseen.
    const sync = () => { clearInterval(timer); if (!document.hidden) timer = setInterval(tick, Math.max(20, speed * 1000)); };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', sync); };
  }, [playing, speed, range]);

  const toggle = () => set(!playing && year >= range[1] ? { atlasYear: range[0], playing: true } : { playing: !playing });
  return <div className="timeline atlas-timeline" ref={dock}>
    <div className="timeline-controls">
      <button className="btn" onClick={toggle} title={playing ? 'Pause' : 'Play'} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '⏸' : '▶'}</button>
      <button className="btn" onClick={() => seek(year - 1)} disabled={year <= ATLAS_START} aria-label="Previous year">‹</button>
      <TimelineYearInput year={year} playing={playing} />
      <button className="btn" onClick={() => seek(year + 1)} disabled={year >= ATLAS_END} aria-label="Next year">›</button>
      <input type="range" className="scrubber" min={range[0]} max={range[1]} step={1} value={year} aria-label="Year"
        aria-valuetext={formatAtlasYear(year)} onChange={e => seek(+e.target.value)} />
      <SpeedInput speed={speed} />
    </div>
    <ChangeStrip years={years} range={range} year={year} theme={theme} />
    <div className="atlas-shortcuts">
      <SearchSelect label="Period" hideLabel className="atlas-period" value={range.join()} onChange={value => {
        const next = RANGES.find(r => r.join() === value);
        setRange(next); if (year < next[0] || year > next[1]) seek(next[0]);
      }} options={RANGES.map((r, i) => ({ value: r.join(), label: i ? span(...r) : `All years, ${span(...r)}` }))} />
      <div className="atlas-bookmarks" role="group" aria-label="Moments in history">
        {BOOKMARKS.map(([y, label]) => <button type="button" key={y} className="atlas-bookmark" aria-pressed={y === year} onClick={() => seek(y)}><strong>{formatAtlasYear(y)}</strong> {label}</button>)}
      </div>
    </div>
    <AtlasCredit />
  </div>;
}

/** Search every polity in the atlas; picking one goes to a year it exists. */
export function AtlasSearch({ atlas, year, onPick }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef(null), id = useId();
  const results = useMemo(() => (atlas && q ? searchAtlas(atlas.index, q, year) : []), [atlas, q, year]);
  useDismiss(ref, () => setOpen(false), { enabled: open, level: DISMISS_LEVEL.popover });
  const pick = item => {
    onPick(item.id, yearFor(atlas, item.id, year, item.match));
    setQ(''); setOpen(false);
  };
  return <div className="search-box" ref={ref}>
    <input placeholder="Search states and empires…" aria-label="Search states and empires in every year" role="combobox" aria-autocomplete="list" disabled={!atlas}
      aria-expanded={open && !!q} aria-controls={id} aria-activedescendant={open && results.length ? `${id}-${active}` : undefined}
      value={q} onChange={e => { setQ(e.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)}
      onKeyDown={e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
        else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && results.length) { e.preventDefault(); setOpen(true); setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length); }
        else if (e.key === 'Enter' && !e.nativeEvent.isComposing && open && results[active]) { e.preventDefault(); pick(results[active]); }
      }} />
    {open && q && <div className="search-results" id={id} role="listbox">
      {results.map((item, i) => <button key={item.id} id={`${id}-${i}`} role="option" aria-selected={i === active} tabIndex={-1}
        onPointerDown={e => e.preventDefault()} onClick={() => pick(item)}>
        <span>{item.match}</span><span className="dim">{span(item.from, item.to)}</span>
      </button>)}
      {!results.length && <div className="dim small atlas-search-empty" role="status">Nothing in the atlas matches “{q}”.</div>}
    </div>}
  </div>;
}

function status(era) {
  if (era[ERA.ruler]) return `Territory or dependency of ${era[ERA.ruler]}`;
  if (isColonyEra(era)) return 'Dependency';
  return era[ERA.bloc] ? `Part of ${era[ERA.bloc]}` : 'Not recorded as dependent';
}

export function AtlasInspector({ atlas, entityId, frame, onSelect, onClose, isFocus, onFocus }) {
  const ref = useRef(null);
  useDismiss(ref, onClose, { level: DISMISS_LEVEL.region });
  const titleId = useDialogFocus(ref, { trap: false, autoFocus: true });
  const entity = atlas.meta.entities[entityId];
  if (!entity || !frame) return null;
  const region = frame.byKey.get(entityId);
  const era = region?.atlas.era || entityEra(entity, frame.year);
  const holds = region?.atlas.holds || [], owner = region?.atlas.owner;
  return <aside className="region-panel atlas-inspector" ref={ref} aria-labelledby={titleId}>
    <div className="panel-head">
      <div>
        <h2 id={titleId} tabIndex={-1}>{era[ERA.name]}</h2>
        <div className="dim small">On the map {span(...atlas.spans.get(entityId))}</div>
      </div>
      <button type="button" className="icon-btn" onClick={onClose} title="Close" aria-label={`Close ${era[ERA.name]}`}>✕</button>
    </div>
    {!region && <p className="atlas-notice" role="status">Not on the map in {formatAtlasYear(frame.year)}. Pick a period below to go to it.</p>}
    <dl className="atlas-facts">
      <div><dt>Form of state</dt><dd>{era[ERA.form]}</dd></div>
      <div><dt>Status</dt><dd>{status(era)}</dd></div>
      {region && <div><dt>{holds.length ? 'Home territory' : 'Territory'}</dt><dd>{km2(region.atlas.core ?? region.atlas.area)}</dd></div>}
      {holds.length > 0 && <div><dt>With all it owned</dt><dd>{km2(holds.reduce((sum, h) => sum + h.area, region.atlas.core ?? region.atlas.area))}</dd></div>}
      {region && <div><dt>These borders</dt><dd>{span(region.atlas.from, region.atlas.to)}</dd></div>}
    </dl>
    {region && !isFocus && <button className="btn" onClick={onFocus}>Focus on this area</button>}
    {owner && <div className="panel-section"><h3>Owner</h3><div className="atlas-chronicle"><button type="button" onClick={() => onSelect(owner)}><span>Go to</span><strong>{region.atlas.ownerName}</strong></button></div></div>}
    {holds.length > 0 && <div className="panel-section">
      <h3>Territories it owned</h3>
      <ul className="atlas-chronicle">{holds.map(h => <li key={h.key}>{frame.byKey.has(h.key)
        ? <button type="button" onClick={() => onSelect(h.key)}><span>{shortKm2(h.area)}</span><strong>{h.name}</strong></button>
        : <div className="atlas-holding"><span>{shortKm2(h.area)}</span><strong>{h.name}</strong></div>}</li>)}</ul>
    </div>}
    <div className="panel-section">
      <h3>Through time</h3>
      <ol className="atlas-chronicle">{entity.eras.map(e => {
        const here = frame.year >= e[ERA.from] && frame.year <= e[ERA.to];
        return <li key={e[ERA.from]}><button type="button" aria-current={here || undefined} onClick={() => seek(e[ERA.from])}>
          <span>{span(e[ERA.from], e[ERA.to])}</span><span><strong>{e[ERA.name]}</strong>{e[ERA.ruler] ? `, under ${e[ERA.ruler]}` : e[ERA.bloc] ? `, in ${e[ERA.bloc]}` : ''}</span>
        </button></li>;
      })}</ol>
    </div>
    {entity.wiki && <p className="small"><a href={`https://en.wikipedia.org/wiki/${encodeURIComponent(entity.wiki.replace(/ /g, '_'))}`} target="_blank" rel="noreferrer">Read about it on Wikipedia</a></p>}
  </aside>;
}

export function AtlasTooltip({ region, year, showForm = true }) {
  const { era, area } = region.atlas;
  return <>
    <strong>{region.name}</strong>
    <div className="dim small">{formatAtlasYear(year)}{showForm && ` · ${FORMS[era[ERA.category]]?.label || era[ERA.form]}`}</div>
    {(era[ERA.ruler] || era[ERA.bloc]) && <div className="tt-field">{status(era)}</div>}
    <div className="tt-field">{km2(area)}</div>
  </>;
}
