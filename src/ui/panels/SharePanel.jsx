import { ATLAS_END } from '../../atlas/model.js';
import { hasTimeline } from '../../timeline.js';
import { EXPORT_FORMATS } from '../../exporter.js';
import { SearchSelect } from '../common/SearchSelect.jsx';





// --- share & export ----------------------------------------------------------

export const META_FIELDS = [
  ['title', 'Title', 'Your map title'],
  ['description', 'Description', 'What a reader should know before looking.'],
  ['source', 'Source', 'Your dataset’s source'],
  ['date', 'Date', 'YYYY-MM-DD'],
  ['author', 'Author', 'Your name']
];

function MetaFields({ meta, setMeta }) {
  return META_FIELDS.map(([key, label, placeholder]) => (
    <label className="control-label" key={key}>{label}
      <input
        value={meta?.[key] || ''}
        placeholder={placeholder}
        onChange={(e) => setMeta({ ...(meta || {}), [key]: e.target.value })}
      />
    </label>
  ));
}

export function SharePanel({
  onCopyLink, sharing = false, copied = false, onSaveHTML, savingHTML = false, onExport, onCancelExport, onExportJSON, onExportCSV, exporting, progress, options, setOptions,
  urlExportEnabled = true, historical = false, timeline, view, readOnly, shareOptions, setShareOptions, meta, setMeta, credits = [], hasFocus = false, pixelExport = false, children
}) {
  const timed = hasTimeline(timeline);
  const update = (patch) => setOptions({ ...options, ...patch });
  const format = EXPORT_FORMATS.find((f) => f.id === options.format) || EXPORT_FORMATS[0];
  const gif = ['gif', 'webm'].includes(options.format);
  return (
    <>
      {urlExportEnabled && <div className="panel-section">
        <h3>Link</h3>
        <button className="btn wide" disabled={sharing} onClick={onCopyLink}>
          {sharing ? 'Saving the map…' : copied ? 'Copied' : shareOptions?.viewOnly ? '🔗 Copy view-only link' : '🔗 Copy shareable link'}
        </button>
        <div className="dim small">Saves a copy of this map and its data on our server. Anyone with the link can open it. It is deleted after at least a year without being opened, and you cannot delete it sooner.</div>
        {!readOnly && (
          <label className="check">
            <input type="checkbox" checked={!!shareOptions?.viewOnly}
              onChange={(e) => setShareOptions({ ...shareOptions, viewOnly: e.target.checked })} />
            View only — the recipient can explore but not edit
          </label>
        )}
        {!readOnly && timed && (
          <>
            <label className="check" title="Give the recipient the playback controls, not just the year you are on">
              <input type="checkbox" checked={shareOptions?.interactiveTimeline !== false}
                onChange={(e) => setShareOptions({ ...shareOptions, interactiveTimeline: e.target.checked })} />
              Interactive timeline
            </label>
            {shareOptions?.interactiveTimeline === false && <div className="dim small">
              Opens on the current year with no playback controls. {historical ? 'It stays on this year of the atlas.' : 'Every year’s data is still in the shared map.'}
            </div>}
          </>
        )}
        {!readOnly && shareOptions?.viewOnly && (
          <div className="share-meta">
            <div className="dim small">
              Optional banner details.
            </div>
            <MetaFields meta={meta} setMeta={setMeta} />
            <p className="callout small">
              View-only hides the editing controls but does not protect the data: anyone can
              extract it from the shared map. Do not share anything confidential this way.
            </p>
          </div>
        )}
      </div>}

      {onSaveHTML && <div className="panel-section">
        <h3>Interactive map</h3>
        <button className="btn wide" disabled={savingHTML} onClick={onSaveHTML}>
          {savingHTML ? 'Preparing the file…' : 'Download interactive map'}
        </button>
        <div className="dim small">
          One HTML file, about {historical ? '20 MB' : '6 to 8 MB'}, that opens in any modern browser without a connection. Anyone you
          send it to can explore the map and switch views, but not edit it. They can extract its data.
        </div>
        {!readOnly && <details>
          <summary>Title and details</summary>
          <div className="share-meta"><MetaFields meta={meta} setMeta={setMeta} /></div>
        </details>}
      </div>}

      <div className="panel-section">
        <h3>Image or animation</h3>
        <div className="btn-group wide">
          {EXPORT_FORMATS.map((f) => (
            <button key={f.id} className={`btn ${options.format === f.id ? 'active' : ''}`}
              onClick={() => update({ format: f.id })} title={f.hint}>{f.label}</button>
          ))}
        </div>
        <div className="dim small">{format.hint}</div>

        <label className="check">
          <input type="checkbox" checked={options.legend}
            onChange={(e) => update({ legend: e.target.checked })} />
          Include the color scale and legend
        </label>
        {timed && <label className="check">
          <input type="checkbox" checked={options.caption}
            onChange={(e) => update({ caption: e.target.checked })} />
          Stamp the year
        </label>}

        {!gif && (
          <SearchSelect label="Resolution" value={options.scale} onChange={(scale) => update({ scale })}
            options={[{ value: 1, label: 'Screen' }, { value: 2, label: '2× — print' }, { value: 3, label: '3× — poster' }]} />
        )}
        {gif && historical && <div className="gif-options">
          <div className="atlas-export-range">{[['from', 'From'], ['to', 'To'], ['step', 'Every']].map(([key, label]) => <label className="control-label" key={key}>{label}
            <input type="number" min={key === 'step' ? 1 : 0} max={key === 'step' ? 100 : ATLAS_END} step={1} value={options[key] ?? (key === 'step' ? 1 : timeline[key])}
              onChange={(e) => { const n = Math.round(Number(e.target.value)); update({ [key]: e.target.value !== '' && n >= (key === 'step' ? 1 : 0) ? n : null }); }} />
          </label>)}</div>
          {timeline.years.length > 300 && <div className="dim small">That is a long animation. A larger step makes a smaller file.</div>}
        </div>}
        {gif && (timed ? <div className="gif-options">
          <div className="dim small">
            {timeline.years.length} frames, {timeline.years[0]}–{timeline.years[timeline.years.length - 1]}. Width is capped for file size.
          </div>
          <label className="control-label">
            Seconds per frame
            <input
              type="number" min={0.05} max={60} step={0.05}
              value={options.gifSeconds ?? timeline.secondsPerFrame}
              onChange={(e) => {
                const n = Number(e.target.value);
                update({ gifSeconds: Number.isFinite(n) && n > 0 ? Math.min(60, n) : null });
              }}
            />
          </label>
          {options.gifSeconds != null && options.gifSeconds !== timeline.secondsPerFrame && (
            <button className="link-btn" onClick={() => update({ gifSeconds: null })}>
              Use the timeline&rsquo;s {timeline.secondsPerFrame}s
            </button>
          )}
          {view === 'globe' ? (
            <>
              <label className="control-label">
                Globe rotation
                <input
                  type="range" min={0} max={12} step={0.5}
                  value={options.gifSpin || 0}
                  aria-valuetext={`${options.gifSpin || 0} degrees per frame`}
                  onChange={(e) => update({ gifSpin: Number(e.target.value) })}
                />
              </label>
              <div className="dim small">
                {options.gifSpin
                  ? `${options.gifSpin}° of longitude per frame — ${Math.round(360 / options.gifSpin)} frames for a full turn.`
                  : 'Still camera. Turn this up to spin the globe as the years advance.'}
              </div>
            </>
          ) : (
            <div className="dim small">Rotation is a 3D setting; switch to the globe to spin the export.</div>
          )}
        </div> : (
          <div className="dim small">{historical ? 'Choose a range of years that ends after it starts.' : 'Import a timeline CSV first — a GIF animates one frame per year.'}</div>
        ))}

        <label className="check"><input type="checkbox" checked={!!options.includeMeta}
          onChange={(event) => update({ includeMeta: event.target.checked })} />Include title and source</label>
        {options.includeMeta && !readOnly && !shareOptions?.viewOnly && <div className="share-meta">
          <label className="control-label">Title<input value={meta?.title || ''} onChange={(event) => setMeta({ ...(meta || {}), title: event.target.value })} /></label>
          <label className="control-label">Source<input value={meta?.source || ''} onChange={(event) => setMeta({ ...(meta || {}), source: event.target.value })} /></label>
        </div>}
        {hasFocus && <label className="check" title="Leave the focused area's outline and dimming out of the image">
          <input type="checkbox" checked={options.highlight !== false}
            onChange={(e) => update({ highlight: e.target.checked })} />
          Highlight the area of focus
        </label>}

        {exporting && !pixelExport ? (
          <div className="export-progress">
            <div className="dim small" aria-live="polite">
              {exporting}
              {progress ? ` ${progress.done} of ${progress.total} frames` : ''}
            </div>
            {progress && (
              <progress value={progress.done} max={progress.total}>
                {Math.round((progress.done / progress.total) * 100)}%
              </progress>
            )}
            <button className="btn wide" onClick={onCancelExport}>Cancel export</button>
          </div>
        ) : (
          <button className="btn primary wide" disabled={!!exporting || (gif && !timed)} onClick={onExport}>
            Export {format.label}
          </button>
        )}
        <div className="dim small">Includes a small Terra Historica mark.</div>

      </div>

      {children}

      <div className="panel-section">
        <h3>Data files</h3>
        <button className="btn wide" onClick={onExportJSON}>Download JSON project</button>
        <button className="btn wide" onClick={onExportCSV}>{historical ? 'Download this year’s polities as CSV' : timed ? 'Download observation CSV' : 'Download CSV values'}</button>
        <div className="dim small">JSON reopens as an editable project. CSV is for analysis.</div>
      </div>

      {!!credits.length && <details className="panel-section">
        <summary>Included data credits</summary>
        {credits.map((credit) => <p className="small" key={credit.source_url}>{credit.attribution} · {credit.license}</p>)}
      </details>}
    </>
  );
}
