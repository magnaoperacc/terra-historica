import { normalizePoints } from '../../points.js';
import { useMemo, useState } from 'react';
import { buildMatcher } from '../../parsers.js';
import { WorkPanel } from '../panels/WorkPanel.jsx';
import { SearchSelect } from '../common/SearchSelect.jsx';

const ROLES = [['region', 'Region key'], ['value', 'Value field'], ['color', 'Color'], ['ignore', 'Ignore'], ['latitude', 'Latitude'], ['longitude', 'Longitude']]
  .map(([value, label]) => ({ value, label }));

export function CSVPreview({ rows, regions, onConfirm, onClose }) {
  const [mapping, setMapping] = useState(() => rows[0].map((header, index) =>
    /^(lat|latitude)$/i.test(header.trim()) ? 'latitude' : /^(lng|lon|longitude)$/i.test(header.trim()) ? 'longitude' : index === 0 ? 'region' : /^(color|colour|fill|hex)$/i.test(header.trim()) ? 'color' : 'value'));
  const keyColumn = mapping.indexOf('region');
  const pointMode = mapping.includes('latitude') && mapping.includes('longitude');
  const match = useMemo(() => buildMatcher(regions, rows.slice(1).map((row) => row[keyColumn])), [regions, rows, keyColumn]);
  const missed = rows.slice(1).filter((row) => pointMode
    ? !normalizePoints([{ lat: row[mapping.indexOf('latitude')], lng: row[mapping.indexOf('longitude')] }]).length
    : !match(row[keyColumn] || '')).map((row) => row[keyColumn] || '(invalid coordinates)');
  const valid = (pointMode ? mapping.filter((role) => role === 'latitude').length === 1 && mapping.filter((role) => role === 'longitude').length === 1 : mapping.filter((role) => role === 'region').length === 1) && mapping.filter((role) => role === 'color').length <= 1;
  const confirm = () => {
    const columns = [...(keyColumn >= 0 ? [keyColumn] : []), ...mapping.map((role, index) => role !== 'ignore' && role !== 'region' ? index : -1).filter((index) => index >= 0)];
    const csv = rows.map((row, rowIndex) => columns.map((index) => {
      const value = rowIndex === 0 && ['color', 'latitude', 'longitude'].includes(mapping[index]) ? mapping[index] : row[index] || '';
      return `"${String(value).replace(/"/g, '""')}"`;
    }).join(',')).join('\n');
    onConfirm(csv);
  };
  return <WorkPanel title="Preview CSV import" onClose={onClose} className="csv-preview">
    <p>{rows.length - 1 - missed.length} of {rows.length - 1} rows matched</p>
    <div className="preview-table"><table><thead><tr>{rows[0].map((header, index) => <th key={index}>
      {header || `Column ${index + 1}`}
      <SearchSelect hideLabel label={`Role for ${header || `column ${index + 1}`}`} value={mapping[index]} options={ROLES}
        onChange={(next) => setMapping(mapping.map((role, i) => i === index ? next : role))} />
    </th>)}</tr></thead><tbody>{rows.slice(1, 6).map((row, i) => <tr key={i}>{rows[0].map((_, j) => <td key={j}>{row[j]}</td>)}</tr>)}</tbody></table></div>
    {!valid && <p role="alert">Choose exactly one region key and at most one color column.</p>}
    {missed.length > 0 && <details><summary>Unmatched identifiers ({missed.length})</summary><ul>{missed.map((id, i) => <li key={i}>{id}</li>)}</ul></details>}
    <button className="btn primary" disabled={!valid || missed.length === rows.length - 1} onClick={confirm}>Import data</button>
    <button className="btn" onClick={onClose}>Cancel</button>
  </WorkPanel>;
}
