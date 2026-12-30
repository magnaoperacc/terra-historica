import { ColorPicker } from '../common/ColorPicker.jsx';
import { SearchSelect } from '../common/SearchSelect.jsx';
import { useState } from 'react';
import { useStore } from '../../store.js';
import { exportProjection, qualityValue } from '../../mapProjections.js';
import { PIXEL_DEFAULTS, PIXEL_LAYERS } from '../../pixelMap.js';

export function PixelMapPanel({ busy, progress, onExport, onCancelExport }) {
  const projection = useStore(s => s.projection);
  const [options, setOptions] = useState(PIXEL_DEFAULTS);
  const update = patch => setOptions(current => ({ ...current, ...patch }));
  const frame = exportProjection(projection, options.km2PerPixel, options.centralMeridian);
  const move = (index, delta) => {
    const order = [...options.order];
    [order[index], order[index + delta]] = [order[index + delta], order[index]];
    update({ order });
  };
  return <details className="panel-section pixel-map-options">
    <summary>Pixel map</summary>
    <p className="dim small">Export a centered, complete world in the selected 2D projection, with solid colors and crisp pixel edges.</p>
    {['land', 'water', 'borders'].map(key => <div className="control-label" key={key}>
      {key[0].toUpperCase() + key.slice(1)} color
      <ColorPicker label={key[0].toUpperCase() + key.slice(1)} value={options[key]} onChange={e => update({ [key]: e.target.value })} />
    </div>)}
    <label className="control-label">Border thickness (pixels)
      <input type="number" min={1} max={20} step={1} value={options.borderWidth}
        onChange={e => update({borderWidth: Math.max(1, Math.min(20, Math.round(Number(e.target.value)||1)))})} />
    </label>
    {['rivers', 'lakes'].map(key => <label className="check" key={key}>
      <input type="checkbox" checked={options[key]} onChange={e => update({ [key]: e.target.checked })} />
      Show {key}
    </label>)}
    <label className="control-label">Quality — km² per pixel
      <input aria-label="Square kilometers per pixel" type="number" min={1} max={1000} step={1}
        value={options.km2PerPixel} onChange={e => update({km2PerPixel: qualityValue(e.target.value)})} />
    </label>
    <p className="dim small">1 = finest · 1000 = coarsest. Nominal global average; ground area varies with the projection. Detail increases with resolution, up to the source data’s fidelity.</p>
    <label className="check"><input type="checkbox" checked={options.centralMeridian !== 0}
      onChange={e => update({centralMeridian: e.target.checked ? 11 : 0})} />Decenter Greenwich</label>
    {options.centralMeridian !== 0 && <label className="control-label">Central meridian (° east)
      <input type="number" min={-180} max={180} step={1} value={options.centralMeridian}
        onChange={e => update({centralMeridian: Math.max(-180,Math.min(180,Number(e.target.value)||0))})} />
    </label>}
    <p className="dim small">The 11°E preset moves the cut into the Bering Strait, keeping Russia together. Distant island groups can still cross a straight seam.</p>
    <p className="dim small" aria-live="polite">{frame.width.toLocaleString()} × {frame.height.toLocaleString()} pixels · {(frame.width*frame.height/1e6).toFixed(1)} megapixels</p>
    <div className="dim small">Layer order, bottom to top</div>
    <ol className="pixel-layer-order">{options.order.map((layer, index) => <li key={layer}>
      <span>{layer}</span>
      <label className="check pixel-outline"><input type="checkbox" aria-label={`Black outline for ${layer}`}
        checked={!!options.outlines[layer]} onChange={e => update({outlines:{...options.outlines,[layer]:e.target.checked}})} />Black outline</label>
      <button className="btn" aria-label={`Move ${layer} toward bottom`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
      <button className="btn" aria-label={`Move ${layer} toward top`} disabled={index === options.order.length - 1} onClick={() => move(index, 1)}>↓</button>
    </li>)}</ol>
    <SearchSelect label="Export" value={options.output} onChange={output => update({ output })}
      options={[{ value: 'composite', label: 'Combined map' }, ...PIXEL_LAYERS.map(layer => ({ value: layer, label: `${layer} layer (transparent PNG)` }))]} />
    {progress && <div role="status">{progress}<button className="btn wide" onClick={onCancelExport}>Cancel export</button></div>}
    <button className="btn wide" disabled={busy} onClick={() => onExport(options)}>Export pixel PNG</button>
    <p className="dim small">Borders and black outlines use the selected pixel thickness at every resolution. Rivers and lakes use the water color. Labels, shading, and decorations are omitted.</p>
  </details>;
}
