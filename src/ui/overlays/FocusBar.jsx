import { useRef, useState } from 'react';







import { isBoxFocus } from '../../focus.js';

import { useDismiss } from '../dismiss.js';
import { DISMISS_LEVEL } from '../dismiss.js';
import { RegionPicker } from '../common/RegionPicker.jsx';


export const DETAIL_LABEL = { countries: 'national', provinces: 'subnational' };

/**
 * The focus indicator over the map: what the map is about, and the three things
 * that can be done about it.
 *
 * A focus whose region belongs to the other detail level is kept rather than
 * dropped — country codes and subdivision codes come from different files — so
 * this also has to be able to say so and offer the way back.
 */
export function FocusBar({ focus, region, regions, detail, onFocus, onClear, onRefit, onShowDetail, onDraw, drawing }) {
  const [changing, setChanging] = useState(false);
  const ref = useRef(null);
  useDismiss(ref, () => setChanging(false), { enabled: changing, level: DISMISS_LEVEL.popover });
  const drawn = isBoxFocus(focus);
  const elsewhere = !drawn && !region && focus.detail && focus.detail !== detail;
  const name = drawn ? focus.name : (region?.name || focus.name || focus.key);

  return (
    <div className={`focus-bar ${elsewhere ? 'inactive' : ''}`} ref={ref} role="status" data-panel-keep>
      <div className="focus-bar-main">
        <span className="cu-label focus-tag">{drawn ? 'Area' : 'Focus'}</span>
        <strong className={`focus-name ${drawn ? 'cd-coordinate' : ''}`}>{name}</strong>
        {elsewhere && (
          <span className="dim small">
            not drawn at the {DETAIL_LABEL[detail]} level
          </span>
        )}
        <div className="focus-bar-actions">
          {elsewhere ? (
            <button className="btn subtle" onClick={onShowDetail}>
              Show {DETAIL_LABEL[focus.detail]}
            </button>
          ) : (
            <button className="btn subtle" onClick={onRefit} title="Frame the focused area again">Refit</button>
          )}
          <button className="btn subtle" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>
            Change focus
          </button>
          <button className="btn subtle" onClick={onClear}>Clear focus</button>
        </div>
      </div>
      {changing && (
        <div className="focus-change">
          <RegionPicker
            regions={regions}
            autoFocus
            onPick={(r) => { onFocus(r); setChanging(false); }}
          />
          <button className={`btn ${drawing ? 'active' : ''}`} onClick={() => { setChanging(false); onDraw(); }}>
            {drawing ? 'Drawing…' : 'Draw an area instead'}
          </button>
        </div>
      )}
    </div>
  );
}
