import { mixColor } from '../palette.js';
import { atlasLegendRows, atlasStyle, formatAtlasYear } from './model.js';

/**
 * A lens in the shape `buildColorModel` returns, so the views, the exporters
 * and focus dimming take it like any other color model.
 */
export function buildAtlasColorModel(frame, view, theme, palette) {
  const styles = frame.regions.map(region => atlasStyle(region, view, theme, palette));
  const byKey = new Map(frame.regions.map((region, i) => [region.key, styles[i]]));
  const summary = atlasLegendRows(frame.regions, styles, view, theme);
  const filter = summary.rows.some(row => row.key === view.filter && !row.swatchless) ? view.filter : null;
  const color = key => {
    const style = byKey.get(key);
    if (!style) return palette.land;
    return filter && style.group !== filter ? mixColor(style.color, palette.land, 0.78) : style.color;
  };
  return {
    color, fields: [], active: true,
    legend: {
      kind: 'categorical', title: `${summary.title} · ${formatAtlasYear(frame.year)}`,
      items: summary.rows.filter(row => !row.swatchless).map(row => ({ label: row.label, color: row.color })),
      noData: palette.land, noDataLabel: 'Land outside any mapped polity', atlas: { ...summary, filter }
    }
  };
}
