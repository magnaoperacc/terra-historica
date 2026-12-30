import { ColorPicker } from '../common/ColorPicker.jsx';
import { getMapPalette } from '../../palette.js';


import { useStore, set, getState } from '../../store.js';







export function AppearancePanel() {
  const { theme, mapColors } = useStore((s) => s);
  const resolved = getMapPalette(theme, mapColors);
  const update = (key, value) => set({ mapColors: { ...getState().mapColors, [key]: value } });
  const rows = [
    ['water', 'Water', 'Ocean, rivers, and lakes.'],
    ['land', 'Default land', 'Regions without data.'],
    ['border', 'Borders', 'Region outlines.']
  ];
  return (
    <div className="appearance-block">
      <div className="appearance-list">
        {rows.map(([key, label, help]) => (
          <div className="appearance-row" key={key}>
            <label>
              <ColorPicker label={label} value={resolved[key]}
                onChange={(e) => update(key, e.currentTarget.value)} />
              <span><strong>{label}</strong><small>{help}</small></span>
            </label>
            <button className="btn subtle" disabled={!mapColors[key]} onClick={() => update(key, null)}>Theme default</button>
          </div>
        ))}
      </div>
      <button className="btn" onClick={() => set({ mapColors: { water: null, land: null, border: null } })}>Reset all colors</button>
    </div>
  );
}
