import { ColorPicker } from './ColorPicker.jsx';
import { useRef } from 'react';
import { SWATCHES } from '../../palette.js';
import { formatCell } from '../../choropleth.js';

import { useStore, setRegionColor, clearRegionColor, resetRegion } from '../../store.js';


import { regionCodes } from '../../geo.js';


import { useDismiss } from '../dismiss.js';
import { DISMISS_LEVEL } from '../dismiss.js';
import { useDialogFocus } from '../dismiss.js';
import { FieldEditor } from './FieldEditor.jsx';


// --- region info/edit panel ----------------------------------------------------

export function RegionPanel({ region, onClose, readOnly = false, isFocus = false, onFocus, ignoreDismiss, children }) {
  const data = useStore((s) => s.data);
  const entry = data[region.key] || {};
  const fields = entry.fields || [];
  const ref = useRef(null);
  useDismiss(ref, onClose, { level: DISMISS_LEVEL.region, ignore: ignoreDismiss });
  const titleId = useDialogFocus(ref);

  return (
    <aside className="region-panel" ref={ref} role="dialog" aria-labelledby={titleId}>
      <div className="panel-head">
        <div>
          <h2 id={titleId} tabIndex={-1}>{region.name}</h2>
          <div className="dim small">{regionCodes(region).join(' · ')}</div>
        </div>
        <button className="icon-btn" onClick={onClose} title="Close" aria-label={`Close ${region.name}`}>✕</button>
      </div>

      {/* Focusing is a framing decision, not an edit, so a view-only visitor
          gets it too — the same reasoning that leaves them search and zoom.
          Clearing it belongs to the focus bar over the map. */}
      {!isFocus && <div className="inline-actions focus-actions">
        <button className="btn" onClick={onFocus}>Focus on {region.name}</button>
      </div>}
      {children || (readOnly ? (
        <div className="panel-section">
          <h3>Data</h3>
          {(fields.length
            ? fields.map((f, i) => <div className="tt-field" key={i}><span className="dim">{f.k}</span> {formatCell(f.v)}</div>)
            : <div className="dim small">No fields attached to this region.</div>)}
          <div className="dim small">This is a view-only visualization, so its data cannot be changed here.</div>
        </div>
      ) : <>
      <div className="panel-section">
        <h3>Color</h3>
        <div className="swatches">
          {SWATCHES.map((c) => (
            <button
              key={c}
              className={`swatch ${entry.color === c ? 'active' : ''}`}
              style={{ background: c }}
              onClick={() => setRegionColor(region.key, c)}
              title={c}
            />
          ))}
          <span title="Custom color">
            <ColorPicker label="Region"
              value={entry.color || '#888888'}
              onChange={(e) => setRegionColor(region.key, e.target.value)}
            />
          </span>
        </div>
        <div className="inline-actions">
          <button className="btn subtle" onClick={() => clearRegionColor(region.key)} disabled={!entry.color}>Clear color override</button>
          <button className="btn subtle" onClick={() => resetRegion(region.key)}>Clear all</button>
        </div>
      </div>

      <div className="panel-section">
        <h3>Data fields</h3>
        <FieldEditor regionKey={region.key} fields={fields} />
      </div>
      </>)}
    </aside>
  );
}
