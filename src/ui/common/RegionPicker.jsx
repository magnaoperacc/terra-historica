import { useState } from 'react';






import { regionCodes, searchRegions } from '../../geo.js';




// --- area of focus --------------------------------------------------------------

/**
 * Region search for the focus controls. Deliberately not the top bar's
 * `SearchBox`: that one *selects* a region, which opens its data panel, and the
 * two jobs would fight over the same box.
 */
export function RegionPicker({ regions, onPick, autoFocus = false, label = 'Search for an area to focus on', placeholder = 'Search for a country or subdivision…' }) {
  const [q, setQ] = useState('');
  const results = q ? searchRegions(regions, q) : [];
  const choose = (region) => { onPick(region); setQ(''); };
  return (
    <div className="region-picker">
      <input
        type="search"
        value={q}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) choose(results[0]); }}
      />
      {!!results.length && (
        <div className="picker-results" role="listbox">
          {results.map((r) => (
            <button key={r.key} type="button" onClick={() => choose(r)}>
              <span>{r.name}</span>
              <span className="dim">{regionCodes(r).join(' · ')}</span>
            </button>
          ))}
        </div>
      )}
      {!!q && !results.length && <div className="dim small">Nothing matches “{q}”.</div>}
    </div>
  );
}
