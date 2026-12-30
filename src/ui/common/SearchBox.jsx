import { useId, useRef, useState } from 'react';






import { regionCodes, searchRegions } from '../../geo.js';


import { useDismiss } from '../dismiss.js';
import { DISMISS_LEVEL } from '../dismiss.js';


// --- search ------------------------------------------------------------------

export function SearchBox({ regions, onPick }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef(null);
  const id = useId();
  const results = q ? searchRegions(regions, q) : [];
  const index = Math.min(active, Math.max(0, results.length - 1));
  useDismiss(ref, () => setOpen(false), { enabled: open, level: DISMISS_LEVEL.popover });
  const pick = (region) => { onPick(region); setQ(''); setOpen(false); };
  return (
    <div className="search-box" ref={ref}>
      <input
        placeholder="Search name / ISO / admin code…"
        aria-label="Search regions" role="combobox" aria-autocomplete="list"
        aria-expanded={open && results.length > 0} aria-controls={id}
        aria-activedescendant={open && results.length ? `${id}-${index}` : undefined}
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault(); setOpen(true);
            setActive((i) => results.length ? (i + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length : 0);
          }
          if (e.key === 'Enter' && open && results[index]) { e.preventDefault(); pick(results[index]); }
        }}
      />
      {open && results.length > 0 && (
        <div className="search-results" id={id} role="listbox">
          {results.map((r, i) => (
            <button key={r.key} id={`${id}-${i}`} role="option" aria-selected={i === index} tabIndex={-1}
              onPointerDown={(e) => e.preventDefault()} onClick={() => pick(r)}>
              <span>{r.name}</span>
              <span className="dim">{regionCodes(r).join(' · ')}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
