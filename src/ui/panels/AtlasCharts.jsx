import { formatNumber } from '../../choropleth.js';

export function TrendChart({ years, values, label, compact = false }) {
  const valid = years.map(year => values?.[year]).filter(value => value != null && Number.isFinite(Number(value))).map(Number);
  if (!valid.length) return <p className="no-observation">— No observations for this country in the bundled years.</p>;
  const min = Math.min(...valid), max = Math.max(...valid), span = max - min || 1;
  const x = i => 12 + i / Math.max(1, years.length - 1) * 256;
  const y = value => 76 - (Number(value) - min) / span * 60;
  let path = '', drawing = false;
  years.forEach((year, i) => {
    if (values?.[year] == null) { drawing = false; return; }
    path += `${drawing ? 'L' : 'M'}${x(i)},${y(values[year])} `; drawing = true;
  });
  return <figure className="atlas-trend"><svg viewBox={compact ? "0 0 280 80" : "0 0 280 108"} role="img" aria-label={`${label} from ${years[0]} to ${years.at(-1)}, range ${formatNumber(min)} to ${formatNumber(max)}. Gaps indicate missing observations.`}>
    <path d="M12 78H268" stroke="currentColor" opacity=".25" />
    <path d={path} fill="none" stroke="currentColor" strokeWidth="2" />
    {!compact && <><text x="12" y="100">{years[0]}</text><text x="268" y="100" textAnchor="end">{years.at(-1)}</text></>}
  </svg><figcaption>{compact ? `${years[0]}–${years.at(-1)}` : `${formatNumber(min)}–${formatNumber(max)} · gaps remain missing`}</figcaption></figure>;
}

export function CountryScatter({ a, b, year, onSelect, selected }) {
  const rows = Object.keys(a.values).filter(key => a.values[key]?.[year] != null && b.values[key]?.[year] != null)
    .map(key => ({ key, a: Number(a.values[key][year]), b: Number(b.values[key][year]) }));
  if (!rows.length) return <p role="status">No overlapping country observations in {year}.</p>;
  const xmax = Math.max(...rows.map(row => row.a)) || 1, ymax = Math.max(...rows.map(row => row.b)) || 1;
  return <div className="atlas-scatter"><h3>Country A/B chart · {year}</h3>
    <p className="dim small">Each point is a country. Horizontal: {a.label}. Vertical: {b.label}. Linear axes; select a point for its trend.</p>
    <svg viewBox="0 0 300 240" role="group" aria-label={`Country comparison: ${a.label} versus ${b.label}, ${year}`}>
      <path d="M42 12V202H288" fill="none" stroke="currentColor" opacity=".4" />
      <text x="38" y="215">0</text><text x="288" y="219" textAnchor="end">{formatNumber(xmax)}</text><text x="4" y="18">{formatNumber(ymax)}</text>
      {rows.map(row => <circle key={row.key} cx={42 + row.a / xmax * 240} cy={200 - row.b / ymax * 180} r={selected === row.key ? 6 : 3.5} tabIndex={0} role="button"
        aria-label={`${row.key}: ${formatNumber(row.a)} ${a.source.unit}; ${formatNumber(row.b)} ${b.source.unit}`}
        onClick={() => onSelect(row.key)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(row.key); } }} />)}
    </svg>
    <details><summary>{rows.length} countries · accessible data table</summary><div className="atlas-table"><table><thead><tr><th>Country</th><th>{a.label}</th><th>{b.label}</th></tr></thead><tbody>{rows.map(row => <tr key={row.key}><th><button className="link-btn" onClick={() => onSelect(row.key)}>{row.key}</button></th><td>{formatNumber(row.a)}</td><td>{formatNumber(row.b)}</td></tr>)}</tbody></table></div></details>
  </div>;
}
